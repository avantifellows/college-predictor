"""
Build public/data/exams/exams.json from the cleaned exams sheet
(data-sources/exams_cleaned.csv — the "List of entrance exams in India" sheet,
cleaned per exams_cleaning_notes.md).

One JSON object per EXAM (the sheet is one row per exam x course-stream;
435 rows fold into ~198 cards, streams listed inside). Replaced and
discontinued exams do NOT get cards — their names become searchable
aliases on the successor, so "BHU-UET" finds CUET-UG.

AFDB note: `exam_id` (slug) is the stable natural key — this file is the
staging form of the future `exam` dimension table. Everything from
`exam_id` to `open_data_id` is dimension-shaped; only the *_display
fields are presentation extras.
"""
import hashlib
import json
import os
import re
from collections import defaultdict

import pandas as pd

SRC = "data-sources/exams_cleaned.csv"
# exam ids that changed: new id -> the old ones. Nov 2026: Christ
# University's test is "Christ CUET" now, not "CUET" (id cuet)
FORMER_EXAM_IDS = {"christ-cuet": ["cuet"]}
APPLICANTS = "data-sources/exam_applicants.csv"
OUT = "public/data/exams/exams.json"
# careers this exam leads to: predictor key -> exam_branch_mapping family ->
# branches -> the career named after each branch (career_streams.csv), the
# biggest seat pools first. Everything reads data-sources/, so there is no
# circular dependency on careers.json.
EXAM_MAP = "data-sources/exam_branch_mapping.csv"
TAXONOMY = "data-sources/branch_taxonomy.csv"
CAREERS_SRC = "data-sources/career_streams.csv"
# families whose colleges live on the Colleges tab -> the entrance_exams
# label those rows carry (the ?exam= filter value)
SPINE_EXAM_LABEL = {
    "KCET": "KCET", "TNEA": "TNEA", "WBJEE": "WBJEE", "KEAM": "KEAM",
    "AP-EAPCET": "AP EAPCET", "TG-EAPCET": "TG-EAPCET", "OJEE": "OJEE",
    "CLAT": "CLAT", "GUJCET": "GUJCET",
}
# exam labels the Colleges tab filters on (pg_exams: GATE, which a card's
# M.Tech rows admit on, reachable by a link in though not a filter choice)
TAB_EXAMS = {e for c in json.load(open("public/data/colleges/colleges.json"))
             for e in c["entrance_exams"] + c.get("pg_exams", [])}
# GATE's page: each paper's qualifying marks and counts, latest year
# (scripts/build_gate_facts.py writes it from BigQuery)
GATE_FACTS = "scripts/gate_qualifying_marks.json"
# exam cards whose colleges the Colleges tab names under another label: the
# IIMs' IPM tests (IIM Indore's test admits at Indore, Ranchi, Shillong,
# Amritsar, Sambalpur and Sirmaur, not only the two this card is named for)
COLLEGE_CHIP = {"ipm-at-indore-ranchi": "IPMAT Indore", "ipm-at-rohtak": "IPMAT Rohtak"}
PREDICTOR_TO_FAMILY = {
    "JoSAA": "JoSAA", "KCET": "KCET", "MHT CET": "MHT-CET",
    "TGEAPCET": "TG-EAPCET", "AP EAPCET": "AP-EAPCET", "GUJCET": "GUJCET",
    "WBJEE": "WBJEE", "KEAM": "KEAM", "OJEE": "OJEE", "CLAT": "CLAT",
    "NEETUG": "NEET",
}


def careers_index():
    def _n(s):
        return re.sub(r"[^a-z0-9]+", " ", str(s).lower()).strip()

    car = pd.read_csv(CAREERS_SRC)
    career_by_name = {_n(c): slug(c) for c in car["Career Name"]}
    tax = pd.read_csv(TAXONOMY)
    parents = tax[tax.primary_branch_id.isna()]
    # a branch leads to the career that carries its name…
    branch_career = {}
    for bid, bname in parents[["branch_id", "branch_name"]].values:
        c = career_by_name.get(_n(bname))
        if c:
            branch_career[bid] = (c, str(bname).strip())
    # …and the pinned pairs fill the renames (MBBS -> Medicine (MBBS),
    # LLB -> Law (LLB)) — one source of truth with the careers build
    from build_careers_data import CAREER_BRANCH
    for career_name, bid in CAREER_BRANCH.items():
        branch_career.setdefault(bid, (slug(career_name), career_name))
    em = pd.read_csv(EXAM_MAP)
    by_family = {}
    for fam, g in em.groupby("exam"):
        w = {}
        for _, r in g.iterrows():
            hit = branch_career.get(r.branch_id)
            if hit:
                w[hit] = w.get(hit, 0) + int(r.n_rows)
        top = sorted(w.items(), key=lambda kv: -kv[1])[:4]
        by_family[fam] = [{"label": name, "slug": cid} for (cid, name), _ in top]
    return by_family, career_by_name


# Hand-formatted paper patterns: the sheet stores sections and question counts
# as two parallel run-on strings; scripts/pattern_formats.json aligns them into
# rows, keyed by md5(pattern + "||" + questions_marks)[:10].
PATTERNS = "scripts/pattern_formats.json"

MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]

# scope buckets for the Where filter: a state name, All India, or a specific
# university/institute (everything else)
STATES = {
    "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh",
    "Chhattisgarh", "Delhi", "Goa", "Gujarat", "Haryana",
    "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka",
    "Kerala", "Ladakh", "Madhya Pradesh", "Maharashtra", "Manipur",
    "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry", "Punjab",
    "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura",
    "Uttar Pradesh", "Uttarakhand", "West Bengal",
}
# home state of each university-run exam (null = multi-campus/national)
UNIVERSITY_STATES = "scripts/university_states.json"
# who can sit each exam (All India or one state's students) and whether a
# public or a private body runs it, audited by hand per exam_id
EXAM_ACCESS = "scripts/exam_access.json"


def month_of(text):
    for i, m in enumerate(MONTHS):
        if m.lower() in str(text).lower():
            return m, i + 1
    return None, None


def first_month(text):
    """The month a text names FIRST ("Nov., Jan., April & May" -> November),
    full or abbreviated: when applications open."""
    t = str(text).lower()
    hits = [(m.start(), i) for i, name in enumerate(MONTHS)
            for m in [re.search(r"\b" + name[:3].lower(), t)] if m]
    if not hits:
        return None, None
    i = min(hits)[1]
    return MONTHS[i], i + 1


def fee_number(text):
    """The fee in rupees: the first amount after "Rs." / "₹", else the first
    number. Not a leading year ("2026 (CAHET ...): Rs. 750/-" is 750)."""
    t = str(text).replace(",", "")
    m = re.search(r"(?:Rs\.?|₹|INR)\s*(\d+)", t) or re.search(r"(\d+)", t)
    return int(m.group(1)) if m else None


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def pattern_key(pattern, marks):
    raw = str(pattern) + "||" + str(marks)
    return hashlib.md5(raw.encode()).hexdigest()[:10]


def _k2(s):
    return re.sub(r"[^a-z0-9]+", " ", str(s).lower()).strip()


def main():
    careers_by_family, career_by_name = careers_index()
    from build_careers_data import CAREER_EXAMS
    fmt = {}
    if os.path.exists(PATTERNS):
        fmt = json.load(open(PATTERNS))
    uni_states = {k: v for k, v in json.load(open(UNIVERSITY_STATES)).items()
                  if not k.startswith("_")}
    access = {k: v for k, v in json.load(open(EXAM_ACCESS)).items()
              if not k.startswith("_")}
    d = pd.read_csv(SRC)
    active = d[d.status == "active"]
    # every active row states its stage, and one exam's rows agree: the
    # card keeps the first, so a blank or different one on a later row
    # would otherwise pass unseen
    stages = {"After Class 10", "After Class 12", "After graduation"}
    bad = active[~active["stage"].isin(stages)]
    assert bad.empty, (f"{SRC}: stage must be one of {sorted(stages)}: "
                       + ", ".join(f"{r.row_id} {r.stage!r}" for r in bad.itertuples()))
    mixed = active.groupby("exam_name")["stage"].nunique()
    assert (mixed == 1).all(), f"{SRC}: exams with two stages: {list(mixed[mixed > 1].index)}"
    dead = d[d.status != "active"]

    succ_aliases = defaultdict(set)
    for _, r in dead.iterrows():
        if pd.notna(r.replaced_by):
            succ_aliases[str(r.replaced_by)].add(str(r.exam_name))

    cards, seen = [], {}
    for name, g in active.groupby("exam_name", sort=True):
        # fold the group's rows: first NON-NULL value per column, not the
        # first row — JEE Main's fee sits on its 2nd row, NaN on its 1st
        f = {c: (g[c].dropna().iloc[0] if g[c].notna().any() else float("nan"))
             for c in g.columns}
        # pattern and its question counts must stay from the SAME row
        with_pat = g[g["paper_pattern"].notna()]
        if len(with_pat):
            f["paper_pattern"] = with_pat.iloc[0]["paper_pattern"]
            f["questions_marks"] = with_pat.iloc[0]["questions_marks"]
        # split on the LAST paren: "CUET (UG) (Common University…)" → "CUET (UG)"
        acro = name.rsplit(" (", 1)[0]
        sid = slug(acro)
        if sid in seen:  # acronym collisions (CUET central vs Christ) get
            sid = slug(name) + "-" + re.sub(r"[^a-z0-9]+", "-",
                                            str(f["scope"]).lower())[:20].strip("-")
        seen[sid] = True
        # "No UG entrance test in 2026" has no test month, whatever it says
        month, month_n = ((None, None)
                          if str(f["test_date"]).strip().lower().startswith("no ")
                          else month_of(f["test_date"]))
        apply_month, apply_month_n = first_month(f["forms_out"])
        aliases = set(str(a) for a in g.aliases.dropna() if str(a).strip())
        def _k(x):
            return re.sub(r"[^a-z0-9]", "", x.lower())
        # one-directional: the successor's acronym must contain the key —
        # otherwise Christ University's "CUET" inherits central CUET's history
        replaced_here = set()
        for key, olds in succ_aliases.items():
            if _k(acro).startswith(_k(key)):
                replaced_here |= olds
        aliases |= replaced_here
        streams = sorted({s.strip() for c in g.course.dropna()
                          for s in str(c).split(";")})
        pat = fmt.get(pattern_key(f["paper_pattern"], f["questions_marks"]), {})
        cards.append({
            "exam_id": sid,
            "name": name,
            "acronym": acro,
            "streams": streams,
            "degrees": sorted({str(x) for x in g.degrees.dropna()}),
            "scope": f["scope"],
            "scope_type": ("All India" if str(f["scope"]).strip() == "All India"
                           else str(f["scope"]).strip()
                           if str(f["scope"]).strip() in STATES
                           else "University"),
            # the university's home state, so AGRICET (ANGRAU) still reads
            # and filters as Andhra Pradesh; None for national/multi-campus
            "scope_state": (str(f["scope"]).strip()
                            if str(f["scope"]).strip() in STATES
                            else uni_states.get(sid)),
            # where the exam's candidates come from, not where its colleges
            # are: BITSAT and VITEEE are All India, KCET is Karnataka's
            "eligible_in": access.get(sid, {}).get("eligible_in"),
            "run_by": access.get(sid, {}).get("run_by"),
            # the backup-exam finder's subject check and private-seat CETs
            "subjects": access.get(sid, {}).get("subjects"),
            "fills_private": bool(access.get(sid, {}).get("fills_private")),
            # a state exam any Indian can sit, with reservation for that
            # state's residents (state PSCs, most state police boards)
            "reserved_for": access.get(sid, {}).get("reserved_for"),
            # a job recruitment ("Recruitment exam") rather than admission
            # to a course: every Government Jobs exam, and the armed forces
            # entries exam_access.json marks (Agniveer, Coast Guard, AFCAT)
            "recruitment": bool(access.get(sid, {}).get("recruitment"))
                           or "Government Jobs" in streams,
            "url": f["url"] if pd.notna(f["url"]) else None,
            "eligibility": (str(f["eligibility"]).strip()
                            if pd.notna(f["eligibility"]) else None),
            "fee_display": (str(f["application_fee"]).strip()
                            if pd.notna(f["application_fee"]) else None),
            "fee_number": fee_number(f["application_fee"]),
            "test_month": month,
            "test_month_n": month_n,
            "apply_month": apply_month,
            "apply_month_n": apply_month_n,
            "forms_out": str(f["forms_out"]) if pd.notna(f["forms_out"]) else None,
            "last_date": str(f["last_date"]) if pd.notna(f["last_date"]) else None,
            "test_date": str(f["test_date"]) if pd.notna(f["test_date"]) else None,
            "mode": str(f["mode"]) if pd.notna(f["mode"]) else None,
            "duration": str(f["duration"]) if pd.notna(f["duration"]) else None,
            "marking": str(f["marking"]) if pd.notna(f["marking"]) else None,
            "pattern": (str(f["paper_pattern"]).strip()
                        if pd.notna(f["paper_pattern"]) else None),
            "pattern_rows": pat.get("rows"),
            "pattern_note": pat.get("note") or None,
            "remarks": str(f["remarks"]) if pd.notna(f["remarks"]) else None,
            # who can sit it: after Class 10, after Class 12 (every college
            # entrance exam, the default) or after graduation (CDS, UPSC CSE)
            "stage": (str(f["stage"]).strip() if pd.notna(f["stage"])
                      else None),
            # recruitment exams' stages in order, "Prelims → Mains → ..."
            "selection_process": (str(f["selection_process"]).strip()
                                  if pd.notna(f["selection_process"]) else None),
            "replaces": sorted(replaced_here) or None,
            "aliases": sorted(aliases) or None,
            "predictor_exam": (str(f["avanti_predictor"]).strip()
                               if pd.notna(f["avanti_predictor"])
                               and str(f["avanti_predictor"]).strip() else None),
            "open_data_id": (str(f["avanti_open_data"]).strip()
                             if pd.notna(f["avanti_open_data"])
                             and str(f["avanti_open_data"]).strip() else None),
        })
        card = cards[-1]
        pred = card["predictor_exam"]
        fam = PREDICTOR_TO_FAMILY.get(pred or "")
        careers = list(careers_by_family.get(fam, []))
        if not careers:
            # exams outside the cutoff mapping (UCEED, NID): a stream that
            # IS a career name links to it (Design -> the Design career)
            STREAM_CAREERS = {
                "engineering": ["Computer Science / Information Technology",
                                "Mechanical / Mechatronics Engineering",
                                "Electrical / Electronics / Communications Engineering",
                                "Civil Engineering"],
                "pharma": ["Pharmacy"], "medical": ["Medicine (MBBS)"],
                "dental": ["Dentistry"], "nursing": ["Nursing"],
                "law": ["Law (LLB)"], "commerce": ["Chartered Accountancy (CA)", "Commerce"],
                "business": ["Business Administration (BBA / MBA)"],
                "science": ["Physics", "Chemistry", "Mathematics"],
                "defence": ["Indian Army Officer", "Indian Navy Officer",
                            "Indian Air Force Officer"],
            }
            # one career per stream first, then the rest, so a 3-stream exam
            # (COMEDK: Architecture / Engineering / Pharma) shows all three
            per_stream = [[nm for nm in (STREAM_CAREERS.get(_k2(st)) or [st])
                           if _k2(nm) in career_by_name] for st in streams]
            order = [lst[0] for lst in per_stream if lst] + \
                    [nm for lst in per_stream for nm in lst[1:]]
            careers = []
            for nm in order:
                if not any(c["label"] == nm for c in careers):
                    careers.append({"label": nm, "slug": career_by_name[_k2(nm)]})
            careers = careers[:5]
        # careers that name this exam as their entry (the armed forces: NDA
        # leads to the officer careers, Agniveer Vayu to Airman) come first
        named = [{"label": nm, "slug": career_by_name[_k2(nm)]}
                 for nm, ids in CAREER_EXAMS.items()
                 if card["exam_id"] in ids and _k2(nm) in career_by_name]
        if named:
            careers = (named + [c for c in careers
                                if c["label"] not in {n["label"] for n in named}])[:5]
        # an exam whose stream says too little (PAU-CET's "Engineering" is
        # agricultural and food engineering, not electrical) names its
        # careers in exam_access.json; [] means none. The list is used as
        # given, so it may pass the usual five (IAT: sciences and Bhopal's
        # three B.Tech branches)
        if "careers" in access.get(sid, {}):
            names = access[sid]["careers"]
            bad = [nm for nm in names if _k2(nm) not in career_by_name]
            assert not bad, f"{EXAM_ACCESS} {sid}: no such career {bad}"
            careers = [{"label": nm, "slug": career_by_name[_k2(nm)]}
                       for nm in names]
        card["careers"] = careers or None
        # families whose colleges live on the Colleges tab: JoSAA (128
        # engineering) and NEET (780 NMC medical colleges)
        if fam == "JoSAA":
            which = ("JEE Advanced" if acro.startswith("JEE Advanced")
                     else "JEE Main")
            card["colleges_link"] = f"/colleges?exam={which}"
        elif fam == "NEET":
            card["colleges_link"] = "/colleges?exam=NEET-UG"
        elif fam == "MHT-CET":
            card["colleges_link"] = "/colleges?exam=MHT CET"
        elif fam in SPINE_EXAM_LABEL:
            card["colleges_link"] = f"/colleges?exam={SPINE_EXAM_LABEL[fam]}"
        elif acro in ("CUET (UG)", "IAT", "AIIMS-EE"):
            # DU colleges (CUET), the IISERs (IAT) and the AIIMS (nursing)
            # live on the tab too
            card["colleges_link"] = f"/colleges?exam={acro}"
        elif COLLEGE_CHIP.get(card["exam_id"]) in TAB_EXAMS:
            card["colleges_link"] = f"/colleges?exam={COLLEGE_CHIP[card['exam_id']]}"
        elif acro in TAB_EXAMS:
            # any exam the Colleges tab carries cards for (BITSAT)
            card["colleges_link"] = f"/colleges?exam={acro}"
        else:
            card["colleges_link"] = None

    # how many apply (sourced, one row per exam:
    # data-sources/exam_applicants.csv). The homepage's backup-exam finder
    # ranks exams by `applicants`, most first. The CSV's seat and acceptance
    # columns are research notes: not shown until they're from official
    # numbers with one definition.
    app = pd.read_csv(APPLICANTS, dtype={"exam_id": "string"})
    by_id = {c["exam_id"]: c for c in cards}
    unknown = sorted(set(app.exam_id.dropna()) - set(by_id))
    assert not unknown, f"{APPLICANTS}: exam ids with no card: {unknown}"
    for c in cards:
        c["applicants"] = None
        c["vacancies"] = None
    def whole(v, what):
        assert v == v and float(v) == int(v) and int(v) > 0, \
            f"{APPLICANTS} {r.exam_id}: {what} must be a whole number, got {v!r}"
        return int(v)

    def given(v):
        return v == v and str(v).strip() != ""

    for r in app.itertuples():
        c = by_id.get(r.exam_id)
        # recruitment exams: the posts notified in a cycle
        if given(r.vacancies):
            assert given(r.source_vacancies_url), f"{r.exam_id}: vacancies with no source"
            what = r.vacancies_what if given(r.vacancies_what) else None
            c["vacancies"] = {"count": whole(r.vacancies, "vacancies"),
                              "year": whole(r.vacancies_year, "vacancies_year"),
                              # which posts the count covers, when it's
                              # more than one (TN: constable, warder, fireman)
                              "what": None if what == "Posts notified" else what,
                              "source": r.source_vacancies_url}
        # registered (applied) when known, else appeared; the card labels
        # which ("Applied" / "Appeared")
        basis = ("registered" if given(r.applicants_registered)
                 else "appeared" if given(r.applicants_appeared) else None)
        if basis is None:
            continue
        assert given(r.source_applicants_url), f"{r.exam_id}: applicants with no source"
        c["applicants"] = {"count": whole(getattr(r, f"applicants_{basis}"),
                                          f"applicants_{basis}"),
                           "basis": basis,
                           "year": whole(r.applicants_year, "applicants_year"),
                           "source": r.source_applicants_url}
    # GATE: pass marks per paper and category group, and paper counts. A
    # pass mark, not an admission cut-off (those are GATE scores, on the
    # M.Tech rows of the college pages)
    gate = by_id.get("gate")
    assert gate, "no GATE card (exam_id gate) for scripts/gate_qualifying_marks.json"
    gate["qualifying_marks"] = json.load(open(GATE_FACTS))
    print("with applicants:", sum(1 for c in cards if c["applicants"]))
    print("with vacancies:", sum(1 for c in cards if c["vacancies"]))
    stages = {"After Class 10", "After Class 12", "After graduation"}
    odd = {c["exam_id"]: c["stage"] for c in cards if c["stage"] not in stages}
    assert not odd, f"stage must be one of {stages} on every active row of {SRC}: {odd}"

    # exam_id is the React key and the expand toggle — a duplicate breaks both
    ids = [c["exam_id"] for c in cards]
    dupes = {i for i in ids if ids.count(i) > 1}
    assert not dupes, f"duplicate exam_ids: {dupes}"

    # an exam whose id changed keeps the old one, so links and stars saved on
    # it still open its page (pages/exams/[id].js)
    for c in cards:
        if c["exam_id"] in FORMER_EXAM_IDS:
            c["former_ids"] = FORMER_EXAM_IDS[c["exam_id"]]
    lost = set(FORMER_EXAM_IDS) - set(ids)
    assert not lost, f"FORMER_EXAM_IDS names exams that are gone: {lost}"
    clash = {o for v in FORMER_EXAM_IDS.values() for o in v} & set(ids)
    assert not clash, f"former exam ids that are live ids again: {clash}"

    no_access = [c["exam_id"] for c in cards if not c["eligible_in"]]
    assert not no_access, f"exams missing from {EXAM_ACCESS}: {no_access}"

    unmapped = [c["exam_id"] for c in cards
                if c["scope_type"] == "University" and c["exam_id"] not in
                json.load(open(UNIVERSITY_STATES))]
    if unmapped:
        print(f"WARNING: university exams missing from {UNIVERSITY_STATES}: {unmapped}")

    os.makedirs("public/data/exams", exist_ok=True)
    import datetime
    json.dump({"date": datetime.date.today().strftime("%-d %B %Y")},
              open("public/data/last_updated.json", "w"))
    with open(OUT, "w") as fh:
        # allow_nan=False: a NaN would make exams.json unreadable to JSON.parse
        json.dump(cards, fh, indent=1, allow_nan=False)
    print(f"{len(cards)} exam cards → {OUT}")
    print("with fee:", sum(1 for c in cards if c["fee_number"]))
    print("with month:", sum(1 for c in cards if c["test_month"]))
    print("with application month:", sum(1 for c in cards if c["apply_month"]))
    print("predictor-linked:", sum(1 for c in cards if c["predictor_exam"]))
    print("carrying replaced-aliases:", sum(1 for c in cards if c["replaces"]))
    print("streams:", sorted({s for c in cards for s in c["streams"]}))


if __name__ == "__main__":
    main()
