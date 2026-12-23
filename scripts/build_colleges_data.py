"""Build public/data/colleges/colleges.json — the College tab's dataset.

WHAT THIS IS. One row per college, for pure information display: identity,
NIRF rank + trend, placement outcomes, accreditation, and the programs it
offers. NOT cutoffs — those are the predictor's job, and the row carries only
one indicative rank per branch so the branch list can be ordered by
competitiveness.

THE SPINE IS THE AISHE CODE. `overall_college_mapping` (Priyanka's crosswalk,
external_data_sources/metadata/build_overall_college_mapping.py) is one row per
AISHE institution with pre-computed join keys for NIRF, JoSAA, KCET and NMC;
NAAC joins on aishe_code directly. Everything here keys on aishe_code so that
when this table moves to AFDB Postgres it is already a join, not a re-match.

SCOPE. JoSAA (engineering) first, because it is the most holistic single
counselling body — 128 institutes across every state, one rank space. The
builder is deliberately per-source so KCET / TG-EAPCET / GUJCET / NEET can be
added as further `--source` blocks without reshaping the row.

MEDICAL (added Sep 2026). Spine = nmc_fact_mbbs_seats, the NMC's own list of
every MBBS college with its approved annual intake — 780 colleges, all of
which appear in students' NEET predictor lists. Enrichment rides Priyanka's
crosswalk (nmc_college_name -> aishe_code, 498 matched; the rest are mostly
colleges newer than the AISHE vintage, which appear with identity from NMC
alone). NIRF Medical ranks reach an NMC college two ways: the crosswalk's
nirf_institute_ids where present, plus a state-constrained name match against
the ~100 NIRF-Medical-ranked names with hand-verified pins for the
university-umbrella cases (NIRF ranks "Banaras Hindu University"; the NMC row
is "Institute of Medical Sciences, BHU"). PG-only institutes (PGIMER, SGPGI,
NIMHANS, SCTIMST, ILBS) rightly match nothing — they admit no MBBS batch.
NEET closing ranks (Dec 2026): each MBBS / BDS programme carries its open-
category All India Quota rank and its home-state quota rank, each from its
latest year (add_neet_cutoffs). Counselling names like "KGMC, LUCKNOW" reach
a card only through the reviewed predictor crosswalk
(data-sources/predictor_college_crosswalk.csv), never a fuzzy match here.

COVERAGE IS HONEST, NOT PADDED. Every enriched field carries its own source and
year, because the vintages genuinely differ (AISHE 2024-25, NIRF 2025, placement
AY 2023-24). A field we do not have is null with a stated reason where the
reason is structural — e.g. IITs/NITs/IIITs are statutorily exempt from NAAC, so
"no grade" is a fact about the accreditation regime, not missing data.
"""
from __future__ import annotations

import argparse
import hashlib
import collections
import json
import os
import re
from pathlib import Path

import pandas as pd

OUT = Path(__file__).resolve().parent.parent / "public" / "data" / "colleges" / "colleges.json"

# JoSAA program names encode branch + duration + degree in one string:
#   "Computer Science and Engineering (4 Years, Bachelor of Technology)"
PROGRAM_RE = re.compile(r"^(.*?)\s*\((\d+)\s*Years?,\s*(.*)\)$")


def split_program(p: str):
    m = PROGRAM_RE.match(str(p))
    if m:
        return m.group(1).strip(), int(m.group(2)), m.group(3).strip()
    return str(p).strip(), None, None


def parse_rank(v):
    """JoSAA ranks are strings; 123 rows carry a 'P' suffix (preparatory).

    Sorting the raw string puts CSE at 33833 instead of 4162, so this must run
    before any ordering. Preparatory ranks are a different rank space and are
    dropped rather than mixed in.
    """
    s = str(v).strip()
    if not s or s.lower() in ("nan", "none"):
        return None, False
    prep = s.upper().endswith("P")
    digits = re.sub(r"[^0-9]", "", s)
    if not digits:
        return None, prep
    return int(digits), prep


# branch text -> career page: JoSAA branch strings resolve to a parent
# branch (exam_branch_mapping) and each parent to its career slug
# (branch_to_career.json, built by build_careers_data.py) — so a branch in
# a college's programme table can link to "what does this lead to".
EXAM_BRANCH_MAP = "data-sources/exam_branch_mapping.csv"
BRANCH_TO_CAREER = "public/data/careers/branch_to_career.json"


def career_lookup(exam="JoSAA"):
    import csv
    b2c = json.load(open(BRANCH_TO_CAREER))
    base_to_career = {}
    conflicts = set()
    with open(EXAM_BRANCH_MAP) as fh:
        for r in csv.DictReader(fh):
            if r["exam"] != exam:
                continue
            # strip ONLY the trailing "(4 Years, Bachelor of Technology)" —
            # a first-paren split collapses "CSE (Cyber Security)" into
            # plain CSE and links the wrong career
            base = re.sub(r"\s*\(\d+\s*Years?,[^)]*\)$", "",
                          r["branch_raw"]).strip()
            cid = b2c.get(r["branch_id"])
            if cid:
                if base in base_to_career and base_to_career[base] != cid:
                    conflicts.add(base)
                base_to_career.setdefault(base, cid)
    # a branch whose NAME is itself a career wins its own page
    # ("Engineering Physics" -> engineering-physics, not physics)
    career_ids = set(b2c.values())
    for base in list(base_to_career):
        exact = re.sub(r"[^a-z0-9]+", "-", base.lower()).strip("-")
        if exact in career_ids:
            base_to_career[base] = exact
            conflicts.discard(base)
    for b in sorted(conflicts):
        print(f"  WARNING: branch base maps to two careers, kept first: {b}")
    return base_to_career


# Public / Private / Government-aided from AISHE's kind + management fields.
# The few colleges AISHE leaves blank are pinned by name (all verified):
# BIT Mesra and its off-campuses are a private deemed university; ICT Mumbai
# is a state-funded deemed university.
PUBLIC_KINDS = {
    "Institute of National Importance", "Central University",
    "State Public University", "Deemed University-Government",
    "Institutes under Ministries",
}
PRIVATE_NAME_PINS = ("Birla Institute of Technology",)
# NIELIT is an autonomous body under MeitY — public, but AISHE leaves it blank
PUBLIC_NAME_PINS = ("Institute of Chemical Technology",
                    "National Institute of Electronics")


def ownership_of(kind, management, name):
    k, m = str(kind or ""), str(management or "")
    # "Private Un-Aided" contains "Aided": check the negative first
    if re.search(r"un-?aided", f"{k} {m}", re.I):
        return "Private"
    if "Aided" in k or "Aided" in m:
        return "Government-aided"
    if k in PUBLIC_KINDS or "Government" in m:
        return "Public"
    if "Private" in k or "Private" in m:
        return "Private"
    if any(p in name for p in PRIVATE_NAME_PINS):
        return "Private"
    if any(p in name for p in PUBLIC_NAME_PINS):
        return "Public"
    return None


def disciplines_of(programs):
    """Macro education types from what the college actually admits into.
    JoSAA's universe is engineering-first; Architecture/Planning/Science
    surface for the SPAs and the BSc-degree institutes (Akshay: show the
    macro type, 3-4 max)."""
    found, has_eng = [], False
    for p in programs.get("list", []):
        b = str(p.get("branch", "")).lower()
        deg = str(p.get("degree", "")).lower()
        if "architect" in b:
            found.append("Architecture")
        elif "planning" in b:
            found.append("Planning")
        elif "bachelor of science" in deg:
            found.append("Science")
        else:
            has_eng = True
    out = (["Engineering"] if has_eng else []) + sorted(set(found))
    return out[:4]


def build_josaa(client):
    from google.cloud import bigquery  # noqa: F401

    print("Querying BigQuery…")

    # ── identity: AISHE spine, across all three AISHE dims ───────────────────
    # JoSAA is the SPINE, the crosswalk is enrichment. Keying off the crosswalk
    # instead would silently drop the 32 institutes it has not matched yet —
    # mostly IIITs and NIELIT centres (IIIT Bhopal, IIIT Sri City, NIELIT
    # Aurangabad...). A directory that omits real colleges is worse than one
    # that shows them with blank rankings, so unmatched institutes appear with
    # aishe_code = null and enrichment absent.
    identity = client.query("""
    WITH latest AS (
      SELECT MAX(year) AS y FROM `avantifellows.external_data_sources.josaa_fact_cutoffs`
    ),
    josaa AS (
      SELECT DISTINCT institute AS josaa_name
      FROM `avantifellows.external_data_sources.josaa_fact_cutoffs`
      WHERE year = (SELECT y FROM latest)
    ),
    m AS (
      SELECT aishe_code, josaa_institute_name AS josaa_name, nirf_institute_ids
      FROM `avantifellows.external_data_sources.overall_college_mapping`
      WHERE josaa_institute_name IS NOT NULL AND josaa_institute_name != ''
    ),
    aishe AS (
      SELECT aishe_code, name, state, district, website, year_of_establishment,
             college_type AS kind, management
      FROM `avantifellows.external_data_sources.aishe_dim_colleges`
      UNION ALL
      SELECT aishe_code, name, state, district, website, year_of_establishment,
             university_type AS kind, CAST(NULL AS STRING) AS management
      FROM `avantifellows.external_data_sources.aishe_dim_universities`
      UNION ALL
      SELECT aishe_code, name, state, district, website, year_of_establishment,
             standalone_type AS kind, management
      FROM `avantifellows.external_data_sources.aishe_dim_standalone_institutions`
    )
    SELECT j.josaa_name, m.aishe_code, m.nirf_institute_ids,
           a.name AS aishe_name, a.state, a.district, a.website,
           a.year_of_establishment, a.kind, a.management
    FROM josaa AS j
    LEFT JOIN m ON m.josaa_name = j.josaa_name
    LEFT JOIN aishe AS a ON a.aishe_code = m.aishe_code
    """).to_dataframe()

    # ── NIRF: latest rank + a short history, Engineering category ────────────
    nirf = client.query("""
    SELECT institute_id, institute_name, ranking_year, nirf_rank, overall_score
    FROM `avantifellows.external_data_sources.nirf_fact_rankings`
    WHERE ranking_category = 'Engineering' AND nirf_rank IS NOT NULL
    """).to_dataframe()

    # Rank-band rows (101-150 etc.): NIRF publishes NO institute_id for these,
    # so they can't ride the crosswalk — they are matched to a college by the
    # NIRF-printed name of its exactly-ranked years (same site, same
    # formatting). This is what turns "PEC #87 (2022)" into "PEC, band 101-150
    # in 2025": a college that slid out of the top 100 still has a current,
    # honest NIRF position instead of a stale rank.
    bands = client.query("""
    SELECT institute_name, ranking_year, rank_band
    FROM `avantifellows.external_data_sources.nirf_fact_rankings`
    WHERE ranking_category = 'Engineering' AND rank_band IS NOT NULL
    """).to_dataframe()

    # ── placement: UG 4-year is what a JoSAA applicant is entering ───────────
    # Fall back through older NIRF editions per institute rather than showing
    # a blank; the year travels with the number so an old figure is never
    # passed off as current.
    # First-party since Aug 2026: nirf_fact_dcs_placements is parsed straight
    # from the institutes' own NIRF filings (external_data_sources nirf/), has
    # ~2x the institutes of the old Dataful-derived aggregate (rank-band
    # colleges file DCS PDFs too), no known holes, and carries
    # graduated_on_time so both percentages share a real denominator.
    place = client.query(f"""
    SELECT p.institute_id, p.edition_year AS ranking_year,
           p.graduating_academic_year AS academic_year, p.median_salary,
           {ENG_UG5_COLS},
           {ENG_UG_INTAKE_COL}
    FROM `avantifellows.external_data_sources.nirf_fact_dcs_placements` p
    {ENG_UG_INTAKE_JOIN}
    {ENG_UG5_JOIN}
    WHERE p.discipline = 'Engineering'
      AND p.program_level = 'UG-4Y'
      AND NOT p.superseded
      AND p.median_salary IS NOT NULL AND p.median_salary > 0
      AND p.graduated_on_time IS NOT NULL AND p.graduated_on_time > 0
    """).to_dataframe()

    # ── gender mix: women as a share of enrolled UG students ─────────────────
    # From the institutes' own NIRF filings (dcs_strength), UG levels only —
    # that's the cohort a JoSAA applicant would join. Latest edition per
    # institute; the year ships with the number.
    gender = client.query("""
    SELECT institute_id, edition_year,
           SUM(male) AS male, SUM(female) AS female
    FROM `avantifellows.external_data_sources.nirf_fact_dcs_strength`
    WHERE discipline = 'Engineering'
      AND program_level LIKE 'UG%'
      AND total IS NOT NULL AND total > 0
    GROUP BY institute_id, edition_year
    """).to_dataframe()

    # ── fees: hand-collected from each college's own fee page ────────────────
    # Entry-year figures (first semester/year incl. one-time charges),
    # annualised in the clean layer. One number per college: the median
    # across its courses — fee spread within a college is small next to the
    # spread between colleges, and a range would crowd the expander.
    fees = client.query("""
    SELECT
      college_id AS aishe_code,
      CAST(APPROX_QUANTILES(IF(demo_id = 'OPEN', annual_total_fee, NULL), 2)[OFFSET(1)] AS INT64) AS annual_fee_open,
      CAST(APPROX_QUANTILES(IF(tuition_fee = 0 AND (category IN ('SC','ST') OR is_pwd), annual_total_fee, NULL), 2)[OFFSET(1)] AS INT64) AS annual_fee_waived,
      CAST(APPROX_QUANTILES(annual_hostel_mess_fee, 2)[OFFSET(1)] AS INT64) AS annual_hostel_mess,
      APPROX_TOP_COUNT(source_url, 1)[OFFSET(0)].value AS source_url
    FROM `avantifellows.external_data_sources.collegefees_fact_costs`
    WHERE counselling = 'JOSAA'
    GROUP BY college_id
    """).to_dataframe()

    naac = client.query("""
    SELECT aishe_id, current_grade, current_cgpa, current_cycle_number, date_of_declaration
    FROM `avantifellows.external_data_sources.naac_dim_colleges`
    UNION ALL
    SELECT aishe_id, current_grade, current_cgpa, current_cycle_number, date_of_declaration
    FROM `avantifellows.external_data_sources.naac_dim_universities`
    """).to_dataframe()

    # ── programs + one indicative rank, from the cutoffs fact ────────────────
    # AI/OPEN/Gender-Neutral in the LAST round of the latest year: the single
    # most comparable number across institutes. Full category x gender x quota
    # x round detail stays in the predictor.
    prog = client.query("""
    WITH latest AS (
      SELECT MAX(year) AS y FROM `avantifellows.external_data_sources.josaa_fact_cutoffs`
    ), lr AS (
      SELECT MAX(round) AS r FROM `avantifellows.external_data_sources.josaa_fact_cutoffs`
      WHERE year = (SELECT y FROM latest)
    )
    SELECT institute, academic_program_name, quota, seat_type, gender,
           closing_rank, closing_is_preparatory,
           opening_rank, opening_is_preparatory,
           (SELECT y FROM latest) AS year, (SELECT r FROM lr) AS round
    FROM `avantifellows.external_data_sources.josaa_fact_cutoffs`
    WHERE year = (SELECT y FROM latest) AND round = (SELECT r FROM lr)
    """).to_dataframe()

    return identity, nirf, bands, place, gender, fees, naac, prog


# ── medical: NMC spine ───────────────────────────────────────────────────────

# NIRF Medical entries whose printed name is a university umbrella or a
# format variant the state-constrained matcher can't resolve. Values are the
# NMC college string VERBATIM (typos like "Varansi" included — it's the join
# key). Every pin verified against the NMC 2024-25 list; university pins name
# the university's one MBBS college. Deliberately NOT pinned: PG-only
# institutes (no MBBS batch), SVIMS Tirupati (its NMC row is the separate
# women's college), Siksha `O` Anusandhan (two SUM Hospital rows in NMC —
# ambiguous which the rank describes).
NIRF_MEDICAL_PINS = {
    "banaras hindu university": "Institute of Medical Sciences, BHU, Varansi",
    "aligarh muslim university": "Jawaharlal Nehru Medical College, Aligarh",
    "srm institute of science technology":
        "SRM Medical College Hospital & Research Centre, Kancheepuram",
    "s r m institute of science technology":
        "SRM Medical College Hospital & Research Centre, Kancheepuram",
    "saveetha institute of medical technical sciences":
        "Saveetha Medical College and Hospital, Kanchipuram",
    "sri ramachandra institute of higher education research":
        "Sri Ramachandra Medical College & Research Institute, Chennai",
    "chettinad academy of research education":
        "Chettinad Hospital & Research Institute, Kanchipuram",
    "psg institute of medical sciences research":
        "PSG Institute of Medical Sciences, Coimbatore",
    "madras medical college government general hospital":
        "Madras Medical College, Chennai",
    "sawai man singh medical college": "SMS Medical College, Jaipur",
    "government medical college hospital|chandigarh":
        "Government Medical College, Chandigarh",
    "government medical college thiruvananthapuram":
        "Medical College, Thiruvananthapuram",
    "university college of medical sciences":
        "University College of Medical Sciences & GTB Hospital, New Delhi",
    "kasturba medical college|manipal": "Kasturba Medical College, Manipal",
    "kasturba medical college|mangaluru": "Kasturba Medical College, Mangalore",
    "kasturba medical college|mengaluru": "Kasturba Medical College, Mangalore",
    "kalinga institute of industrial technology":
        "Kalinga Institute of Medical Sciences, Bhubaneswar",
    "scb medical college hospital": "SCB Medical College, Cuttack",
    "krishna institute of medical sciences deemed university":
        "Krishna Institute of Medical Sciences, Karad",
    "annamalai university": "Rajah Muthiah Medical College, Annamalainagar",
    "jamia hamdard": "Hamdard Institute of Medical Sciences & Research, New Delhi",
    "maharishi markandeshwar":
        "Maharishi Markandeshwar Institute Of Medical Sciences & Research, Mullana, Ambala",
    "maharishi markandeshwar deemed to be university":
        "Maharishi Markandeshwar Institute Of Medical Sciences & Research, Mullana, Ambala",
    "datta meghe institute of medical sciences":
        "Jawaharlal Nehru Medical College, Sawangi (Meghe), Wardha",
    "datta meghe institute of higher education research":
        "Jawaharlal Nehru Medical College, Sawangi (Meghe), Wardha",
    "dr d y patil vidyapeeth":
        "Dr. D Y Patil Medical College, Hospital and Research Centre, Pimpri, Pune",
    "padmashree dr d y patil vidyapeeth mumbai":
        "Padmashree Dr. D.Y.Patil Medical College, Navi Mumbai",
    "pt b d sharma pgims":
        "Pt. B D Sharma Postgraduate Institute of Medical Sciences, Rohtak (Haryana)",
    "pandit bhagwat dayal sharma university of health sciences":
        "Pt. B D Sharma Postgraduate Institute of Medical Sciences, Rohtak (Haryana)",
    # Amrita's ranked medical school is the Kochi flagship (the Faridabad
    # campus opened 2022, after the rank history begins)
    "amrita vishwa vidyapeetham": "Amrita School of Medicine, Elamkara, Kochi",
}

_MED_STOP = {"the", "of", "and"}


def _mnorm(s: str) -> str:
    # apostrophes vanish, not split: "Galgotia's" must equal NIRF's "Galgotias"
    s = re.sub(r"['’`]", "", str(s).lower()).replace("&", " and ")
    s = re.sub(r"\bgovt\.?\b", "government", s)
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return " ".join(t for t in s.split() if t not in _MED_STOP)


def _mshort(s: str) -> str:
    return _mnorm(str(s).split(",")[0])


# display-only spelling fixes; the NMC string stays verbatim as the join key
NMC_TYPO_FIXES = {"Varansi": "Varanasi", "Odhisha": "Odisha",
                  "Telengana": "Telangana", "Resarch": "Research",
                  "Reseach": "Research", "Instt. Of": "Institute of"}


# NMC colleges whose crosswalk AISHE record is another college: NMC name ->
# that code. The card keeps the code as its id (stars, links and the
# reviewed name crosswalks point at it) but takes nothing from the record.
NMC_WRONG_AISHE = {
    # a fuzzy match to "Jawaharlal Nehru Memorial P.G. College, Barabanki"
    # (jnmpgbbk.org); JNMC is part of AMU and has no AISHE record of its own
    "Jawaharlal Nehru Medical College, Aligarh": "C-42485",
}


def clean_nmc_name(s: str) -> str:
    """NMC prints footnote markers and seat-split notes inside the name."""
    s = re.sub(r"\s*\((?=[^)]*(?:seats|Formerly))[^)]*\)", "", str(s))
    s = re.sub(r"[*#]+\s*$", "", s).strip().rstrip(",").strip()
    for bad, good in NMC_TYPO_FIXES.items():
        s = s.replace(bad, good)
    return s


def match_nirf_medical_to_nmc(nirf_med, nmc):
    """NIRF-Medical institute -> NMC college name. State-constrained exact /
    short-name / fuzzy tiers, then the hand pins. Only unique hits count."""
    import difflib
    st_alias = {"orissa": "odisha", "pondicherry": "puducherry",
                "new delhi": "delhi", "nct delhi": "delhi"}
    def nst(s):
        x = _mnorm(s)
        return st_alias.get(x, x)

    nmc_rows = list(nmc.itertuples())
    # the pins' keys normalised the way the lookup is: _mnorm drops "of", so
    # a key written "datta meghe institute of ..." never matched
    pins = {"|".join(_mnorm(p) for p in k.split("|")): v for k, v in NIRF_MEDICAL_PINS.items()}
    by_id = {}
    for r in nirf_med[["institute_id", "institute_name", "state", "city"]].drop_duplicates().itertuples():
        pin = (pins.get(f"{_mnorm(r.institute_name)}|{_mnorm(r.city)}")
               or pins.get(_mnorm(r.institute_name)))
        if pin:
            by_id[r.institute_id] = pin
            continue
        cand = [x for x in nmc_rows if nst(x.state) == nst(r.state)]
        n_full, n_city = _mnorm(r.institute_name), _mnorm(f"{r.institute_name} {r.city}")
        hits = [x for x in cand if _mnorm(x.college) in (n_full, n_city)]
        if not hits:
            hits = [x for x in cand if _mshort(x.college) == _mshort(r.institute_name)]
        if not hits:
            hits = [x for x in cand
                    if difflib.SequenceMatcher(None, _mnorm(x.college), n_city).ratio() >= 0.88
                    or difflib.SequenceMatcher(None, _mshort(x.college), _mshort(r.institute_name)).ratio() >= 0.92]
        if len(hits) == 1:
            by_id[r.institute_id] = hits[0].college
    return by_id


def build_medical(client):
    print("Querying BigQuery (medical)…")
    nmc = client.query("""
    SELECT college, state, district, university, management_category,
           year_of_inception, annual_intake_seats
    FROM `avantifellows.external_data_sources.nmc_fact_mbbs_seats`
    WHERE snapshot = '2024-25'
    """).to_dataframe()

    xwalk = client.query("""
    WITH aishe AS (
      SELECT aishe_code, name, state, district, website, year_of_establishment,
             college_type AS kind, management
      FROM `avantifellows.external_data_sources.aishe_dim_colleges`
      UNION ALL
      SELECT aishe_code, name, state, district, website, year_of_establishment,
             university_type AS kind, CAST(NULL AS STRING) AS management
      FROM `avantifellows.external_data_sources.aishe_dim_universities`
      UNION ALL
      SELECT aishe_code, name, state, district, website, year_of_establishment,
             standalone_type AS kind, management
      FROM `avantifellows.external_data_sources.aishe_dim_standalone_institutions`
    )
    SELECT m.nmc_college_name, m.aishe_code, m.nirf_institute_ids,
           a.name AS aishe_name, a.website, a.kind
    FROM `avantifellows.external_data_sources.overall_college_mapping` AS m
    LEFT JOIN aishe AS a ON a.aishe_code = m.aishe_code
    WHERE m.nmc_college_name IS NOT NULL AND m.nmc_college_name != ''
    """).to_dataframe()

    nirf_med = client.query("""
    SELECT institute_id, institute_name, state, city, ranking_year,
           nirf_rank, overall_score
    FROM `avantifellows.external_data_sources.nirf_fact_rankings`
    WHERE ranking_category = 'Medical' AND nirf_rank IS NOT NULL
    """).to_dataframe()

    place = client.query("""
    SELECT institute_id, edition_year AS ranking_year,
           graduating_academic_year AS academic_year, median_salary,
           graduated_on_time, students_placed, higher_studies_selected,
           first_year_intake
    FROM `avantifellows.external_data_sources.nirf_fact_dcs_placements`
    WHERE discipline = 'Medical' AND program_level = 'UG-5Y'
      AND NOT superseded
      AND median_salary IS NOT NULL AND median_salary > 0
      AND graduated_on_time IS NOT NULL AND graduated_on_time > 0
    """).to_dataframe()

    gender = client.query("""
    SELECT institute_id, edition_year,
           SUM(male) AS male, SUM(female) AS female
    FROM `avantifellows.external_data_sources.nirf_fact_dcs_strength`
    WHERE discipline = 'Medical' AND program_level = 'UG-5Y'
      AND total IS NOT NULL AND total > 0
    GROUP BY institute_id, edition_year
    """).to_dataframe()

    # NMC's live list: the colleges opened since the 2024-25 seat matrix
    live = client.query("""
    SELECT fetched_on, college_code, college, state, university,
           management_type, year_of_inception, approved_seats
    FROM `avantifellows.external_data_sources.nmc_fact_mbbs_colleges`
    """).to_dataframe()

    # their AISHE records, through the crosswalk's live-list codes
    live_aishe = client.query("""
    WITH aishe AS (
      SELECT aishe_code, name, website FROM `avantifellows.external_data_sources.aishe_dim_colleges`
      UNION ALL
      SELECT aishe_code, name, website FROM `avantifellows.external_data_sources.aishe_dim_universities`
      UNION ALL
      SELECT aishe_code, name, website FROM `avantifellows.external_data_sources.aishe_dim_standalone_institutions`
    )
    SELECT code AS college_code, m.aishe_code, a.name AS aishe_name, a.website
    FROM `avantifellows.external_data_sources.overall_college_mapping` AS m,
         UNNEST(m.nmc_college_codes) AS code
    LEFT JOIN aishe AS a ON a.aishe_code = m.aishe_code
    """).to_dataframe()
    live = live.merge(live_aishe, on="college_code", how="left")

    return nmc, xwalk, nirf_med, place, gender, live


def nmc_live_new_rows(live, mbbs_career, used_ids, prior_rows):
    """Cards for the colleges on NMC's live list that no 2024-25 card is.

    scripts/nmc_live_crosswalk.json (scripts/build_nmc_live_crosswalk.py, hand-
    reviewed) says which live college is which card, or "new". Only "new" ones
    get a card here, keyed on NMC's college code so the id never changes as NMC
    edits the name. A live college the crosswalk doesn't know stops the build:
    re-run the crosswalk and review it first.
    """
    xw = json.load(open(Path(__file__).resolve().parent / "nmc_live_crosswalk.json"))
    decided = {**xw.get("auto", {}), **xw.get("decisions", {})}
    unknown = sorted(set(live.college_code) - set(decided))
    if unknown:
        raise SystemExit(f"{len(unknown)} live NMC colleges not in nmc_live_crosswalk.json "
                         f"(e.g. {unknown[:3]}): run scripts/build_nmc_live_crosswalk.py")
    # an AISHE code another card holds is that card's (the 2024-25 crosswalk
    # put a few on the wrong college; changing them would change card ids)
    held = {r["aishe_code"] for r in prior_rows if r.get("aishe_code")}
    out = []
    for r in live.sort_values("college_code").itertuples():
        if decided[r.college_code]["college_id"] != "new":
            continue
        aishe_code = (r.aishe_code if isinstance(r.aishe_code, str) and r.aishe_code
                      and r.aishe_code not in held else None)
        display = clean_nmc_name(r.college)
        # NMC writes a rename into the name: the card shows the new name
        display = re.sub(r"\s*[\(,]?\s*(?:previously|formerly|erstwhile|since-)[^)]*\)?",
                         "", display, flags=re.I).strip(" ,")
        cid = "nmclive:" + re.sub(r"[^a-z0-9]+", "-", r.college_code.lower()).strip("-")
        assert cid not in used_ids, cid
        used_ids.add(cid)
        seats = None if pd.isna(r.approved_seats) else int(r.approved_seats)
        year = None if pd.isna(r.year_of_inception) else int(r.year_of_inception)
        govt = r.management_type == "Government"
        src = f"NMC college list ({r.fetched_on})"
        out.append({
            "college_id": cid,
            "aishe_code": aishe_code,
            "name": r.aishe_name if aishe_code and isinstance(r.aishe_name, str) else r.college,
            "display_name": display,
            "aka": [r.college] if r.college != display else [],
            "state": r.state,
            "state_is_inferred": False,
            # the live list has no district column
            "district": None,
            "kind": "Medical College",
            "management": "Government" if govt else r.management_type,
            "ownership": "Public" if govt else "Private",
            "disciplines": [],
            "year_established": year,
            "website": (r.website if aishe_code and isinstance(r.website, str)
                        and r.website.strip() not in ("", "-", "NA", "None") else None),
            "university": r.university if isinstance(r.university, str) and r.university else None,
            "entrance_exams": ["NEET-UG"],
            "counselling": "MCC / state NEET counselling",
            "programs": {
                "count": 1,
                "degrees": ["MBBS"],
                "list": [{
                    "branch": "MBBS", "years": 5.5, "degree": "MBBS", "seats": seats,
                    "indicative_closing_rank": None, "indicative_opening_rank": None,
                    "career_id": mbbs_career,
                }],
                "source": src,
                "rank_note": None,
                "seats_note": "Annual MBBS intake approved by NMC.",
            },
            "nirf": None,
            "ug_gender": None,
            "fees": None,
            "placement": None,
            "naac": {"grade": None, "cgpa": None, "cycle": None, "not_applicable_reason": None},
            "data_sources": {
                "identity": src + (" / AISHE 2024-25" if aishe_code else ""), "programs": src, "ranking": None,
                "placement": None, "accreditation": None,
            },
        })
    return out


def build_dental(client):
    """The National Dental Commission's BDS colleges (external_data_sources
    ndc/) and their 2026-27 seats by course x speciality."""
    print("Querying BigQuery (dental)…")
    ndc = client.query("""
    SELECT * FROM `avantifellows.external_data_sources.ndc_dim_dental_colleges`
    """).to_dataframe()
    seats = client.query("""
    SELECT ndc_id, course, speciality, academic_year, permitted_seats
    FROM `avantifellows.external_data_sources.ndc_fact_dental_seats`
    """).to_dataframe()
    return ndc, seats


def ndc_new_rows(ndc, seats, dental_career, used_ids, prior_rows):
    """Cards for the dental colleges no existing card is.

    scripts/ndc_crosswalk.json (scripts/build_ndc_crosswalk.py, hand-reviewed)
    says which NDC college is which card, or "new". The card shows BDS seats
    (2026-27, else the list's 2025-26) and the MDS specialities. A college the
    crosswalk doesn't know stops the build.
    """
    xw = json.load(open(Path(__file__).resolve().parent / "ndc_crosswalk.json"))
    decided = {**xw.get("auto", {}), **xw.get("decisions", {})}
    unknown = sorted(set(ndc.ndc_id) - set(decided))
    if unknown:
        raise SystemExit(f"{len(unknown)} NDC colleges not in ndc_crosswalk.json: "
                         f"run scripts/build_ndc_crosswalk.py")
    by_college = {k: g for k, g in seats.groupby("ndc_id")}
    out = []
    for r in ndc.sort_values("list_sl_no").itertuples():
        if decided[r.ndc_id]["college_id"] != "new":
            continue
        display = re.sub(r"\s+", " ", r.college).strip()
        full_slug = re.sub(r"[^a-z0-9]+", "-", display.lower()).strip("-")
        slug = full_slug[:60].rstrip("-")
        if len(full_slug) > 60:
            slug += "-" + hashlib.sha1(full_slug.encode()).hexdigest()[:6]
        cid = f"ndc:{slug}"
        assert cid not in used_ids, cid
        used_ids.add(cid)

        prog = _ndc_programs(r, by_college.get(r.ndc_id), dental_career)
        govt = r.college_type == "Govt."
        src = f"National Dental Commission ({r.fetched_on})"
        web = r.website if isinstance(r.website, str) and r.website.strip() not in ("", "-") else None
        out.append({
            "college_id": cid,
            "aishe_code": None,
            "name": r.college_short if isinstance(r.college_short, str) else display,
            "display_name": display,
            "aka": ([r.college_short] if isinstance(r.college_short, str)
                    and r.college_short.lower() != display.lower() else []),
            "state": r.state,
            "state_is_inferred": False,
            "district": r.city if isinstance(r.city, str) else None,
            "kind": "Dental College",
            "management": r.admin_authority if isinstance(r.admin_authority, str) else None,
            "ownership": "Public" if govt else ("Private" if r.college_type == "Private" else None),
            "disciplines": [],
            "year_established": None if pd.isna(r.year_established) else int(r.year_established),
            "website": web,
            "university": None,
            "entrance_exams": ["NEET-UG"],
            "counselling": "MCC / state NEET counselling",
            "programs": {
                "count": len(prog),
                "degrees": sorted({p["degree"] for p in prog}),
                "list": prog,
                "source": src,
                "rank_note": None,
                "seats_note": "Seats permitted by the National Dental Commission (2026-27).",
            },
            "nirf": None,
            "ug_gender": None,
            "fees": None,
            "placement": None,
            "naac": {"grade": None, "cgpa": None, "cycle": None, "not_applicable_reason": None},
            "data_sources": {"identity": src, "programs": src, "ranking": None,
                             "placement": None, "accreditation": None},
        })
    return out


def _ndc_programs(r, g, dental_career):
    """An NDC college's programmes: the BDS with its seats (2026-27, else the
    list's 2025-26) and each MDS speciality with seats."""
    prog = []
    bds = None
    if g is not None:
        b = g[(g.course == "BDS") & g.permitted_seats.notna()]
        bds = int(b.permitted_seats.sum()) if len(b) else None
    if bds is None and not pd.isna(r.bds_permitted_seats_2025_26):
        bds = int(r.bds_permitted_seats_2025_26)
    if bds is not None:
        prog.append({"branch": "BDS", "years": 5, "degree": "BDS", "seats": bds,
                     "indicative_closing_rank": None, "indicative_opening_rank": None,
                     "career_id": dental_career})
    if g is not None:
        for x in g[(g.course != "BDS") & (g.permitted_seats > 0)].sort_values("speciality").itertuples():
            prog.append({"branch": x.speciality or x.course, "years": 3, "degree": x.course,
                         "seats": int(x.permitted_seats),
                         "indicative_closing_rank": None, "indicative_opening_rank": None,
                         "career_id": dental_career})
    return prog


def add_ndc_to_cards(rows, ndc, seats, dental_career):
    """The NDC colleges scripts/ndc_crosswalk.json says ARE an existing card:
    that card shows the NDC programmes. ndc_new_rows makes cards for the
    "new" ones only, so until Dec 2026 these 28 (NIRF Dental cards from
    add_nirf_only_cards: Maulana Azad, Manipal, JSS, ...) had none. Runs
    after every matching pass, when those cards exist. A card that already
    lists programmes (an ACPMEC card: Gujarat's own list, with its BDS
    intake) keeps them."""
    xw = json.load(open(Path(__file__).resolve().parent / "ndc_crosswalk.json"))
    decided = {**xw.get("auto", {}), **xw.get("decisions", {})}
    by_id = {x["college_id"]: x for x in rows}
    by_college = {k: g for k, g in seats.groupby("ndc_id")}
    done = kept = 0
    for r in ndc.itertuples():
        cid = decided[r.ndc_id]["college_id"]
        if cid == "new":
            continue
        card = by_id.get(cid)
        assert card is not None, f"ndc_crosswalk.json: no card {cid} ({r.college})"
        if card["programs"]["list"]:
            kept += 1
            continue
        prog = _ndc_programs(r, by_college.get(r.ndc_id), dental_career)
        if not prog:
            continue
        src = f"National Dental Commission ({r.fetched_on})"
        card["programs"] = {
            "count": len(prog), "degrees": sorted({p["degree"] for p in prog}), "list": prog,
            "source": src, "rank_note": None,
            "seats_note": "Seats permitted by the National Dental Commission (2026-27).",
        }
        card["entrance_exams"] = sorted(set(card["entrance_exams"]) | {"NEET-UG"})
        card["counselling"] = card.get("counselling") or "MCC / state NEET counselling"
        card["data_sources"]["programs"] = src
        # NDC's spelling stays searchable ("Maulana Azad Dental College")
        display = re.sub(r"\s+", " ", r.college).strip()
        if display.lower() != card["display_name"].lower():
            card["aka"] = sorted(set(card.get("aka") or []) | {display})
        done += 1
    print(f"  NDC programmes on {done} existing card(s); {kept} already list their own")


# ── MHT-CET: State CET Cell spine (Maharashtra) ─────────────────────────────

MH_DISTRICTS = {
    "Ahmednagar", "Akola", "Amravati", "Aurangabad", "Chhatrapati Sambhajinagar",
    "Beed", "Bhandara", "Buldhana", "Chandrapur", "Dhule", "Gadchiroli",
    "Gondia", "Hingoli", "Jalgaon", "Jalna", "Kolhapur", "Latur", "Mumbai",
    "Nagpur", "Nanded", "Nandurbar", "Nashik", "Osmanabad", "Dharashiv",
    "Palghar", "Parbhani", "Pune", "Raigad", "Ratnagiri", "Sangli", "Satara",
    "Sindhudurg", "Solapur", "Thane", "Wardha", "Washim", "Yavatmal",
}

STREAM_DEGREE = {
    "engineering": ("B.E. / B.Tech", 4, "Engineering"),
    "pharmacy": ("B.Pharm", 4, "Pharmacy"),
    "architecture": ("B.Arch", 5, "Architecture"),
    "bdesign": ("B.Des", 4, "Design"),
}


def mh_district_of(name: str):
    """The CET Cell prints '…, City' — accept it as the district only when the
    city IS a district name; 'Pimpri' or 'Lonere' stay null rather than lie."""
    tail = str(name).rsplit(",", 1)[-1].strip().rstrip(".")
    return tail if tail in MH_DISTRICTS else None


def mhtcet_ownership(college_type: str):
    t = str(college_type or "")
    if t in ("Govt", "State-Univ-Dept"):
        return "Public"
    if t == "Govt-Aided":
        return "Government-aided"
    if t.startswith("Private") or t == "Deemed":
        return "Private"
    return None


# a bare "University of <place>" or "<place> University" ("University of
# Lucknow", "Rajasthan University") is a subset of many longer names. The
# second form only for places: "Alliance University" is a real match.
_PLACES = ("rajasthan|punjab|gujarat|kerala|assam|bihar|odisha|orissa|goa|manipur|mizoram|"
           "nagaland|sikkim|tripura|meghalaya|jharkhand|uttarakhand|haryana|karnataka|"
           "maharashtra|telangana|chhattisgarh|lucknow|mumbai|bombay|calcutta|kolkata|madras|"
           "chennai|mysore|gauhati|delhi|allahabad|patna|jammu|kashmir|pune|hyderabad|kerela")
# (_mnorm drops "of", so both spellings)
_NATIONAL = re.compile(r"^(indian institute (of )?(information )?technology|national institute (of )?technology)\b")
_UNIV_OF_CITY = re.compile(rf"^(the )?university( of)? [a-z]+$|^({_PLACES}) university$")

# one NIRF list per college when it is ranked in several the same year
_NIRF_CAT_ORDER = ["Engineering", "Pharmacy", "Architecture and Planning",
                   "Law", "Medical", "College", "Research Institutions",
                   "University", "Overall"]


def _latest_nirf(frames):
    """Rows of the college's headline NIRF list, newest first. Ties within a
    year go by _NIRF_CAT_ORDER, then rank, so the pick never depends on row
    order."""
    g = pd.concat(frames)
    g = g.assign(_cat=g.ranking_category.map(
        lambda c: _NIRF_CAT_ORDER.index(c) if c in _NIRF_CAT_ORDER else 99))
    g = g.sort_values(["ranking_year", "_cat", "nirf_rank"],
                      ascending=[False, True, True], kind="mergesort")
    top_cat = g.iloc[0]["ranking_category"]
    g = g[g["ranking_category"] == top_cat].drop_duplicates(subset=["ranking_year"])
    return top_cat, g.drop(columns="_cat")


def match_nirf_to_mhtcet(nirf_mh, colleges, places=None):
    """NIRF (Maharashtra, Engineering/Pharmacy/Architecture) institute -> CET
    college_code. Exact / short-name / token-subset tiers; unique hits only.
    Both lists are Maharashtra, so the usual state constraint is implicit.
    `places` (institute_id -> [city, state]) breaks ties between campuses
    for all-India lists: NIRF's "Gujarat National Law University" is the
    Gandhinagar campus, its "National Law University" in Cuttack is NLU
    Odisha."""
    def toks(x):
        return set(_mnorm(x).split())
    by_code = [(c.college_code, _mnorm(c.college_name), _mshort(c.college_name),
                toks(c.college_name)) for c in colleges.itertuples()]
    out = {}
    for r in nirf_mh[["institute_id", "institute_name"]].drop_duplicates().itertuples():
        n_full, n_short, n_toks = _mnorm(r.institute_name), _mshort(r.institute_name), toks(r.institute_name)
        hits = [c for c, full, short, _ in by_code if full == n_full or short == n_short]
        # "Maharashtra National Law University, Nagpur" short-matches all
        # three MNLU campuses; the one whose full name matches wins
        exact = [c for c, full, _, _ in by_code if full == n_full]
        if exact:
            hits = exact
        # "University of Lucknow" is {university, lucknow}, a subset of
        # "Dr. Ram Manohar Lohiya National Law University, Lucknow": a bare
        # "University of <city>" never matches by token subset
        # IIT / NIT / IIIT names are generic words + a city: "Indian Institute
        # of Technology (BHU) Varanasi" is a subset of "Indian Institute of
        # Handloom Technology, Varanasi". They match exactly via JoSAA.
        if not hits and not _UNIV_OF_CITY.match(n_full) and not _NATIONAL.match(n_full):
            hits = [c for c, _, _, t in by_code if n_toks and n_toks <= t]
        if (len(set(hits)) != 1 and places
                and not _UNIV_OF_CITY.match(n_full) and not _NATIONAL.match(n_full)):
            for place in places.get(r.institute_id, []):
                p_hits = [c for c, _, _, t in by_code
                          if n_toks and (n_toks | toks(place)) <= t]
                if len(set(p_hits)) == 1:
                    hits = p_hits
                    break
        if len(set(hits)) == 1:
            out[r.institute_id] = hits[0]
    # NIRF re-issues an institute's id when the format changes
    # (IR-2-C-OC-C-22470 in 2018, IR-C-C-22470 since) but keeps the trailing
    # number. A name match on one spelling ("St. Stephen`s", 2018) must pull
    # in every sibling id, or the college shows a 2018 rank as current.
    def tail(iid):
        m = re.search(r"(\d+)$", str(iid))
        return m.group(1) if m else None
    code_by_tail = {tail(i): c for i, c in out.items() if tail(i)}
    for iid in nirf_mh["institute_id"].unique():
        t = tail(iid)
        if t in code_by_tail and iid not in out:
            out[iid] = code_by_tail[t]
    return out


def build_mhtcet(client):
    print("Querying BigQuery (MHT-CET)…")
    T = "`avantifellows.external_data_sources.mhtcet_fact_cutoffs`"
    colleges = client.query(f"""
    SELECT college_code,
           ANY_VALUE(college_name) AS college_name,
           ANY_VALUE(college_type) AS college_type,
           ANY_VALUE(status) AS status,
           ANY_VALUE(home_university) AS home_university,
           ANY_VALUE(source_url) AS source_url,
           MAX(year) AS year
    FROM {T}
    WHERE year = (SELECT MAX(year) FROM {T})
    GROUP BY college_code
    """).to_dataframe()

    # one indicative rank per branch: open category, all-gender seats, the
    # LOOSEST closing across quotas (state level / home / other) — the easier
    # door, comparable across colleges and never overstating difficulty.
    # Opening rides on the same row so the pair is one real quota. The All
    # India pools ('All India', 'Minority → All India', 'Maharashtra State →
    # All India') are left out: their ranks are All India merit numbers, a
    # different list, and a converted GOPENO seat would otherwise read as the
    # loosest state rank. sub_pool = '' keeps PWD / defence seats (GEN with a
    # horizontal flag) out of an "open-category" figure; the tie-break makes
    # the pick reproducible. A women's college (Cummins Pune and Nagpur) has
    # no all-gender seats at all: its open number is the same pick on the
    # girls' (LOPEN) seats, labelled as such on the card (as AP / TG do).
    programs = client.query(f"""
    SELECT college_code, stream, branch_name,
           ARRAY_AGG(
             IF(category = 'GEN' AND gender = 'All' AND sub_pool = ''
                AND NOT ENDS_WITH(quota, 'All India'),
                STRUCT(opening_rank, closing_rank, quota), NULL)
             IGNORE NULLS ORDER BY closing_rank DESC, quota, opening_rank LIMIT 1
           )[SAFE_OFFSET(0)] AS best,
           ARRAY_AGG(
             IF(category = 'GEN' AND gender = 'Girls' AND sub_pool = ''
                AND NOT ENDS_WITH(quota, 'All India'),
                STRUCT(opening_rank, closing_rank, quota), NULL)
             IGNORE NULLS ORDER BY closing_rank DESC, quota, opening_rank LIMIT 1
           )[SAFE_OFFSET(0)] AS girls_best,
           LOGICAL_OR(gender = 'All' AND category = 'GEN' AND sub_pool = '') AS any_all_gender
    FROM {T}
    WHERE year = (SELECT MAX(year) FROM {T})
    GROUP BY college_code, stream, branch_name
    """).to_dataframe()

    nirf_mh = client.query("""
    SELECT institute_id, institute_name, ranking_category, ranking_year,
           nirf_rank, overall_score
    FROM `avantifellows.external_data_sources.nirf_fact_rankings`
    WHERE state = 'Maharashtra' AND nirf_rank IS NOT NULL
      AND ranking_category IN ('Engineering', 'Pharmacy', 'Architecture and Planning')
    """).to_dataframe()

    place = client.query(f"""
    SELECT p.institute_id, p.edition_year AS ranking_year,
           p.graduating_academic_year AS academic_year, p.median_salary,
           {ENG_UG5_COLS},
           {ENG_UG_INTAKE_COL}, p.discipline
    FROM `avantifellows.external_data_sources.nirf_fact_dcs_placements` p
    {ENG_UG_INTAKE_JOIN}
    {ENG_UG5_JOIN}
    WHERE p.discipline IN ('Engineering', 'Pharmacy') AND p.program_level = 'UG-4Y'
      AND NOT p.superseded
      AND p.median_salary IS NOT NULL AND p.median_salary > 0
      AND p.graduated_on_time IS NOT NULL AND p.graduated_on_time > 0
    """).to_dataframe()

    # One card per institute. The architecture CAP numbers institutes with 4
    # digits, the other CAPs with 5; where the zero-padded code is the same
    # institute (same printed name), its B.Arch programme joins that card
    # instead of making a second one: 1116 (Shri Shivaji, Akola) and 2113
    # (G. S. Mandal's MIT, Aurangabad).
    def _key(name):
        return re.sub(r"[^a-z0-9]", "", str(name).lower())
    names = dict(zip(colleges.college_code, colleges.college_name))
    fold = {c: "0" + c for c in names
            if len(c) == 4 and "0" + c in names
            and (_key(names[c]).startswith(_key(names["0" + c]))
                 or _key(names["0" + c]).startswith(_key(names[c])))}
    if fold:
        print(f"  MHT-CET architecture codes folded into their institute's card: {fold}")
        colleges = colleges[~colleges.college_code.isin(fold)].reset_index(drop=True)
        programs["college_code"] = programs["college_code"].replace(fold)
    return colleges, programs, nirf_mh, place


# ── the other state counsellings + CLAT: one spec-driven spine ──────────────
# Each spec names the cutoff fact table's columns and the row filter that
# means "open category, all-gender, no sub-quota" — the one number that is
# comparable across colleges. The rank is the LOOSEST closing across quotas /
# rounds / phases (the easier door; never overstates difficulty), same rule
# as JoSAA and MHT-CET above.
D = "avantifellows.external_data_sources"
LATEST_NIRF = 2025  # newest NIRF edition loaded (matches the audit and pages/colleges.js)
# First-year intake for an engineering placement row = UG 4-year + UG 5-year
# (dual degree) sanctioned intake for the SAME entry year. The placement row
# only carries its own level's intake, so IIT Bombay's 2020-21 entry read
# 1,030 instead of 1,241 (211 dual-degree seats). Rows from other
# disciplines keep their own figure; a missing year falls back to it.
ENG_UG_INTAKE_JOIN = """
    LEFT JOIN (
      SELECT institute_id, academic_year, SUM(sanctioned_intake) AS ug_intake
      FROM `avantifellows.external_data_sources.nirf_fact_dcs_intake`
      WHERE discipline = 'Engineering' AND NOT superseded
        AND program_level IN ('UG-4Y', 'UG-5Y')
      GROUP BY 1, 2) i
    ON i.institute_id = p.institute_id AND i.academic_year = p.intake_academic_year"""
# Placement counts likewise add the UG 5-year graduates of the SAME
# graduating year, so the % placed and the intake describe one group. Only
# when all three 5-year counts exist. Median salary cannot be combined (two
# medians don't make one) and stays the 4-year figure; includes_dual_degree
# lets the card say so.
ENG_UG5_JOIN = """
    LEFT JOIN (
      SELECT institute_id, graduating_academic_year,
             SUM(graduated_on_time) AS g5, SUM(students_placed) AS p5,
             SUM(higher_studies_selected) AS h5
      FROM `avantifellows.external_data_sources.nirf_fact_dcs_placements`
      WHERE discipline = 'Engineering' AND program_level = 'UG-5Y' AND NOT superseded
        AND graduated_on_time > 0 AND students_placed IS NOT NULL
        AND higher_studies_selected IS NOT NULL
      GROUP BY 1, 2) f
    ON f.institute_id = p.institute_id
   AND f.graduating_academic_year = p.graduating_academic_year"""
_DUAL = ("(p.discipline = 'Engineering' AND p.program_level = 'UG-4Y' AND f.g5 IS NOT NULL "
         "AND p.students_placed IS NOT NULL AND p.higher_studies_selected IS NOT NULL)")
ENG_UG5_COLS = (f"IF({_DUAL}, p.graduated_on_time + f.g5, p.graduated_on_time) AS graduated_on_time, "
                f"IF({_DUAL}, p.students_placed + f.p5, p.students_placed) AS students_placed, "
                f"IF({_DUAL}, p.higher_studies_selected + f.h5, p.higher_studies_selected) AS higher_studies_selected, "
                f"COALESCE({_DUAL}, FALSE) AS includes_dual_degree")
ENG_UG_INTAKE_COL = ("IF(p.discipline = 'Engineering' AND p.program_level = 'UG-4Y', "
                     "COALESCE(i.ug_intake, p.first_year_intake), p.first_year_intake) AS first_year_intake")
STATE_SPECS = {
    "KCET": dict(table="kcet_fact_cutoffs", year="year", name="college_name",
                 code="college_code", branch="course_name", ctype="college_type",
                 district=None, university=None, stream="stream",
                 open_where="category_code = 'GM' AND domicile_pool = 'GEN'",
                 key_by_name=True,  # KEA gives one college two codes (aided / private seats)
                 label="KCET", counselling="KEA (KCET)", map_exam="KCET",
                 state="Karnataka", source="KEA {y} Round 3"),
    "TNEA": dict(table="tnea_fact_cutoffs", year="exam_year", name="college",
                 code="code", branch="branch", ctype="college_type",
                 district="district", university=None, stream=None,
                 open_where="category = 'GEN'",
                 label="TNEA", counselling="TNEA (Anna University)", map_exam="TNEA",
                 state="Tamil Nadu", source="TNEA {y}"),
    "WBJEE": dict(table="wbjee_fact_cutoffs", year="exam_year", name="institute",
                  code=None, branch="program", ctype="college_type",
                  district=None, university=None, stream=None,
                  open_where="category = 'GEN' AND sub_pool = '' AND (seat_type IS NULL OR seat_type != 'JEE(Main) Seats')",
                  label="WBJEE", counselling="WBJEE Board", map_exam="WBJEE",
                  state="West Bengal", source="WBJEE {y}",
                  # pharmacy's last list is a year behind engineering's
                  year_by_stream="IF(stream LIKE '%Pharm%', 'pharm', 'other')"),
    "KEAM": dict(table="keam_fact_cutoffs", year="exam_year", name="college_name",
                 code="college_code", branch="course", ctype="college_type",
                 district=None, university=None, stream=None,
                 open_where="category = 'GEN' AND sub_pool = '' AND phase != 'Trial'",
                 label="KEAM", counselling="CEE Kerala (KEAM)", map_exam="KEAM",
                 state="Kerala", source="KEAM {y}"),
    "AP EAPCET": dict(table="apeapcet_fact_cutoffs", year="exam_year", name="college_name",
                      code="college_code", branch="branch_code", ctype="college_type",
                      district=None, university=None, stream=None,
                      open_where="category = 'GEN' AND sub_pool = ''", gender_col="gender",
                      label="AP EAPCET", counselling="AP-EAPCET counselling (APSCHE)",
                      map_exam="AP-EAPCET", state="Andhra Pradesh", source="AP-EAPCET {y}"),
    "TG-EAPCET": dict(table="tgeapcet_fact_cutoffs", year="year", name="college_name",
                      code="college_code", branch="branch_name", ctype="college_type",
                      district=None, university="affiliated_to", stream="stream",
                      open_where="category = 'GEN'", gender_col="gender",
                      label="TG-EAPCET", counselling="TG-EAPCET counselling (TGCHE)",
                      map_exam="TG-EAPCET", state="Telangana", source="TG-EAPCET {y}"),
    "OJEE": dict(table="ojee_fact_cutoffs", year="exam_year", name="institute",
                 code=None, branch="programme", ctype=None,
                 district=None, university=None, stream=None,
                 open_where="category = 'GEN' AND seat_type = 'Gender Neutral' AND NOT tfw",
                 label="OJEE", counselling="OJEE counselling", map_exam="OJEE",
                 state="Odisha", source="OJEE {y}"),
    "CLAT": dict(ownership="Public",  # NLUs are state-established universities
                 ownership_by_name={"India International University of Legal Education and Research Goa": "Private"},
                 table="clat_fact_cutoffs", year="year", name="college",
                 code=None, branch="program", ctype=None,
                 district=None, university=None, stream=None,
                 rank_col="air_cutoff", seats_col="seats",
                 open_where="category_canonical = 'GEN' AND NOT is_women_row AND NOT is_pwd_row AND domicile_state IS NULL",
                 label="CLAT", counselling="CLAT Consortium counselling", map_exam="CLAT",
                 state=None, source="CLAT {y}"),
    # JEE Main ranks; CCA's B.Arch rides its Paper 2 rank (own scale, like
    # MHT-CET's architecture stream). Defence / Sports merit positions and
    # the TFW pool never make the open number, nor does the SPOT round: it
    # fills leftover seats at ranks several times deeper than Round 3
    # (CCET Mechanical 2.5 lakh -> 14.6 lakh).
    "JAC Chandigarh": dict(ownership="Public",
                           table="jacchd_fact_cutoffs", year="year", name="institute",
                           code=None, branch="programme", ctype=None,
                           district=None, university=None, stream=None,
                           open_where="category = 'GEN' AND NOT tfw AND rank_basis != 'category merit list' AND round != 'SPOT Round'",
                           label="JEE Main", counselling="JAC Chandigarh", map_exam="JAC-Chandigarh",
                           state="Chandigarh", state_by_name={"Hoshiarpur": "Punjab"},
                           source="JAC Chandigarh {y}",
                           rank_note="Indicative open-category JEE Main closing rank (B.Arch: Paper 2 rank)."),
    # UPTAC (AKTU): JEE Main ranks, open category without a U.P.
    # sub-category, regular co-ed seats; loosest over all rounds incl. the
    # special round (open to non-U.P. candidates)
    "UPTAC": dict(table="uptac_fact_cutoffs", year="year", name="institute",
                  code=None, branch="branch", ctype=None,
                  district=None, university=None, stream=None,
                  open_where=("rank_basis = 'JEE Main rank' AND allotted AND programme LIKE 'B.Tech (All%' "
                              "AND parent_category = 'GEN' AND sub_category IS NULL AND NOT tfw "
                              "AND seat_pool IS NULL AND seat_gender = 'Co-Education'"),
                  # a card only for institutes UPTAC fills B.Tech seats for
                  # (MBA / MCA / lateral-only institutes have no B.Tech row)
                  all_where="programme LIKE 'B.Tech (All%' AND rank_basis = 'JEE Main rank' AND allotted",
                  nirf_cats=["Engineering"],
                  label="JEE Main", counselling="UPTAC (AKTU)", map_exam="UPTAC",
                  state="Uttar Pradesh", source="UPTAC {y}"),
    # HBTU Kanpur: its own counselling on the JEE Main CRL rank (NIC-hosted)
    "HBTU": dict(ownership="Public",
                 table="nicorcr_fact_cutoffs", year="year", name="institute",
                 code=None, branch="programme", ctype=None,
                 district=None, university=None, stream=None,
                 open_where=("board = 'HBTU' AND parent_category = 'GEN' "
                             "AND sub_category IS NULL AND NOT tfw"),
                 all_where="board = 'HBTU'", nirf_cats=["Engineering"],
                 label="JEE Main", counselling="HBTU counselling", map_exam="HBTU",
                 state="Uttar Pradesh", source="HBTU counselling {y}"),
    "GUJCET": dict(table="gujcet_fact_cutoffs", year="year", name="college_name",
                   code=None, branch="branch_name", ctype="college_type",
                   district=None, university=None, stream="stream",
                   open_where="category = 'GEN' AND sub_pool = '' AND gender = 'All'",
                   label="GUJCET", counselling="ACPC (GUJCET)", map_exam="GUJCET",
                   state="Gujarat", source="ACPC {y}",
                   # engineering is ACPC 2025, pharmacy 2024 (the latest
                   # closure with percentiles): a table-wide MAX(year) dropped
                   # every pharmacy college
                   year_by_stream=True,
                   # each card shows its own list's rank: Nirma's Institute of
                   # Technology must not show the Pharmacy rank its university
                   # id also carries
                   nirf_cats=["Engineering", "Pharmacy"],
                   branch_labels={"Bpharm": "B.Pharm", "Dpharm": "D.Pharm"},
                   # NIRF band names ACPC spells differently (DA-IICT renamed
                   # itself Dhirubhai Ambani University in 2024)
                   band_pins={
                       "Dhirubhai Ambani University, Gandhinagar":
                           "Dhirubhai Ambani Institute of Information and Communication Technology",
                       "Faculty Of Technology & Engineering(MSU)(SFI), Vadodara":
                           "Maharaja Sayajirao University of Baroda",
                       "Marwadi Education Foundation's Group of Institutions - Faculty of Engineering & Technology, Rajkot":
                           "Marwadi University",
                       "Institute of Infrastructure, Tech., Research & Management (IITRAM), Maninagar, Ahmedabad":
                           "Institute of Infrastructure Technology Research and Management (IITRAM)",
                   }),
    # MP DTE: B.Tech on the JEE Main CRL rank, first round, its upgrade and
    # the second round (the leftover round on Class 12 marks and the branch
    # sliding list are not JEE ranks). The open number is the UR/X/OP seat:
    # MP students' seats at government, aided and university institutes;
    # the general pool at private colleges, whose UR seats any state's
    # student can take. Each rank names its pool (rank_label).
    "MP DTE": dict(table="mpdte_fact_cutoffs", year="year", name="institute",
                   code=None, branch="COALESCE(branch, branch_code)", ctype="institute_type",
                   district=None, university=None, stream=None,
                   open_where=("round_code IN ('RF', 'FU', 'SR') AND rank_basis = 'JEE Main CRL rank' "
                               "AND category_raw = 'UR/X/OP' AND NOT tfw "
                               "AND quota IN ('MP domicile', 'General pool (private)')"),
                   all_where="round_code IN ('RF', 'FU', 'SR') AND rank_basis = 'JEE Main CRL rank'",
                   label_sql=("CASE quota WHEN 'MP domicile' THEN \"MP students' seats\" "
                              "ELSE 'General pool (any state)' END"),
                   ownership_by_type={"Government": "Public", "Government aided": "Government-aided",
                                      "Private": "Private",
                                      # university departments' self-financing B.Tech (state universities)
                                      "University / self-financing": "Public"},
                   nirf_cats=["Engineering"], key_keeps_brackets=True,
                   label="JEE Main", counselling="MP DTE", map_exam="MP-DTE",
                   state="Madhya Pradesh", source="MP DTE {y}",
                   rank_note=("Indicative open-category JEE Main CRL closing rank: MP students' "
                              "seats at government colleges, the general pool at private ones.")),
    # GGSIPU (IP University) B.Tech on the JEE Main CRL rank, Delhi-region
    # general seats (category code OPNOHS), loosest over the rounds. Shifts
    # are separate seats. Its four university schools get their own cards
    # (the university card links to them, as Anna University's does); the
    # affiliated colleges sit in Delhi, Greater Noida, Sonipat, Faridabad.
    "GGSIPU": dict(table="ipucet_fact_cutoffs", year="year",
                   name="CONCAT(institute, ', ', institute_city)",
                   code=None,
                   branch="CONCAT(programme, IF(shift IS NULL, '', CONCAT(' (', shift, ')')))",
                   ctype="institute_type", district=None, university=None, stream=None,
                   state_col="institute_state",
                   open_where="rank_basis = 'JEE Main CRL rank' AND category_code = 'OPNOHS'",
                   all_where="rank_basis = 'JEE Main CRL rank'",
                   label_sql="'Delhi seats'",
                   # IPU's affiliated B.Tech colleges are all self-financing
                   ownership_by_type={"GGSIPU university school": "Public", "Affiliated college": "Private"},
                   nirf_cats=["Engineering"],
                   label="JEE Main", counselling="GGSIPU counselling", map_exam="GGSIPU",
                   state="Delhi", source="GGSIPU {y}",
                   rank_note="Indicative JEE Main CRL closing rank, Delhi-region general seats."),
    # Bihar (BCECEB): UGEAC fills the government engineering colleges'
    # B.Tech seats on the UGEAC state merit rank (JEE Main results re-ranked
    # among UGEAC's applicants: NOT a JEE rank); BCECE fills nursing,
    # pharmacy, paramedical and agriculture seats on its own group lists.
    # The open number: UR seats, common merit list, general (not women's)
    # seats, no fee-waiver seat, the regular rounds (no mop-up), each
    # counselling's latest year. Every rank names its merit list
    # (rank_label, rank_scale), and a course two lists fill (UGEAC and
    # BCECE PCM's leftover seats; BCECE's joint and agriculture lists) shows
    # the first list in label_priority. Admission is for Bihar residents
    # only (UGEAC prospectus 5.5).
    "BCECEB": dict(ownership="Public",
                   table="bceceb_fact_cutoffs", year="year", name="institute",
                   code=None, branch="course", ctype=None,
                   district="district", university=None, stream=None,
                   aishe_col="aishe_code",
                   year_by_stream="counselling",
                   open_where=("category_raw = 'UR' AND rank_list = 'common' AND NOT tfw "
                               "AND (seat_type = 'General' OR seat_type IS NULL) "
                               "AND round != 'Mop-up round'"),
                   label_sql=("CASE rank_basis "
                              "WHEN 'UGEAC state merit rank' THEN 'UGEAC rank (Bihar)' "
                              "WHEN 'BCECE PCM group rank' THEN 'BCECE PCM rank' "
                              "WHEN 'BCECE PCB group rank' THEN 'BCECE PCB rank' "
                              "WHEN 'BCECE joint PCM/PCB merit rank' THEN 'BCECE joint PCM/PCB rank' "
                              "WHEN 'BCECE Agriculture group rank' THEN 'BCECE Agriculture rank' END"),
                   label_is_scale=True,
                   label_priority=["UGEAC rank (Bihar)", "BCECE PCM rank", "BCECE joint PCM/PCB rank",
                                   "BCECE PCB rank", "BCECE Agriculture rank"],
                   # the exam each list ranks: UGEAC re-ranks JEE Main
                   label_exam={"UGEAC rank (Bihar)": "JEE Main"},
                   label_counselling={"UGEAC rank (Bihar)": "BCECEB (UGEAC)"},
                   course_map="BCECEB_COURSES",
                   nirf_cats=["Engineering", "Pharmacy"],
                   label="BCECE", counselling="BCECEB (BCECE)", map_exam="BCECEB",
                   state="Bihar", source="BCECEB {y}",
                   rank_note=("Indicative open-category closing rank on each course's own merit "
                              "list: UGEAC rank (Bihar) for B.Tech, never a JEE rank; BCECE group "
                              "ranks for the other courses.")),
}

# Bihar's course names as BCECEB prints them -> (branch, discipline, degree,
# years). Years only where the course's own regulator fixes them; the
# paramedical degrees' length varies, so it is left blank.
_BT = ("Engineering", "B.Tech", 4)
BCECEB_COURSES = {
    "3-D ANIMATION & GRAPHICS": ("3D Animation and Graphics", *_BT),
    "AERONAUTICAL ENGG": ("Aeronautical Engineering", *_BT),
    "AGRICULTURE ENGINEERING": ("Agricultural Engineering", "Agriculture", "B.Tech", 4),
    "ARTIFICIAL INTELLIGENCE & MACHINE LEARNING": ("Artificial Intelligence and Machine Learning", *_BT),
    "BIOINFORMATICS (BI)": ("Bioinformatics", *_BT),
    "BIOMEDICAL ROBOTIC ENGG": ("Biomedical and Robotic Engineering", *_BT),
    "CHEMICAL ENGG": ("Chemical Engineering", *_BT),
    "CHEMICAL ENGINEERING (PLASTIC AND POLYMER)": ("Chemical Engineering (Plastic and Polymer)", *_BT),
    "CHEMICAL TECHNOLOGY (LEATHER TECH)": ("Chemical Technology (Leather Technology)", *_BT),
    "CIVIL ENGG WITH COMPUTER APPLICATION": ("Civil Engineering with Computer Application", *_BT),
    "CIVIL ENGINEERING": ("Civil Engineering", *_BT),
    "COMPUTER SC. & ENGINEERING": ("Computer Science and Engineering", *_BT),
    "COMPUTER SCIENCE & ENGG (ARTIFICAL INTELLIGENCE & MACHINE LEARNING)":
        ("Computer Science and Engineering (AI and Machine Learning)", *_BT),
    "COMPUTER SCIENCE & ENGG (ARTIFICAL INTELLIGENCE)":
        ("Computer Science and Engineering (Artificial Intelligence)", *_BT),
    "COMPUTER SCIENCE & ENGG (CYBER SECURITY)": ("Computer Science and Engineering (Cyber Security)", *_BT),
    "COMPUTER SCIENCE & ENGG (DATA SCIENCE)": ("Computer Science and Engineering (Data Science)", *_BT),
    "COMPUTER SCIENCE & ENGG (INTERNET OF THINGS & CYBER SECURITY INCLUDING BLOCK CHAIN ARTIFICAL INTELLIGENCE TECHNOLOGY)":
        ("Computer Science and Engineering (IoT, Cyber Security incl. Blockchain, AI)", *_BT),
    "COMPUTER SCIENCE & ENGG (INTERNET OF THINGS)": ("Computer Science and Engineering (Internet of Things)", *_BT),
    "COMPUTER SCIENCE & ENGG (NETWORKS)": ("Computer Science and Engineering (Networks)", *_BT),
    "COMPUTER SCIENCE AND TECHNOLOGY": ("Computer Science and Technology", *_BT),
    "DAIRY TECH (OPEN)": ("Dairy Technology", *_BT),
    "DAIRY TECH SELF FINANCE": ("Dairy Technology (self-financed seats)", *_BT),
    "ELECTRICAL & ELECTRONICS ENGINEERING": ("Electrical and Electronics Engineering", *_BT),
    "ELECTRICAL ENGINEERING": ("Electrical Engineering", *_BT),
    "ELECTRO & COMMUNICATION ENGINEERING": ("Electronics and Communication Engineering", *_BT),
    "ELECTRO AND COMMUNICATION ENGINEERING (ACT)":
        ("Electronics and Communication Engineering (Advanced Communication Technology)", *_BT),
    "ELECTRONICS AND INSTRUMENTATION ENGG": ("Electronics and Instrumentation Engineering", *_BT),
    "ELECTRONICS ENGG. (VLSI DESIGN & TECHNOLOGY)": ("Electronics Engineering (VLSI Design and Technology)", *_BT),
    "FIRE TECHNOLOGY & SAFETY": ("Fire Technology and Safety", *_BT),
    "FOOD PROCESSING & PRESERVATION": ("Food Processing and Preservation", *_BT),
    "FOOD TECHNOLOGY": ("Food Technology", *_BT),
    "FOOD TECHNOLOGY AND MANAGEMENT": ("Food Technology and Management", *_BT),
    "I.T.": ("Information Technology", *_BT),
    "MECHANICAL AND SMART MANUFACTURING": ("Mechanical and Smart Manufacturing", *_BT),
    "MECHANICAL ENGINEERING": ("Mechanical Engineering", *_BT),
    "MECHATRONICS ENGG": ("Mechatronics Engineering", *_BT),
    "MINING ENGG": ("Mining Engineering", *_BT),
    "Mathematics and Computing": ("Mathematics and Computing", *_BT),
    "PETROCHEMICAL ENGINEERING": ("Petrochemical Engineering", *_BT),
    "ROBOTICS AND AUTOMATION": ("Robotics and Automation", *_BT),
    # BCECE joint / PCB / agriculture lists
    "Agri Sc.": ("B.Sc. (Hons.) Agriculture", "Agriculture", "B.Sc. (Hons.)", 4),
    "B.SC (Horticulture)": ("B.Sc. (Hons.) Horticulture", "Agriculture", "B.Sc. (Hons.)", 4),
    "Forestry & Environmental Sciences": ("Forestry and Environmental Sciences", "Agriculture", "B.Sc. (Hons.)", 4),
    "Bio-Tech": ("Biotechnology", "Agriculture", "B.Tech", 4),
    "Agri Engg.": ("Agricultural Engineering", "Agriculture", "B.Tech", 4),
    "B.SC IN POULTRY PRODUCTION": ("Poultry Production", "Agriculture", "B.Sc.", None),
    "B.Sc. Nursing": ("B.Sc. Nursing", "Nursing", "B.Sc. Nursing", 4),
    "B.Pharma": ("Pharmacy", "Pharmacy", "B.Pharm", 4),
    "B.Ph.T.": ("Physiotherapy", "Paramedical", "BPT", None),
    "B.Th.O.": ("Occupational Therapy", "Paramedical", "BOT", None),
    "B. O.T. TECH.": ("Operation Theatre Technology", "Paramedical", "Bachelor", None),
    "B. OPTOMETRY": ("Optometry", "Paramedical", "B.Optom", None),
    "B.M. LAB TECH": ("Medical Laboratory Technology", "Paramedical", "Bachelor", None),
    "B.R.I.TECH.": ("Radiology and Imaging Technology", "Paramedical", "Bachelor", None),
}

# CLAT's table has no state column; NLU names carry the city
NLU_CITY_STATE = {
    "Patna": "Bihar", "Visakhapatnam": "Andhra Pradesh", "Jabalpur": "Madhya Pradesh",
    "Prayagraj": "Uttar Pradesh", "Lucknow": "Uttar Pradesh", "Gandhinagar": "Gujarat",
    "Silvassa": "Dadra and Nagar Haveli", "Raipur": "Chhattisgarh", "Shimla": "Himachal Pradesh",
    "Goa": "Goa", "Chhatrapati Sambhajinagar": "Maharashtra", "Mumbai": "Maharashtra",
    "Nagpur": "Maharashtra", "Hyderabad": "Telangana", "Bengaluru": "Karnataka",
    "Sonepat": "Haryana", "Jodhpur": "Rajasthan", "Odisha": "Odisha", "Agartala": "Tripura",
    "Assam": "Assam", "Ranchi": "Jharkhand", "Punjab": "Punjab",
    "Tiruchirappalli": "Tamil Nadu", "Bhopal": "Madhya Pradesh", "Kochi": "Kerala",
    "Kolkata": "West Bengal",
}

AP_BRANCH_LEGEND = Path(__file__).resolve().parent.parent.parent / "external_data_sources" / "apeapcet" / "branch_codes.csv"


# Karnataka towns KEA's pharmacy and agriculture lists print, each spelling
# -> (the town as a card shows it, its district as AISHE spells it). A
# name's town is the LAST of these in its address; a name with none gets no
# town. Bengaluru's localities are Bengaluru.
_KA_TOWNS = {}
for _shown, _district, _spellings in [
    ("Bengaluru", "Bengaluru Urban", "bangalore bengaluru bengalore banglore bangaluru kengeri kumbalgodu"),
    ("Bidadi", "Ramanagara", "bidadi"),
    ("Ramanagara", "Ramanagara", "ramanagara ramanagar"),
    ("Channapatna", "Ramanagara", "channapatna"),
    ("Bagalkote", "Bagalkot", "bagalkot bagalkote"),
    ("Ballari", "Ballari", "bellary ballari"),
    ("Belagavi", "Belagavi", "belagavi belgaum belagum belghavi"),
    ("Nippani", "Belagavi", "nippani"),
    ("Bidar", "Bidar", "bidar"),
    ("Chamarajanagar", "Chamarajanagar", "chamarajanagar chamaraj nagar chamarajnagar"),
    ("Chikkaballapura", "Chikkaballapura", "chikkaballapura chikkaballapur chickballapur chickaballapura"),
    ("Chintamani", "Chikkaballapura", "chintamani"),
    ("Chitradurga", "Chitradurga", "chitradurga"),
    ("Hiriyur", "Chitradurga", "hiriyur"),
    ("Davanagere", "Davangere", "davangere davanagere"),
    ("Harapanahalli", "Vijayanagara", "harapanahalli"),
    ("Dharwad", "Dharwad", "dharwad"),
    ("Hubballi", "Dharwad", "hubli hubballi"),
    ("Gadag", "Gadag", "gadag gadaga"),
    ("Kalaburagi", "Kalaburagi", "kalaburagi kalburagi kalburgi kalburghi kulburgi gulbarga gulberga"),
    ("Hassan", "Hassan", "hassan"),
    ("Haveri", "Haveri", "haveri"),
    ("Kodagu", "Kodagu", "kodagu"),
    ("Kolar", "Kolar", "kolar"),
    ("Koppal", "Koppal", "koppal"),
    ("Yelburga", "Koppal", "yelburga"),
    ("Mandya", "Mandya", "mandya"),
    ("Mangaluru", "Dakshina Kannada", "mangalore mangaluru"),
    ("Moodbidri", "Dakshina Kannada", "moodabidri moodbidri"),
    ("Puttur", "Dakshina Kannada", "puttur"),
    ("Belthangady", "Dakshina Kannada", "belthangadi belthangady"),
    ("Mysuru", "Mysuru", "mysore mysuru"),
    ("Mudigere", "Chikkamagaluru", "mudigere"),
    ("Raichur", "Raichur", "raichur"),
    ("Lingasugur", "Raichur", "lingasuguru lingasugur"),
    ("Shivamogga", "Shivamogga", "shimoga shivamogga"),
    ("Tumakuru", "Tumakuru", "tumkur tumakuru"),
    ("Tiptur", "Tumakuru", "tiptur"),
    ("Uttara Kannada", "Uttara Kannada", "uttarakannada uttara kannada utttara kannada"),
    ("Vijayapura", "Vijayapura", "vijayapura vijayapur vijapur bijapur"),
    ("Almel", "Vijayapura", "almela almel"),
    ("Hosapete", "Vijayanagara", "hospete hosapete"),
    ("Kudligi", "Vijayanagara", "kudligi"),
    ("Yadgir", "Yadgir", "yadgiri yadgir"),
]:
    # two-word spellings ("chamaraj nagar") stay whole
    for _sp in re.findall(r"[a-z]+(?: (?:nagar|kannada))?", _spellings):
        _KA_TOWNS[_sp] = (_shown, _district)
_KA_TOWN_RE = re.compile(r"\b(" + "|".join(sorted(map(re.escape, _KA_TOWNS), key=len, reverse=True)) + r")\b")


# Karnataka's farm, veterinary and fisheries colleges are the state
# agricultural, horticultural and veterinary universities' own (UAS, UHS,
# KVAFSU), and the Government College of Pharmacy is the state's: KEA's
# lists carry no college type for them
_KA_STATE_FARM_COLLEGE = re.compile(
    r"^(college of (agricultur|horticultur|forestry|fisheries|community science|sericulture)"
    r"|veterinary college|dairy science college"
    r"|sericulture college|government college)", re.I)


def _ka_towns_in(text):
    """The Karnataka towns named in `text`, in order."""
    t = re.sub(r"[^a-z]+", " ", str(text).lower())
    return [_KA_TOWNS[m.group(1)] for m in _KA_TOWN_RE.finditer(t)]


# districts AISHE still files under the one they were split from
# (Ramanagara is now Bengaluru South; Vijayanagara was Ballari's)
_KA_DISTRICT_GROUPS = [{"bengaluru", "bengalururural", "bengaluruurban", "ramanagara",
                        "bengalurusouth"}, {"ballari", "vijayanagara"}]


def _ka_same_district(a, b):
    from difflib import SequenceMatcher
    ka, kb = _town_key(a), _town_key(b)
    if not ka or not kb:
        return False
    if ka == kb or ka.startswith(kb) or kb.startswith(ka) \
            or SequenceMatcher(None, ka, kb).ratio() >= 0.85:
        return True
    return any(ka in g and kb in g for g in _KA_DISTRICT_GROUPS)


def _kcet_town(name):
    """(town, district) of a KEA college name: the last known town in its
    address, else the first in the name itself; (None, None) if none."""
    parts = [p.strip() for p in str(name).split(",") if p.strip()]
    found = _ka_towns_in(" ".join(parts[1:])) if len(parts) > 1 else []
    if found:
        return found[-1]
    found = _ka_towns_in(parts[0] if parts else "")
    return found[0] if found else (None, None)


def _kcet_name(name, stream):
    """KEA pharmacy / agriculture name: the part before the address, then its
    town from a list of known towns (nothing when none is clean), then a
    campus named after the town ("College of Agriculture, Shivamogga, Navile
    Campus": Shivamogga has two)."""
    if stream == "engineering":
        return name
    parts = [p.strip() for p in str(name).split(",") if p.strip()]
    head = re.sub(r"\s+", " ", parts[0]).strip()
    # an address run into the name without a comma ("... Sy No:99 Bidapur
    # Colony High Court Road")
    head = re.split(r"\s(?:sy\.?\s*no|survey\s*no|p\.?\s*b\.?\s*no|#\s*\d)", head, flags=re.I)[0].strip()
    town, _ = _kcet_town(name)
    if town and len(parts) > 1 and _town_key(town) not in _town_key(head):
        head = f"{head}, {town}"
    if len(parts) > 2:
        last = parts[-1]
        if re.search(r"\bcampus\b", last, re.I) and not re.search(r"\d", last) \
                and _ka_towns_in(" ".join(parts[1:-1])):
            campus = re.sub(r"\s+", " ", last).title()
            head = f"{head}, {campus}"
    return head


# old and new spellings of Karnataka towns, so NIRF's "Belgaum" is a card's
# "Belagavi"
_TOWN_ALIASES = {"bangalore": "bengaluru", "mysore": "mysuru", "mangalore": "mangaluru",
                 "belgaum": "belagavi", "gulbarga": "kalaburagi", "tumkur": "tumakuru",
                 "hubli": "hubballi", "bijapur": "vijayapura", "shimoga": "shivamogga",
                 "bellary": "ballari", "gadag": "gadaga", "bagalkot": "bagalkote",
                 "chikmagalur": "chikkamagaluru", "hospet": "hosapete"}


def _town_key(t):
    t = str(t).lower()
    for old, new in _TOWN_ALIASES.items():
        t = re.sub(rf"\b{old}\b", new, t)
    return re.sub(r"[^a-z]", "", t)


def generic_ownership(ctype):
    t = str(ctype or "")
    if not t or t == "Unknown":
        return None
    if "Aided" in t:
        return "Government-aided"
    if t in ("Govt", "Government", "Univ-Govt", "State-Univ-Dept") or t.startswith("Govt"):
        return "Public"
    if "Private" in t or "Deemed" in t or "SelfFin" in t or "SelfSup" in t or t == "Private/SF":
        return "Private"
    return None


def discipline_of_program(name, stream=None):
    n = str(name).lower()
    st = str(stream or "").lower()
    if "law" in st or "ll.b" in n or "llb" in n:
        return "Law", "LL.B. (integrated)", 5
    # KCET's agriculture-university lists (stream "agriculture"): B.Sc. (Hons.)
    # farm sciences, veterinary, fisheries, and the B.Tech courses those
    # universities teach (agricultural engineering, food technology)
    if st == "agriculture":
        if "v.sc" in n:
            return "Agriculture", "B.V.Sc. & A.H.", 5.5
        if "fisheries" in n:
            return "Agriculture", "B.F.Sc.", 4
        if "b.tech" in n or "engineering" in n:
            return "Agriculture", "B.Tech", 4
        return "Agriculture", "B.Sc. (Hons.)", 4
    if re.match(r"pharm\.?\s*-?\s*d\b|pharma-d", n):
        return "Pharmacy", "Pharm.D", 6
    if re.match(r"d\.?\s*pharm", n):
        return "Pharmacy", "D.Pharm", 2
    if "pharm" in n or st == "pharmacy":
        return "Pharmacy", "B.Pharm", 4
    # Naval Architecture is a B.Tech (AU's, KEAM's ship building), not a B.Arch
    if ("arch" in n and "naval arch" not in n) or st == "architecture":
        return "Architecture", "B.Arch", 5
    if "plan" in n and "planning" in n:
        return "Planning", "B.Plan", 4
    if "integrated" in n and "mba" in n:
        return "Engineering", "Integrated B.E.-MBA", 5
    return "Engineering", "B.E. / B.Tech", 4


def build_state_spines(client):
    import csv
    ap_legend = {}
    if AP_BRANCH_LEGEND.exists():
        with open(AP_BRANCH_LEGEND) as fh:
            ap_legend = {r["branch_code"]: r["branch_name"].title() for r in csv.DictReader(fh)}
    out = {}
    for exam, sp in STATE_SPECS.items():
        T = f"`{D}.{sp['table']}`"
        rank = sp.get("rank_col", "closing_rank")
        code = sp["code"] or "NULL"
        ctype = sp["ctype"] or "NULL"
        dist = sp["district"] or "NULL"
        uni = sp["university"] or "NULL"
        stream = sp["stream"] or "NULL"
        seats = sp.get("seats_col") or "NULL"
        gcol = sp.get("gender_col")
        # AP/TG publish Boys and Girls pools; the open number is the Boys
        # (general) pool — the Girls pool is only used for women's colleges,
        # which have no Boys rows at all (see the fallback below)
        rank_expr = f"MAX(IF({gcol} = 'Boys', {rank}, NULL))" if gcol else f"MAX({rank})"
        girls_expr = f"MAX(IF({gcol} = 'Girls', {rank}, NULL))" if gcol else "NULL"
        # the latest year, or each stream's own latest when streams publish
        # on different cycles (Gujarat pharmacy trails engineering by a year)
        # (a string: the SQL that groups the stream labels, for a source
        # whose labels change between years — WBJEE's engineering label has
        # five spellings, pharmacy one)
        if sp.get("year_by_stream"):
            grp = sp["year_by_stream"] if isinstance(sp["year_by_stream"], str) else stream
            latest = (f"CONCAT({grp}, '|', CAST({sp['year']} AS STRING)) IN ("
                      f"SELECT CONCAT(g, '|', CAST(MAX(y) AS STRING)) FROM "
                      f"(SELECT {grp} AS g, {sp['year']} AS y FROM {T}) GROUP BY g)")
        else:
            latest = f"{sp['year']} = (SELECT MAX({sp['year']}) FROM {T})"
        # a rank's own label (its seat pool, or its merit list) is part of
        # the branch's key: one branch, one number per label
        label = sp.get("label_sql") or "''"
        q = f"""
        SELECT {sp['name']} AS college_name,
               CAST({code} AS STRING) AS college_code,
               CAST({ctype} AS STRING) AS college_type,
               CAST({dist} AS STRING) AS district,
               CAST({uni} AS STRING) AS university,
               CAST({stream} AS STRING) AS stream,
               {sp['branch']} AS branch,
               {label} AS rank_label,
               {rank_expr} AS closing_rank,
               {girls_expr} AS girls_rank,
               MAX({seats}) AS seats,
               MAX({sp['year']}) AS year
        FROM {T}
        WHERE {latest}
          AND ({sp['open_where']})
        GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
        """
        df = client.query(q).to_dataframe()
        # colleges that publish NO open-category row still belong on the tab
        # (a source that names each college's state or AISHE code: those too)
        extra = "".join(f", ANY_VALUE(CAST({sp[k]} AS STRING)) AS {k[:-4]}_v"
                        for k in ("state_col", "aishe_col") if sp.get(k))
        allq = f"""
        SELECT {sp['name']} AS college_name, CAST({code} AS STRING) AS college_code,
               ANY_VALUE(CAST({ctype} AS STRING)) AS college_type,
               ANY_VALUE(CAST({dist} AS STRING)) AS district,
               ANY_VALUE(CAST({uni} AS STRING)) AS university,
               ANY_VALUE(CAST({stream} AS STRING)) AS stream,
               MAX({sp['year']}) AS year{extra}
        FROM {T} WHERE {latest}
          AND ({sp.get('all_where', 'TRUE')})
        GROUP BY 1, 2
        """
        allc = client.query(allq).to_dataframe()
        if sp.get("label_sql"):
            # a college fills a branch from one pool: two labels on one
            # branch would be two numbers for one seat
            dup = df.groupby(["college_name", "branch"]).rank_label.nunique()
            if not sp.get("label_priority"):
                assert (dup <= 1).all(), dup[dup > 1]
        if exam == "AP EAPCET":
            df["branch"] = df["branch"].map(lambda b: ap_legend.get(str(b), str(b)))
        if gcol and len(df):
            # women's colleges: no Boys pool anywhere -> their open number is
            # the Girls pool
            has_boys = df.groupby("college_name")["closing_rank"].transform(lambda c: c.notna().any())
            df.loc[~has_boys, "closing_rank"] = df.loc[~has_boys, "girls_rank"]
            df["women_only"] = ~has_boys
        else:
            df["women_only"] = False
        out[exam] = (allc, df)
        print(f"  {exam}: {len(allc)} colleges, {len(df)} open-category branch rows")
    return out


_GOVT_NAME = re.compile(r"\b(government|govt\.?|rajkiya)\b", re.I)
# state universities and central bodies AISHE lists under another spelling
# ("University of Lucknow"), which the matcher won't take on its own
OWNERSHIP_NAME_PINS = {
    "Lucknow University": "Public",
    "D. D. U. Gorakhpur University": "Public",
    "M. J. P. Ruhelkhand University": "Public",
    "Dr. Bhim Rao Ambedkar University, Agra": "Public",
    "Dr. Rammanohar Lohia Avadh University": "Public",
    "Ch. Charan Singh University Campus": "Public",
    "Khwaja Moinuddin Chishti Language University": "Public",
    "Sardar Vallabhbhai Patel University of Agriculture & Technology": "Public",
    "Sambalpur University Institute of Information Technology": "Public",
    "VISVESVARAYA TECHNOLOGICAL UNIVERSITY": "Public",
    "Parala Maharaja Engineering College": "Public",
    "Central Institute of Petrochemicals Engineering": "Public",
    "Central Institute of Plastic Engineering": "Public",
    "CENTURION UNIVERSITY": "Private",
    "NIST University": "Private",
    "RAI TECHNOLOGICAL UNIVERSITY": "Private",
    "THE CHANAKYA UNIVERSITY": "Private",
    "KISHKINDA UNIVERSITY": "Private",
}


# AISHE prints codes and short forms that no admissions list uses:
# "AHMEDABAD INSTITUTE OF TECH, AHMEDABAD  002", "SAL INSTITUTE OF TECH. &
# ENGG. RESEARCH". Both sides are cleaned the same way before matching.
_TRAILING_CODE = re.compile(r"[\s,.-]+\d{2,4}\s*$")
_SHORT_FORMS = [
    (re.compile(r"\bengg\b\.?", re.I), "engineering"),
    (re.compile(r"\btech\b\.?(?!n)", re.I), "technology"),
    (re.compile(r"\binst\b\.?", re.I), "institute"),
    (re.compile(r"\bcoll\b\.?", re.I), "college"),
    (re.compile(r"\bmgmt\b\.?", re.I), "management"),
    (re.compile(r"\bres\b\.?", re.I), "research"),
    (re.compile(r"\bsci\b\.?", re.I), "science"),
    (re.compile(r"\binstt\b\.?", re.I), "institute"),
    (re.compile(r"\bpharm\b\.?", re.I), "pharmacy"),
]


def _clean_for_match(name):
    t = _TRAILING_CODE.sub("", str(name))
    for rx, full in _SHORT_FORMS:
        t = rx.sub(full, t)
    return t


_GENERIC_WORDS = {
    "faculty", "technology", "engineering", "institute", "college", "school",
    "department", "science", "sciences", "management", "pharmacy",
    "pharmaceutical", "research", "studies", "centre", "center", "university",
    "government", "and", "of", "the", "technical", "polytechnic", "education",
    "applied", "arts", "commerce", "medical", "dental", "nursing", "law",
    "hospital", "institution", "institutions", "group", "campus",
    "autonomous", "sci", "sciences",
}


def _core(t):
    return set(_mnorm(_clean_for_match(str(t)).split(",")[0]).split())


def _full(t):
    return {w for w in _mnorm(_clean_for_match(str(t))).split() if not w.isdigit()}


def _squash(t):
    """the core with every space and mark gone: 'Maha Vidhyalaya' ==
    'MAHAVIDHYALAYA'"""
    return re.sub(r"[^a-z0-9]", "", _mnorm(_clean_for_match(str(t)).split(",")[0]))


def _core_seq(t, drop=frozenset()):
    """the core's words in order: 'HYDERABAD INST OF TECHNOLOGY AND MGMT' is
    not 'INSTITUTE OF MANAGEMENT TECHNOLOGY, HYDERABAD'"""
    return [w for w in _mnorm(_clean_for_match(str(t)).split(",")[0]).split()
            if w not in drop]


def _names_agree(college, aishe, district=None, state_districts=frozenset()):
    """AISHE is full of short generic names ("Serampore College", "S S
    College") that sit inside longer ones word for word, so the matcher's
    token-subset tier is too loose for it. A match stands only if the names
    agree on their core (the part before the first comma, brackets dropped):
      - the same words, or the same letters once spaces go
        ("Maha Vidhyalaya" / "MAHAVIDHYALAYA"), or
      - AISHE's name is the college's core plus at most two words (a city:
        "L.D. COLLEGE OF ENGINEERING, AHMEDABAD"), or
      - the college's core is AISHE's plus words naming AISHE's own district
        ("APOLLO INSTITUTE ... AHMEDABAD")
    and the college's name doesn't put it in another district of the state:
    Bharati Vidyapeeth College of Engineering, Navi Mumbai is not the Pune
    one with the same core. (Localities and acronyms don't count: "Pitapally"
    and "(BEC)" are not a clash.)"""
    cc, ac, af, cf = _core(college), _core(aishe), _full(aishe), _full(college)
    dist = set(_mnorm(str(district or "")).split())
    if not cc or not _markers_agree(college, aishe):
        return False
    cseq = _core_seq(college)
    aseq_full = [w for w in _mnorm(_clean_for_match(str(aishe))).split()
                 if not w.isdigit()]
    agree = (
        # same words in the same order
        cseq == _core_seq(aishe)
        or (_squash(college) and _squash(college) == _squash(aishe))
        # AISHE = the college's core (in order) plus up to two words
        or (cc <= af and len(af - cc) <= 2
            and [w for w in aseq_full if w in cc] == cseq)
        # the college's core = AISHE's plus its district's name
        or (ac and ac <= cc and len(cc - ac) <= 2 and (cc - ac) <= dist
            and _core_seq(college, drop=dist) == _core_seq(aishe))
    )
    if not agree:
        return False
    # "Ganpat University, Institute of Computer Tech.": the institute is
    # named after the comma, so AISHE's record must name it too, not just
    # the university ("Ganpat University Institute of Technology" is a
    # sister institute)
    parts = _clean_for_match(str(college)).split(",", 1)
    if (len(parts) == 2 and re.search(r"\buniversity\b", parts[0], re.I)
            and re.search(r"\b(institute|school|faculty|college|department|centre|center)\b",
                          parts[1], re.I)):
        after = [w for w in _mnorm(parts[1]).split() if len(w) > 3][:3]
        if after and not all(w in af for w in after[:2]):
            return False
    # A core made only of generic words ("Government Engineering College",
    # "Faculty of Technology & Engineering") is shared by many colleges; for
    # those the PLACE is the name. The first word after the core
    # ("…, Bharuch", "…, Dharmsinh Desai University") must appear in AISHE's
    # name, or, when AISHE prints the bare generic name, be AISHE's district.
    # Keeps GEC Bharuch = GEC BHARUCH and GMC Bharatpur = a bare GMC in
    # Bharatpur; rejects GEC Arasikere -> GEC Hassan, CE Thiruvananthapuram
    # -> CE Attingal, DDU's faculty -> MSU's.
    # (a lone initial counts as generic: "B. Pharmacy College" is a degree,
    # not a name, and AISHE has one in Rampura and one in Navalgadh; two
    # initials are a name, "R. V. College of Engineering", "J. J. College")
    initials = [w for w in _core_seq(college) if len(w) == 1]
    if (cc - set(initials) if len(initials) == 1 else cc) <= _GENERIC_WORDS:
        seq = _mnorm(_clean_for_match(str(college))).split()
        first = next((w for w in seq if w not in cc and w not in _GENERIC_WORDS
                      and not w.isdigit()), None)
        # AISHE's own place words, relative to the college's core (a name
        # with no comma, "GOVERNMENT ENGINEERING COLLEGE CHALLAKERE", folds
        # the place into its core)
        a_extra = af - cc
        # spellings drift: Kozhikode / KOZHIKKODE, Payyanur / Payyannur
        near = lambda w, pool: w in pool or (
            len(w) >= 5 and any(len(p) >= 5 and p[:5] == w[:5] for p in pool))
        if first is None:
            if a_extra:
                return False
        elif a_extra:
            if not near(first, a_extra):
                return False
        elif not near(first, dist):
            return False
    other_district = (cf - cc) & set(state_districts)
    if other_district and not (other_district & dist) and not (other_district & af):
        return False
    return True


# AISHE records a name can't reach: abbreviations in the admissions list
AISHE_NAME_PINS = {
    ("Gujarat", "L.E.College,Morbi"): "Lukhdhirji Engineering College, Morbi-031",
    # AISHE lists BITS Pilani as the university (U-0391); the Goa and
    # Hyderabad campuses are set on their cards
    ("Rajasthan", "BITS Pilani, Pilani Campus"): "Birla Institute of Technology & Sciences, Pilani",
}
# Colleges that share a name with another college in the same state (two
# counselling codes, two campuses): the name matcher hands both the same
# AISHE code, so each card names its own. Districts from the counselling
# data; None = AISHE has no entry we can tell apart, leave it blank.
AISHE_ID_PINS = {
    # KEA's engineering list prints DSU with its address; its pharmacy card
    # (merged in) matched AISHE by name
    "kcet:dayananda sagar university devarakaggalahalli village haroha": "U-0856",
    # AISHE spells it Dhanwantari (Chikkabanavara, Bengaluru Urban) and
    # files Aland's under its trust's name; the town check rightly drops
    # the Belagavi namesake but can't match these by name
    "kcet:dhanvantri college pharmacy bengaluru": "C-72656",
    "kcet:dhanvantri college pharmacy kalaburagi": "C-66642",
    "ap-eapcet:AVEV": "C-17993",   # Avanthi, Bhogapuram (Vizianagaram); AVEN is Narsipatnam
    "ap-eapcet:KISR": "C-17973",   # Kakinada Inst. of Technological Sciences, Ramachandrapuram
    "ap-eapcet:KTSP": "C-18020",   # Kakinada Inst. of Technology & Science, Peddapuram
    "ap-eapcet:NRIA": "C-17942",   # NRI, Agiripalli (Krishna); NRIT is Perecherla (Guntur)
    "ap-eapcet:KIEK": None,        # KIET-II or KIET for Women: can't tell which
    "ap-eapcet:NRNG": None,        # Narayana Nellore or Gudur: can't tell which
    "gujcet:b pharmacy college navalgadh": "C-432",  # AISHE: Avantika Education Trust B.Pharmacy College
    "gujcet:sardar patel college pharmacy bakrol": "C-40",      # AISHE: "... PHARMACY COLLEGE, BAKROL 244"
    "gujcet:smt s m shah pharmacy college amsaran kheda": "C-273",  # AISHE spells it "PHAMACY"
    "mhtcet:02538": "C-73704",     # AISHE prints the DTE code: "2538-Latur College of Pharmacy"
    "mhtcet:02553": "C-57752",     # Latur College of Pharmacy, Hasegaon
    "mhtcet:02539": None,          # Rajesh Bhaiyya Tope College of Pharmacy: AISHE has only the B.Pharmacy one
    "uptac:rajkiya engineering college sonebhadra": "C-61983",
    # TNEA's long names miss the matcher; codes from each college's own NIRF
    # filing (website DCS PDF), else a duplicate NIRF-only card appears
    "tnea:2615": "C-36980",        # GCE Salem (Karuppur)
    "tnea:2603": "C-37003",        # GCE Bargur, Krishnagiri
    "tnea:5009": "C-51677",        # GCE Bodinayakkanur, Theni
    "tnea:2709": "C-36974",        # GCE Erode, formerly IRTT
    "tnea:3011": "C-59033",        # UCE Tiruchirappalli (BIT Campus)
    # the two NSHM campuses' names differ only in the city: Kolkata is the
    # code NIRF Pharmacy filed under (now listed as Bhawanipur Global
    # Campus, South 24 Parganas), Durgapur is Paschim Bardhaman's
    "wbjee:nshm knowledge campus kolkata group institutions kolkata": "C-6269",
    "wbjee:nshm knowledge campus durgapur group institutions": "C-6143",
    # counselling cards whose long or misspelt names miss the matcher, so
    # add_nirf_only_cards made a second, empty card that held the NIRF rank
    # and placement (Dec 2026). Each pair checked by hand: same institution,
    # same town (the AISHE record's website and district); the empty card's
    # id is in FORMER_CARDS
    "kcet:pes university 100 feet ring road banashankari 3rd stage hos": "U-0733",  # PES University; KEA's E009 is its main (Ring Road) campus, E141 Electronic City stays its own card
    "kcet:univesity visvesvaraya college engineering k r circle bangal": "U-1288",  # UVCE, K R Circle (KEA spells it "Univesity of")
    "kcet:a j institute engineering technology kottar chowki boloor vi": "C-56446",  # AJIET, Mangaluru
    "kcet:bldeas vp dr p g hallakatti college engineering technology b": "C-1310",   # BLDEA's Halakatti CET, Vijayapura (Bijapur)
    "kcet:university b d t college engineering davanagere p j extensio": "C-1366",   # UBDT, Davanagere (KEA's E061; E066 "(H.GOV)" is a second seat list, left apart like other same-source pairs)
    "mhtcet:03214": "C-33830",     # Xavier Institute of Engineering, Mahim, Mumbai
    "ap-eapcet:AUCE": "C-24004",   # AU College of Engineering, Visakhapatnam
    "ap-eapcet:RGIT": "C-26849",   # Rajeev Gandhi Memorial CET, Nandyal (Kurnool district; APSCHE prints "Rajiv")
    "tnea:1399": "C-16576",        # Chennai Institute of Technology, Kundrathur
    # JN Medical College, AMU has no AISHE record of its own (it is part of
    # AMU, U-0496); the crosswalk's C-42485 is a Barabanki PG college
    "C-42485": None,
    # Dec 2026 state loads (MP DTE, GGSIPU, BCECEB), each checked by hand
    # against the AISHE record's name, district and website. The name
    # matcher missed these (AISHE's own spelling or address) or picked a
    # sister institution's record; None = AISHE has no record of its own
    "mp-dte:dr a p j abdul kalam uit jhabua": "C-56187",  # Dr APJ Abdul Kalam UIT Jhabua (RGPV)
    "mp-dte:ips academy institute engineering science indore off campus ": "C-73878",  # IPS Academy IES Indore Off Campus I
    "mp-dte:ips academy institute engineering science indore": "C-36010",  # the IES, not IPS Academy's umbrella record C-31513
    "mp-dte:nowgong engineering college nowgong nec": "C-62609",  # Engineering College Nowgong, Chhatarpur (necnowgong.in)
    "mp-dte:rewa institute technology rewa": "C-31827",  # "Rewa Institut of Tecnology", Ratahara (ritrewa.in); not Rewa Engineering College
    "mp-dte:prashantee institute technology science ujjain": "C-35950",  # AISHE spells it Prashanti
    "mp-dte:radha raman institute technology science bhopal": "C-35920",
    "mp-dte:rajeev gandhi prodyogiki mahavidhyalaya bhopal": "C-35112",  # Rajeev Gandhi Prodhogiki College, Saliya (rgpm.in)
    "mp-dte:sagar institute science technology sistec bhopal": "C-36296",  # Gandhi Nagar (sistecgn.ac.in)
    "mp-dte:sagar institute science technology research sistec r bhopal": "C-35967",  # est. 2009 (sistecr.ac.in), not the 2025 record C-77022
    "mp-dte:sagar institute science technology engineering sistec e bhop": "C-35929",
    "mp-dte:shri dadaji institute technology science khandwa": "C-36266",  # AISHE spells it Sri Dadaji
    "mp-dte:shri ram group institution faculty engineering pharmacy mba ": "C-36058",
    "mp-dte:takshshila institute engineering technology jabalpur": "C-35945",  # AISHE spells it Takshila
    "mp-dte:technocrats institute technology excellence bhopal": "C-36035",  # not the pharmacy wing C-36074
    "mp-dte:technocrats institute technology bhopal": "C-36306",
    "mp-dte:vns group institutions bhopal": "C-36061",
    "mp-dte:vaishnavi institutes technology science raisen": "C-36089",  # AISHE: Misrod, Bhopal (vitsbhopal.com)
    "mp-dte:university institute technology rgpv bhopal": "C-35953",
    "mp-dte:university institute technology rgpv shivpuri": "C-63926",  # "Shivpuri Institute of Technology" (uitshivpuri.rgpv.ac.in)
    "mp-dte:jabalpur engineering college jabalpur jec": "C-36305",  # "Government Engineering College, Gokulpur, Jabalpur" (jecjabalpur.ac.in)
    "mp-dte:lakshmi narain college technology bhopal": "C-36022",  # LNCT Bhopal (1994), the record NIRF ranks; C-35288 is a second LNCT entry
    "mp-dte:lakshmi narain college technology science rit indore": None,  # the matcher gave it LNCT Bhopal's code; AISHE has no LNCTS Indore
    "mp-dte:technocrats institute technology computer science engineerin": None,  # no record of its own
    "mp-dte:millennium college technology bhopal": None,
    "ggsipu:greater noida institute technology greater noida": "C-63486",  # GNIT, GGSIPU-affiliated (gnitipu.in); not the MBA institute C-46256
    "ggsipu:delhi institute sciences technology nangli poona delhi": "C-32928",  # "DIRD (Sister Branch)", Nangli Poona
    "ggsipu:fairfield institute management technology kapashera new delh": "C-32897",
    "ggsipu:hmr institute technology management hamidpur delhi": "C-32846",
    # UPTAC's GNIOT is the AKTU engineering institute (gniot.net.in); the
    # matcher had given it the GGSIPU college's code
    "uptac:greater noida institute technology gautam buddh nagar": "C-46231",
    # BCECEB's codemap found no AISHE record for these four; the matcher
    # gave GMCH Purnea's nursing college NMCH Patna's, and Ara RPCAU Pusa's
    "bceceb:b sc nursing college gmch purnea": None,
    "bceceb:college agricultural engineering ara": None,
    "bceceb:college agricultural biotechnology sabour": None,
    "bceceb:college forestry environmental sciences munger": None,
}


def _university_part(name):
    """'Charotar University of Science & Technology (CHARUSAT) - Chandubhai
    S Patel Institute' -> 'Charotar University of Science & Technology';
    'Faculty Of Technology(Sfi), Dharmsinh Desai University, Nadiad' ->
    'Dharmsinh Desai University'. None when the name isn't a unit of one."""
    parts = [p.strip() for p in re.split(r"\s+-\s+|,|\(", str(name)) if p.strip()]
    uni = [p for p in parts if re.search(r"\buniversity\b", p, re.I)]
    if len(uni) != 1 or len(parts) < 2:
        return None
    return uni[0]


def _word_near(w, pool, cut=0.8):
    from difflib import SequenceMatcher
    return any(SequenceMatcher(None, w, p).ratio() >= cut for p in pool)


_GENDER_MARK = re.compile(r"\b(women'?s?|girls?|ladies|mahila)\b", re.I)
_LEVEL_MARK = re.compile(r"\b(polytechnic|poly|diploma|d\.?\s?pharm\w*)\b", re.I)


# a metro's colleges often print the city while AISHE files them under the
# suburban district carved out of it
_METRO_SPILL = {
    "chengalpattu": {"chennai", "kancheepuram"}, "kancheepuram": {"chennai", "chengalpattu"},
    "thiruvallur": {"chennai"}, "chennai": {"chengalpattu", "kancheepuram", "thiruvallur"},
    "thane": {"mumbai", "navi"}, "raigad": {"mumbai", "navi"}, "palghar": {"thane", "mumbai"},
    "ranga": {"hyderabad"}, "medchal": {"hyderabad"}, "sangareddy": {"hyderabad"},
    "bengaluru": {"bangalore"}, "north": {"kolkata"}, "south": {"kolkata"},
    "howrah": {"kolkata"}, "gautam": {"noida", "delhi"}, "ghaziabad": {"delhi"},
    "gurugram": {"delhi", "gurgaon"},
}


def _markers_agree(college, aishe):
    """a women's college is not its co-ed namesake; a polytechnic or a
    D.Pharm college is not the degree college of the same trust"""
    for rx in (_GENDER_MARK, _LEVEL_MARK):
        if bool(rx.search(str(college))) != bool(rx.search(str(aishe))):
            return False
    return True


def _spelling_agrees(college, aishe, district, state_districts=frozenset()):
    """Close spelling is enough only if the rest agrees too:
      - the distinctive words (not college / institute / hospital ...) are
        alike: 'G R Medical College' is not 'The Oxford Medical College'
      - the type words agree, allowing typos: 'Institute of Science and
        Technology' is not 'Institute of Technology', but 'Engieering' is
        'Engineering'
      - the place: the first word after the core is in AISHE's name or is
        AISHE's district ('RGIMS, Ongole' is not 'RGIMS, Kadapa')"""
    from difflib import SequenceMatcher
    dist = set(_mnorm(str(district or "")).split())
    places = dist | (_full(aishe) - _core(aishe))
    # typos of generic words ("Engieering", "ENGINEEIRNG") count as generic
    gen = lambda w: w in _GENERIC_WORDS or (
        len(w) > 5 and _word_near(w, [g for g in _GENERIC_WORDS if len(g) > 5], 0.8))
    cseq = [w for w in _core_seq(college) if w not in places]
    aseq = [w for w in _core_seq(aishe) if w not in places]
    cd = "".join(w for w in cseq if not gen(w))
    ad = "".join(w for w in aseq if not gen(w))
    if not cd or not ad or not _markers_agree(college, aishe):
        return False
    # "R.N.G. Patel … - RNGPIT": one side's distinctive part inside the other's
    contained = min(len(cd), len(ad)) >= 5 and (cd in ad or ad in cd)
    # short names sit one letter apart: "D.B. Patil" is not "D Y Patil"
    need = 0.93 if min(len(cd), len(ad)) < 10 else 0.85
    if not contained and SequenceMatcher(None, cd, ad).ratio() < need:
        return False
    ct = {w for w in cseq if gen(w)}
    at = {w for w in aseq if gen(w)}
    for w in ct ^ at:
        other = aseq if w in ct else cseq
        if not _word_near(w, other):
            return False
    cc = _core(college)
    seq = _mnorm(_clean_for_match(str(college))).split()
    first = next((w for w in seq if w not in cc and w not in _GENERIC_WORDS
                  and not w.isdigit()), None)
    if first is None:
        return True
    af = _full(aishe)
    a_extra = af - _core(aishe)
    # a short name AISHE prints bare, in another district than the one the
    # college's name gives ("Dr. D.Y. Patil College of Pharmacy, Akurdi,
    # Pune" is not the Kolhapur one). Metro suburbs filed under newer
    # districts ("…, Tambaram (Chennai)" -> Chengalpattu) are the same place.
    if not a_extra and min(len(cd), len(ad)) < 14:
        ok_places = set(dist)
        for w in dist:
            ok_places |= _METRO_SPILL.get(w, set())
        named = [w for w in seq if w in state_districts and w not in cc]
        if named and not any(w in ok_places or _word_near(w, ok_places, 0.85)
                             for w in named):
            return False
    # AISHE names no place: the distinctive words already agreed, and the
    # match is unique in the state ("Vidush Somany …, Kadi")
    if not a_extra:
        return True
    # else the place must agree; it may sit inside AISHE's core ("… COLLEGE
    # SURAT" has no comma), or be AISHE's district
    return _word_near(first, a_extra | dist | af, 0.85)


def _second_pass(r, ai, row_of, state_districts):
    """For a college the name match missed: a hand pin; else the nearest
    AISHE name by spelling (typos in the admissions list: 'Engieering',
    'Tech. & Res.'), accepted only when clearly the best and at least 90%
    alike; else, for 'X University - School of …', X's own record (a parent
    link: website, district and NAAC, not the founding year).
    Returns (record, how) or (None, None)."""
    from difflib import SequenceMatcher
    pin = AISHE_NAME_PINS.get((r["state"], r["display_name"]))
    if pin:
        hit = ai[ai.institute_name == pin]
        return (row_of(hit.institute_id.iloc[0]), "pin") if len(hit) else (None, None)

    name = r["display_name"]
    cc = _core(name)
    key_words = [w for w in _core_seq(name) if w not in _GENERIC_WORDS and len(w) > 3]
    if key_words and not cc <= _GENERIC_WORDS:
        first = key_words[0][:5]
        pool = ai[ai.match_name.str.lower().str.contains(first, regex=False)]
        target = _squash(name)
        scored = sorted(
            ((SequenceMatcher(None, target, _squash(nm_)).ratio(), aid)
             for aid, nm_ in zip(pool.institute_id, pool.institute_name)),
            reverse=True)
        if scored and scored[0][0] >= 0.9 and (
                len(scored) == 1 or scored[0][0] - scored[1][0] >= 0.04):
            x = row_of(scored[0][1])
            if _spelling_agrees(name, x.institute_name, x.district, state_districts):
                # "Ganpat University, Institute of Computer Tech." landing on
                # Ganpat University's own record is a parent link
                if (_university_part(name) and re.search(
                        r"\b(institute|school|faculty|college|department|centre|campus)\b",
                        name, re.I)
                        and "university" in str(x.kind).lower()):
                    return x, "parent"
                return x, "spelling"

    uni = _university_part(name)
    unit = re.search(
        r"\b(institute|school|faculty|college|department|centre|campus)\b", name, re.I)
    if uni and not re.search(r"\baffiliated\b", name, re.I):
        target = _squash(uni)
        unis = ai[ai.kind.astype(str).str.contains("University", case=False)]
        scored = sorted(
            ((SequenceMatcher(None, target, _squash(nm_)).ratio(), aid)
             for aid, nm_ in zip(unis.institute_id, unis.institute_name)),
            reverse=True)
        if scored and scored[0][0] >= 0.9 and (
                len(scored) == 1 or scored[0][0] - scored[1][0] >= 0.04):
            x = row_of(scored[0][1])
            # "Kaji Nazrul University, Asansol" IS the university: its own
            # record; "Faculty of Arts, BHU" is a unit: a parent link
            if not unit:
                return (x, "spelling") if _markers_agree(name, x.institute_name) else (None, None)
            return x, "parent"
    return None, None


def fill_from_aishe(client, rows):
    """Colleges whose own source gives only a name (the state CET lists, DU,
    BHU, ICAR, ...) take what they're missing from AISHE, matched by name
    within the state: AISHE code, year established, district, website,
    ownership, and through the AISHE code the NAAC grade. Only empty fields
    are filled, only on a unique match.

    Ownership takes AISHE's clear answers only: government and public-
    university entries, and un-aided private ones. AISHE's self-reported
    'Private Aided' is left unclaimed; it tags self-financing colleges
    (Dr. M.C. Saxena, Ashoka Institute Varanasi) as aided. What AISHE can't
    place, a name that says government ("Rajkiya" is Hindi for it) settles."""
    def missing(r):
        return (not r.get("ownership") or not r.get("aishe_code")
                or not r.get("year_established") or not r.get("website")
                or not r.get("district"))
    # dental cards: the reviewed crosswalk (scripts/ndc_crosswalk.json) already
    # decided which college each is; a name match against AISHE would hand
    # them codes that belong to other cards (NIRF's own dental cards come later)
    todo = [r for r in rows if r.get("state") and missing(r)
            and not r["college_id"].startswith("ndc:")]
    if not todo:
        return
    held_codes = {r["aishe_code"] for r in rows if r.get("aishe_code")}
    D = "avantifellows.external_data_sources"
    aishe = client.query(f"""
    SELECT aishe_code AS institute_id, name AS institute_name, state, district,
           website, year_of_establishment AS est, college_type AS kind, management
    FROM `{D}.aishe_dim_colleges`
    UNION ALL SELECT aishe_code, name, state, district, website,
           year_of_establishment, university_type, CAST(NULL AS STRING)
    FROM `{D}.aishe_dim_universities`
    UNION ALL SELECT aishe_code, name, state, district, website,
           year_of_establishment, standalone_type, management
    FROM `{D}.aishe_dim_standalone_institutions`""").to_dataframe()
    naac = client.query(f"""
    SELECT aishe_id, current_grade, current_cgpa, current_cycle_number
    FROM `{D}.naac_dim_colleges`
    UNION ALL SELECT aishe_id, current_grade, current_cgpa, current_cycle_number
    FROM `{D}.naac_dim_universities`""").to_dataframe()
    naac_by_aishe = {x.aishe_id: x for x in naac.itertuples()
                     if x.current_grade == x.current_grade and x.current_grade}
    aishe["st"] = aishe.state.str.lower()
    aishe["match_name"] = aishe.institute_name.map(_clean_for_match)

    def good(v):
        return v is not None and v == v and str(v).strip() not in ("", "None", "NA", "-")

    n = {k: 0 for k in ("matched", "aishe_code", "year", "district",
                        "website", "naac", "own_aishe", "own_name")}
    for st in sorted({r["state"] for r in todo}):
        here = [r for r in todo if r["state"] == st]
        cand = pd.DataFrame({"college_code": [r["college_id"] for r in here],
                             "college_name": [_clean_for_match(r["display_name"]) for r in here]})
        ai = aishe[aishe.st == st.lower()]
        hits = {}
        for aid, cid in match_nirf_to_mhtcet(
                ai.assign(institute_name=ai.match_name), cand).items():
            hits.setdefault(cid, set()).add(aid)
        # names the matcher misses on spacing alone
        by_squash = {}
        for aid, nm_ in zip(ai.institute_id, ai.institute_name):
            by_squash.setdefault(_squash(nm_), set()).add(aid)
        info = ai.set_index("institute_id")
        def row_of(aid):
            v = info.loc[aid]
            return v.iloc[0] if isinstance(v, pd.DataFrame) else v
        state_districts = {w for d in ai.district.dropna()
                           for w in _mnorm(str(d)).split() if len(w) > 3}
        for r in here:
            pinned = r["college_id"] in AISHE_ID_PINS
            # a code the source itself gives is a pin to that record
            pin_code = (AISHE_ID_PINS[r["college_id"]] if pinned
                        else r["aishe_code"] if r.get("_aishe_from_source") else None)
            pinned = pinned or bool(pin_code)
            if pinned and pin_code not in info.index:
                continue
            ids = set() if pinned else hits.get(r["college_id"], set()) or by_squash.get(
                _squash(r["display_name"]), set())
            # candidates whose names really agree; among several (AISHE
            # lists an institute and its pharmacy wing, or the same name in
            # two districts): the one in the district the college's name
            # mentions, else the one with the fewest extra words
            cands = [row_of(a) for a in ids]
            cands = [v for v in cands if _names_agree(
                r["display_name"], v.institute_name, v.district, state_districts)]
            if len(cands) > 1:
                lname = r["display_name"].lower()
                inside = [v for v in cands if str(v.district or "").lower()
                          and str(v.district).lower() in lname]
                cands = inside or cands
            if len(cands) > 1:
                sizes = sorted(len(str(v.institute_name).split()) for v in cands)
                if sizes[0] < sizes[1]:
                    cands = [v for v in cands
                             if len(str(v.institute_name).split()) == sizes[0]]
            x = cands[0] if len(cands) == 1 else None
            how = "name" if x is not None else None
            if pinned:
                x, how = row_of(pin_code), "pin"
            elif x is None:
                x, how = _second_pass(r, ai, row_of, state_districts)
            if how:
                n[how] = n.get(how, 0) + 1
                if how != "name" and os.environ.get("AISHE_LOG"):
                    print(f"    [{how}] {r['display_name'][:60]} -> "
                          f"{x.institute_name[:55]} ({x.district})")
            # a KCET card knows its town (_ka_district): an AISHE record in
            # another district is a namesake ("Dhanvantri College of
            # Pharmacy" is Belagavi's and Bengaluru's and Kalaburagi's)
            # (pharmacy and farm cards: the engineering list's matches stand)
            if (x is not None and how != "pin" and r.get("_ka_district")
                    and r.get("disciplines") != ["Engineering"]
                    and not _ka_same_district(r["_ka_district"], x.district)):
                if os.environ.get("AISHE_LOG"):
                    print(f"    [town] {r['display_name'][:60]} -/-> {x.name} ({x.district})")
                x, how = None, None
            parent = how == "parent"
            # a college NMC's live list added is, by the reviewed crosswalk
            # (scripts/nmc_live_crosswalk.json), none of the existing cards:
            # an AISHE record a card already holds is that card's, not its
            if (x is not None and r["college_id"].startswith(("nmclive:", "ndc:"))
                    and x.name in held_codes and x.name != r.get("aishe_code")):
                x = None
            if x is not None:
                n["matched"] += 1
                # a parent link is the university's record, not this unit's
                if not r.get("aishe_code") and not parent:
                    r["aishe_code"] = x.name
                    n["aishe_code"] += 1
                if not parent and not r.get("year_established") and good(x.est):
                    try:
                        y = int(float(x.est))
                    except ValueError:
                        y = None
                    if y and 1800 <= y <= 2026:
                        r["year_established"] = y
                        n["year"] += 1
                if not r.get("district") and good(x.district):
                    r["district"] = str(x.district).strip().title()
                    n["district"] += 1
                if not r.get("website") and good(x.website):
                    r["website"] = str(x.website).strip().rstrip("/")
                    n["website"] += 1
                nb = naac_by_aishe.get(x.name)
                if nb is not None and not (r.get("naac") or {}).get("grade"):
                    r["naac"] = {
                        "grade": nb.current_grade,
                        "cgpa": (round(float(nb.current_cgpa), 2)
                                 if nb.current_cgpa == nb.current_cgpa else None),
                        "cycle": (int(nb.current_cycle_number)
                                  if nb.current_cycle_number == nb.current_cycle_number else None),
                        "not_applicable_reason": None,
                    }
                    r.setdefault("data_sources", {})["accreditation"] = "NAAC"
                    n["naac"] += 1
            if r.get("ownership"):
                continue
            if x is not None:
                o = ownership_of(x.kind, x.management, x.institute_name)
                if o in ("Public", "Private"):
                    r["ownership"] = o
                    n["own_aishe"] += 1
                    continue
            pin = next((o for k, o in OWNERSHIP_NAME_PINS.items()
                        if r["display_name"].startswith(k)), None)
            if pin:
                r["ownership"] = pin
                n["own_name"] += 1
            elif _GOVT_NAME.search(r["display_name"]):
                r["ownership"] = "Public"
                n["own_name"] += 1
    left = sum(1 for r in rows if not r.get("ownership"))
    print(f"  AISHE links: {n.get('name', 0)} by name, {n.get('spelling', 0)} by "
          f"close spelling, {n.get('pin', 0)} pinned, {n.get('parent', 0)} to the "
          f"parent university")
    print(f"  AISHE fill-in: {n['matched']}/{len(todo)} matched; added "
          f"{n['aishe_code']} codes, {n['year']} years, {n['district']} districts, "
          f"{n['website']} websites, {n['naac']} NAAC grades; ownership "
          f"{n['own_aishe']} from AISHE + {n['own_name']} by name ({left} unknown)")


# NIRF lists a school student can enter (undergraduate); an institute ranked
# only in Management / Research / Innovation is a PG or research place
_UG_NIRF_LISTS = {"Engineering", "College", "University", "Overall", "Pharmacy", "Law",
                  "Medical", "Dental", "Architecture", "Architecture and Planning",
                  "Agriculture and Allied Sectors", "State Public University",
                  "State Public Universities"}
_NIRF_LIST_DISCIPLINE = {"Engineering": "Engineering", "Pharmacy": "Pharmacy", "Law": "Law",
                         "Architecture": "Architecture", "Architecture and Planning": "Architecture",
                         "Agriculture and Allied Sectors": "Agriculture",
                         "Medical": "Medicine", "Dental": "Medicine"}


_GENERIC_NAME_WORDS = {"government", "govt", "medical", "dental", "college", "engineering", "institute",
                       "of", "and", "the", "technology", "sciences", "science", "hospital", "university",
                       "autonomous", "a", "pharmacy", "research", "centre", "center", "management", "arts",
                       "commerce", "law", "school", "studies", "education"}
# a unit of a university ("Faculty of Agricultural Sciences, AMU"): never
# the university NIRF ranked
_SUBUNIT = re.compile(r"^(faculty|department|dept|school|centre|center)\b|bhavana\b|\bconstituent\b", re.I)


def _name_key(name, district=None):
    """A spelling-tolerant key for 'is this the same college': the name before
    its first comma, apostrophes and punctuation gone; a name made only of
    shared words ("Government Dental College") takes its district."""
    core = re.sub(r"[`'’]", "", str(name).split(",")[0].lower()).replace("&", " and ")
    core = re.sub(r"\(.*?\)", " ", core)
    words = re.findall(r"[a-z]+", core)
    if not set(words) - _GENERIC_NAME_WORDS:
        words += re.findall(r"[a-z]+", str(district or "").lower())
    return "".join(w for w in words if w not in ("the", "autonomous"))


def _lead_word(name):
    """The first word of a name's core that isn't a shared word ("jss" in
    "JSS College of Pharmacy"); None for a name of shared words only."""
    core = re.sub(r"[`'’.]", "", str(name).split(",")[0].lower())
    words = [w for w in re.findall(r"[a-z]+", core)
             if w not in _GENERIC_NAME_WORDS and w not in ("the", "of", "and", "sri", "shri")]
    return words[0] if words else None


_TRUST_PART = re.compile(r"\b(society|societys|trust|trusts|sanstha|sanstha's|mandal|mandals|samiti|"
                         r"sangh|sangha|foundation|prasarak|shikshan)\b", re.I)


def _drop_trust(name):
    """A name without a leading "<trust or society>," part."""
    parts = [p.strip() for p in str(name).split(",")]
    if len(parts) > 1 and _TRUST_PART.search(parts[0]) and not re.search(
            r"\b(college|institute|university|school)\b", parts[0], re.I):
        return ", ".join(parts[1:])
    return name


def _leads_agree(a, b):
    from difflib import SequenceMatcher
    # "Prin." / "Principal": a short form that begins the long one agrees
    return (a is None or b is None or SequenceMatcher(None, a, b).ratio() >= 0.8
            or (min(len(a), len(b)) >= 3 and (a.startswith(b) or b.startswith(a))))


# NIRF institutes whose programmes are on a card the name matchers can't
# reach, so add_nirf_only_cards made a second, empty card for them (the
# NIRF Medical pins gave the NMC card the rank but not the AISHE code
# NIRF's id carries). Each checked by hand, Dec 2026.
# The card IS the institute and has no AISHE code: it takes NIRF's.
NIRF_SAME_CARD = {
    # "Chaudhary Sarwan Kumar Himachal Pardesh Krishi Vishvavidyala" is ICAR's
    # "CSK Himachal Pradesh Krishi Vishvavidyalaya, Palampur"
    "U-0179": "icar:csk-himachal-pradesh-krishi-vishvavidyalaya-palampur",
    # "Govt. Medical College & Hospital" / NMC's "Government Medical College"
    "C-29442": "nmc:government-medical-college-chandigarh",
    # NIRF's "Pandit Bhagwat Dayal Sharma University of Health Sciences" is
    # PGIMS Rohtak, its one MBBS college
    "C-30767": "nmc:pt-b-d-sharma-postgraduate-institute-of-medical-sciences-roh-3cadc7",
    "C-45515": "nmc:psg-institute-of-medical-sciences-coimbatore",
    "C-48124": "nmc:medical-college-thiruvananthapuram",
}
# NIRF files a college under another AISHE code: the card keeps its own
# identity and notes NIRF's (_nirf_codes); its rank comes from it, and no
# second card is made.
NIRF_RANKS_CARD = {
    # Madras Medical College: NIRF files it as "... & Government General
    # Hospital" (C-49008), AISHE and NMC as C-45415
    "C-49008": "C-45415",
}
# NIRF ranks a multi-college university in one subject list for the one
# college or faculty that teaches it. That list's rank goes on the unit's
# card (the list NIRF ranks it in only); the university keeps its own card
# and its other lists. AISHE code -> [(NIRF list, unit card id), ...].
NIRF_LIST_TO_CARD = {
    # NIRF Pharmacy: MSU Baroda's Faculty of Pharmacy (GUJCET card)
    "U-0143": [("Pharmacy", "gujcet:faculty pharmacy maharaja sayajirao university vadodara")],
    # NIRF Dental: the deemed universities' dental colleges (NDC cards)
    "U-0169": [("Dental", "ndc:manav-rachana-dental-college-faridabad")],
    "U-0465": [("Dental", "ndc:meenakshi-ammal-dental-college-hospital-chennai")],
    # NIRF Medical: the deemed universities' MBBS colleges (the NIRF Medical
    # pins already give these cards the rank)
    "U-0451": [("Medical", "C-7049")],
    # Datta Meghe: JN Medical College takes Medical, Sharad Pawar Dental
    # College Dental
    "U-0295": [("Medical", "nmc:jawaharlal-nehru-medical-college-sawangi-meghe-wardha"),
               ("Dental", "ndc:sharad-pawar-dental-college-hospital-wardha")],
    # AMU: NIRF Medical is its JN Medical College (the card keeps the id
    # C-42485; see NMC_WRONG_AISHE). AMU's card had shown JNMC's MBBS
    # placement
    "U-0496": [("Medical", "C-42485")],
}


# NIRF's name for an institute that is wrong (AISHE's record says otherwise)
NIRF_NAME_FIXES = {
    # NIRF files KLE's Belagavi pharmacy college (AISHE "KLE College of
    # Pharmacy, Belgaum", klepharm.edu) as "KLE College of Pharmacy-Bangalore",
    # the name of its Bengaluru college (C-24502)
    "C-24505": "KLE College of Pharmacy, Belagavi",
    # NIRF's id for NIPER Mohali (city Mohali, AISHE S.A.S. Nagar, niper.gov.in)
    # carries NIPER Hyderabad's name; Hyderabad is its own id (I-1077)
    "U-0380": "National Institute of Pharmaceutical Education and Research, Mohali",
}


def _nirf_code(row):
    """The AISHE code NIRF files a card under."""
    code = row.get("aishe_code")
    return (NIRF_CODE_ALIASES.get(code, code) or next(iter(row.get("_nirf_codes", ())), None)
            or (row.get("_nirf_list_from") or (None,))[0])


def add_nirf_only_cards(client, rows):
    """A college with NIRF data gets a card even when no exam on Futures
    leads to it (private colleges admitting on board marks, state colleges
    whose counselling we don't carry — Ujjain or Rewa Engineering College).

    First, an existing card that names the institute (same state, the NIRF
    name matcher) but lacks an AISHE code takes NIRF's code, so the passes
    after this fill its rank and placement instead of a second card being
    made. Then every institute left — NIRF-ranked or with a placement filing
    (NIRF's or the institute's own website copy), in an undergraduate list,
    data since 2021, known to AISHE — gets a card: AISHE identity, no exam,
    no programmes; nirf_from_aishe fills rank and placement."""
    r = client.query(f"""
    WITH ids AS (
      SELECT REGEXP_EXTRACT(institute_id, r'-([UCS]-[0-9]+)$') AS aishe, institute_id, institute_name,
             ranking_category AS list, ranking_year AS yr
      FROM `{D}.nirf_fact_rankings` WHERE institute_id IS NOT NULL AND nirf_rank IS NOT NULL
      UNION ALL
      SELECT REGEXP_EXTRACT(institute_id, r'-([UCS]-[0-9]+)$'), institute_id, institute_name, discipline, edition_year
      FROM `{D}.nirf_fact_dcs_placements`)
    SELECT aishe, ARRAY_AGG(DISTINCT list) AS lists, MAX(yr) AS last_year,
           -- the latest filing that prints a name: MITS Madanapalle's 2026
           -- copy leaves "Institute Name:" blank
           ARRAY_AGG(IF(institute_name IS NULL, NULL, STRUCT(institute_id, institute_name))
                     IGNORE NULLS ORDER BY yr DESC LIMIT 1)[SAFE_OFFSET(0)] AS latest
    FROM ids WHERE aishe IS NOT NULL GROUP BY aishe""").to_dataframe()
    a = client.query(f"""
    SELECT aishe_code, name, state, district, website, year_of_establishment AS est,
           college_type AS kind, management FROM `{D}.aishe_dim_colleges`
    UNION ALL SELECT aishe_code, name, state, district, website, year_of_establishment,
           university_type, CAST(NULL AS STRING) FROM `{D}.aishe_dim_universities`
    UNION ALL SELECT aishe_code, name, state, district, website, year_of_establishment,
           standalone_type, management FROM `{D}.aishe_dim_standalone_institutions`""").to_dataframe()
    a = a.drop_duplicates("aishe_code").set_index("aishe_code")
    # the pinned cards first, with NIRF's lists for nirf_from_aishe's choice
    # of rank (a dental college card lists no discipline that picks Dental)
    by_cid = {x["college_id"]: x for x in rows}
    lists_of = dict(zip(r.aishe, r.lists))
    for pins, same in ((NIRF_SAME_CARD, True), (NIRF_RANKS_CARD, False)):
        for code, cid in pins.items():
            card = by_cid.get(cid)
            assert card is not None, f"NIRF pin {code}: no card {cid}"
            assert not any(x.get("aishe_code") == code for x in rows), f"NIRF pin: a card holds {code}"
            if same:
                assert not card.get("aishe_code"), f"{cid} holds {card['aishe_code']}"
                card["aishe_code"] = code
            else:
                card["_nirf_codes"] = card.get("_nirf_codes", []) + [code]
            if not card.get("nirf"):
                card["_nirf_lists"] = sorted(lists_of.get(code, []))
    for code, pairs in NIRF_LIST_TO_CARD.items():
        for lst, cid in pairs:
            card = by_cid.get(cid)
            assert card is not None, f"NIRF_LIST_TO_CARD {code}: no card {cid}"
            assert not card.get("_nirf_list_from"), f"NIRF_LIST_TO_CARD: {cid} pinned twice"
            card["_nirf_list_from"] = (code, lst)
            if not card.get("nirf"):
                card["_nirf_lists"] = [lst]
    have = ({x["aishe_code"] for x in rows if x.get("aishe_code")}
            | {c for x in rows for c in x.get("_nirf_codes", ())})
    ids = {x["college_id"] for x in rows}
    todo = r[~r.aishe.isin(have) & r.aishe.isin(a.index)].copy()
    todo["state"] = todo.aishe.map(a.state)
    todo = todo[todo.latest.notna()]
    todo["institute_id"] = todo.latest.map(lambda v: v["institute_id"])
    todo["institute_name"] = todo.latest.map(lambda v: v["institute_name"])

    # 1. existing cards that are this institute, missing only the code. Only
    # institutes in an undergraduate list, as for new cards below: a
    # Management-only institute is a PG business school, and the name
    # matcher called UPTAC's "Institute of Technology & Management,
    # Maharajganj" IMT Ghaziabad (S-394) once NIRF's Management ids came in
    ug = todo[todo.lists.apply(lambda l: bool(set(l) & _UG_NIRF_LISTS))]
    linked = 0
    for st, g in ug.groupby("state"):
        cards = [x for x in rows if (x.get("state") or "").lower() == str(st).lower()
                 and not x.get("aishe_code") and "(Evening)" not in x["name"]
                 and not x["college_id"].startswith("ndc:")]
        if not cards:
            continue
        frame = pd.DataFrame({"college_code": [x["college_id"] for x in cards],
                              "college_name": [x["display_name"] for x in cards]})
        hits = match_nirf_to_mhtcet(g[["institute_id", "institute_name"]], frame)
        by_id = {x["college_id"]: x for x in cards}
        taken = {}
        for iid, cid in hits.items():
            taken.setdefault(cid, set()).add(iid)
        for cid, iids in taken.items():
            codes = {re.search(r"-([UCS]-\d+)$", i).group(1) for i in iids}
            if _SUBUNIT.search(by_id[cid]["name"]) and any(c.startswith("U-") for c in codes):
                continue
            if len(codes) == 1:          # one institute only, never a guess
                by_id[cid]["aishe_code"] = codes.pop()
                linked += 1
    have = {x["aishe_code"] for x in rows if x.get("aishe_code")}

    # 2. a card for every institute still without one — unless a card in the
    # same state spells the same name differently (Bhartiya / Bharatiya Vidya
    # Bhavan's SPIT, "Medical College" / "Government Medical College,
    # Thiruvananthapuram"): that card takes the code, or, holding another
    # code already, is left alone
    from difflib import SequenceMatcher
    by_state = {}
    for x in rows:
        if x["college_id"].startswith("ndc:"):   # see fill_from_aishe
            continue
        # MHT CET's names often begin with the trust that runs the college
        # ("Maitraya Education Society, Nagarjuna Institute ..."): the name
        # without it is compared too, with and without the district
        names = [x["display_name"]]
        bare = _drop_trust(x["display_name"])
        if bare != x["display_name"]:
            names.append(bare)
        ks = [(_name_key(nm, d), nm) for nm in names for d in (x.get("district"), None)]
        by_state.setdefault((x.get("state") or "").lower(), []).append((ks, x))
    new, relinked, skipped = [], 0, 0
    for t in todo[~todo.aishe.isin(have)].itertuples():
        lists = set(t.lists)
        if not lists & _UG_NIRF_LISTS or t.last_year < 2021 or t.aishe in ids:
            continue
        info = a.loc[t.aishe]
        name = re.sub(r"\s+", " ", str(t.institute_name).replace('"', "")).strip()
        key = _name_key(name, info.district)
        # the spelling must be close AND the leading distinctive word too:
        # on short acronym names 0.9 alone calls "JSS College of Pharmacy"
        # "YSS College of Pharmacy" and KLE's Bangalore college PES's
        lead = _lead_word(name)
        same = [x for ks, x in by_state.get(str(info.state).lower(), [])
                if key and any(k and SequenceMatcher(None, k, key).ratio() >= 0.9
                               and _leads_agree(lead, _lead_word(nm)) for k, nm in ks)]
        if same:
            if len(same) == 1 and not same[0].get("aishe_code") and not _SUBUNIT.search(same[0]["name"]):
                same[0]["aishe_code"] = t.aishe
                relinked += 1
            else:
                skipped += 1
            continue
        # NIRF's DCS spelling can carry the postal address ("…, Gole ka
        # Mandir, P.O. Residency, Gwalior-474005"): keep the name and its town
        if "," in name and (len(name) > 50 or re.search(r"\d{6}|P\.?O\.|Road|Marg", name)):
            name = name.split(",")[0].strip() + (f", {str(info.district).title()}" if info.district else "")
        try:
            est = int(float(info.est))
        except (TypeError, ValueError):
            est = None
        disc = sorted({_NIRF_LIST_DISCIPLINE[l] for l in lists if l in _NIRF_LIST_DISCIPLINE})
        # a list whose rank is its unit's card (NIRF_LIST_TO_CARD) isn't this card's
        moved = {lst for lst, _ in NIRF_LIST_TO_CARD.get(t.aishe, ())}
        # set after the name match: the fixed name would match KLE's Gadag card
        name = NIRF_NAME_FIXES.get(t.aishe, name)
        new.append({
            "college_id": t.aishe, "aishe_code": t.aishe, "name": name, "display_name": name,
            "state": str(info.state).title() if info.state else None, "state_is_inferred": False,
            "district": str(info.district).strip().title() if info.district else None,
            "kind": info.kind, "management": info.management,
            "ownership": ownership_of(info.kind, info.management, name),
            "disciplines": disc[:4],
            "year_established": est if est and 1800 <= est <= 2026 else None,
            "website": (str(info.website).strip().rstrip("/") if info.website
                        and str(info.website).strip() not in ("-", "NA") else None),
            "university": None, "entrance_exams": [], "counselling": None,
            "programs": {"count": 0, "degrees": [], "list": [], "source": None, "rank_note": None},
            "nirf": None, "ug_gender": None, "fees": None, "placement": None,
            "naac": {"grade": None, "cgpa": None, "cycle": None, "not_applicable_reason": None},
            "data_sources": {"identity": "AISHE 2024-25", "programs": None, "ranking": None,
                             "placement": None, "accreditation": None},
            # for nirf_from_aishe's list/placement choice; dropped before writing
            "_nirf_lists": sorted(lists - moved),
            **({"_nirf_skip": sorted(moved)} if moved else {}),
        })
    # a name only of shared words, or one another card carries, takes its town
    # ("Government Dental College, Kozhikode"): card pages are found by name
    seen = {}
    for x in rows + new:
        seen.setdefault(x["display_name"].lower(), []).append(x)
    for x in new:
        generic = not set(re.findall(r"[a-z]+", x["name"].lower())) - _GENERIC_NAME_WORDS
        if (generic or len(seen[x["display_name"].lower()]) > 1) and x["district"] \
                and x["district"].lower() not in x["name"].lower():
            x["name"] = x["display_name"] = f"{x['name']}, {x['district']}"
    rows += new
    print(f"  NIRF-only: {linked + relinked} existing card(s) linked to their AISHE code, "
          f"{len(new)} new card(s), {skipped} left alone (a card with another code has the name)")


# counselling a card's programmes come from, by college_id prefix (an AISHE
# code as the id is a JoSAA card)
_COUNSELLING_OF = {"uptac": "UPTAC", "wbjee": "WBJEE", "icar": "ICAR", "josaa": "JoSAA"}


def _counselling(cid):
    pre = cid.split(":")[0] if ":" in cid else "josaa"
    return _COUNSELLING_OF.get(pre, pre.upper())


# sources whose ranks carry their seat pool as rank_label (STATE_SPECS
# label_sql), by _counselling: the name a merged card shows them under
_POOL_LABELLED = {"MP-DTE": "MP DTE", "GGSIPU": "GGSIPU"}


def merge_duplicate_cards(rows):
    """One card per college. Two sources can each make a card for the same
    college (GKCIET Malda via JoSAA and WBJEE; an agricultural university via
    ICAR and UPTAC); the shared AISHE code shows it. Cards from DIFFERENT
    sources with one AISHE code merge into the first (JoSAA, then ICAR, then
    the state list); ranks from each counselling are labelled with it.
    Same-source pairs stay apart: they are campuses or seat types (NIE
    North/South, ICT Jalna, BVM aided/self-financed). Evening colleges share
    the morning college's code and are never merged."""
    # the Dec 2026 state loads come last, so a college another list already
    # carries keeps its card and page address (GNIOT stays the UPTAC card)
    order = {"JoSAA": 0, "ICAR": 1, "MP-DTE": 3, "GGSIPU": 3, "BCECEB": 3}
    by = {}
    for r in rows:
        if r.get("aishe_code") and "(Evening)" not in r["name"]:
            by.setdefault(r["aishe_code"], []).append(r)
    drop = set()
    for code, grp in by.items():
        if len(grp) < 2 or len({_counselling(r["college_id"]) for r in grp}) < 2:
            continue
        grp = sorted(grp, key=lambda r: (order.get(_counselling(r["college_id"]), 2), -r["programs"]["count"]))
        keep, rest = grp[0], grp[1:]
        for row in [keep] + rest:
            lab = _counselling(row["college_id"])
            for p in row["programs"]["list"]:
                if p.get("indicative_closing_rank") is not None and not p.get("rank_label"):
                    p["rank_label"] = lab
                elif (p.get("indicative_closing_rank") is not None and lab in _POOL_LABELLED
                      and not p["rank_label"].startswith(_POOL_LABELLED[lab])):
                    # a seat pool's label names its counselling too once
                    # the card shows another's ranks ("MP DTE · MP
                    # students' seats" beside JoSAA's)
                    p["rank_label"] = f"{_POOL_LABELLED[lab]} · {p['rank_label']}"
        for r in rest:
            _absorb(keep, r)
            drop.add(r["college_id"])
            print(f"    merged {r['college_id']} into {keep['college_id']} ({keep['name'][:50]})")
    rows[:] = [r for r in rows if r["college_id"] not in drop]
    print(f"  merged {len(drop)} duplicate card(s)")


def _absorb(keep, r):
    """Card `r` is `keep`'s college: its programmes, exams and any facts
    `keep` lacks move over."""
    # the other source's spelling stays searchable: its predictor rows
    # link by name ("Acharya Narendra Deva ..., Kumarganj")
    keep["aka"] = sorted((set(keep.get("aka") or []) | set(r.get("aka") or [])
                          | {r["display_name"]}) - {keep["display_name"]})
    keep["programs"]["list"] += r["programs"]["list"]
    keep["programs"]["degrees"] = sorted(set(keep["programs"]["degrees"]) | set(r["programs"]["degrees"]))
    src = r["programs"].get("source")
    if src and src not in (keep["programs"].get("source") or ""):
        keep["programs"]["source"] = "; ".join(x for x in (keep["programs"].get("source"), src) if x)
    keep["entrance_exams"] = sorted(set(keep["entrance_exams"]) | set(r["entrance_exams"]))
    keep["disciplines"] = (keep["disciplines"] + [d for d in r["disciplines"] if d not in keep["disciplines"]])[:4]
    for f in ("nirf", "placement", "fees", "ug_gender", "year_established", "website", "district",
              "aishe_code", "ownership", "_ka_district"):
        if not keep.get(f) and r.get(f):
            keep[f] = r[f]
    keep["programs"]["count"] = len(keep["programs"]["list"])


# words every Karnataka farm or pharmacy college shares: a name made of these
# alone ("College of Agriculture") says nothing about which college it is
_KA_FIELD_WORDS = {"agriculture", "agricultural", "horticulture", "veterinary", "fisheries",
                   "forestry", "sericulture", "dairy", "community", "pharmaceutical",
                   "pharmacy", "pharmacology", "food"}


def merge_kcet_same_college(rows):
    """KEA lists a university or college once per stream (engineering,
    pharmacy, farm science), each spelling its own way: "M.S. Ramaiah
    Univerisity of Applied Sciences, Nagar Bangalore" is the Ramaiah card
    that has NIRF Pharmacy #56. Two KCET cards are one college when one
    name's core begins the other's, their towns don't differ,
    and the shared name says which college it is."""
    kc = [r for r in rows if r["college_id"].startswith("kcet:")]
    def core(r):
        return re.sub(r"[^a-z]", "", re.sub(r"\buniverisity\b", "university",
                      r["display_name"].split(",")[0].lower()))
    def stream_card(r):
        return any(d != "Engineering" for d in r["disciplines"]) or not r["disciplines"]
    drop = set()
    for i, a in enumerate(kc):
        for b in kc[i + 1:]:
            if a["college_id"] in drop or b["college_id"] in drop:
                continue
            if not (stream_card(a) or stream_card(b)):
                continue   # engineering pairs are campuses (NIE North / South)
            # one name's core begins the other's exactly ("Dayananda Sagar
            # University" / "... DEVARAKAGGALAHALLI VILLAGE"): a close
            # spelling alone joins "MES" and "MMU", "K R" and "R R"
            ca, cb = core(a), core(b)
            short, long_ = sorted((ca, cb), key=len)
            if len(short) < 12 or not long_.startswith(short):
                continue
            # ... and that name says which college: "College of Agriculture,
            # Shivamogga" is two campuses
            lead = _lead_word(a["display_name"])
            if lead is None or lead in _KA_FIELD_WORDS:
                continue
            da, db = a.get("_ka_district"), b.get("_ka_district")
            if da and db and not _ka_same_district(da, db):
                continue
            # the card with a rank, else with more programmes, stays
            keep, r = sorted((a, b), key=lambda x: (x.get("nirf") is None, -x["programs"]["count"]))
            _absorb(keep, r)
            drop.add(r["college_id"])
            print(f"    merged {r['college_id']} into {keep['college_id']}")
    rows[:] = [r for r in rows if r["college_id"] not in drop]
    print(f"  KCET: merged {len(drop)} card(s) of a college KEA lists once per stream")


def shorten_names(rows):
    """Last: a card whose list printed its address into the name ("AARYA
    NURSING COLLEGE SURVEY NO. 335/1 ... ANJAR, DIST-KUTCH") shows the name
    alone; the full text stays searchable (aka). Matching ran on the full
    text, whose place words guard it. Two cards that would share a short
    name keep their full ones."""
    for r in rows:
        if r["college_id"] in CARD_NAMES:
            r["_short_name"] = CARD_NAMES[r["college_id"]]
    taken = collections.Counter((r["state"], plainname(r["display_name"])) for r in rows)
    shorts = collections.Counter((r["state"], plainname(r["_short_name"]))
                                 for r in rows if r.get("_short_name"))
    n = 0
    for r in rows:
        s = r.pop("_short_name", None)
        if not s:
            continue
        k = (r["state"], plainname(s))
        if shorts[k] > 1 or taken[k]:
            assert r["college_id"] not in CARD_NAMES, f"CARD_NAMES: {s!r} is taken"
            continue
        if r["college_id"] in CARD_NAMES:
            # its page address was the long name's: links to it still work
            r["former_slugs"] = r.get("former_slugs", []) + [_slug(r["display_name"])]
        r["aka"] = sorted(set(r.get("aka", [])) | {r["display_name"]})
        r["name"] = r["display_name"] = s
        n += 1
    print(f"  names shown without their printed address: {n}")


# a rank older than this is a different college's standing; the card shows
# no year beside it, so it reads as current
NIRF_OLDEST_YEAR = 2018


def drop_old_nirf_ranks(rows):
    """Runs before nirf_from_aishe as well as last: a card whose name
    matched only a stale rank (CUSB: University #93 in 2016, from NIRF's real
    2016 lists since Dec 2026) must be free to take a current one by its
    AISHE code (Law #23, 2025), and must not keep "NIRF 2016" as its source."""
    n = 0
    for r in rows:
        nb = r.get("nirf")
        if nb and nb.get("ranking_year") and nb["ranking_year"] < NIRF_OLDEST_YEAR \
                and not nb.get("latest_band"):
            r["nirf"] = None
            if (r.get("data_sources") or {}).get("ranking"):
                r["data_sources"]["ranking"] = None
            n += 1
    print(f"  NIRF ranks older than {NIRF_OLDEST_YEAR} dropped: {n}")


# cards that replaced a card with another id: links and stars saved on the
# old one still find it (utils/collegesData.js). Nov 2026: three NIRF-only
# pharmacy cards became KCET cards when KEA's pharmacy list came in.
FORMER_CARDS = {
    "C-40235": "Krupanidhi College of Pharmacy",
    "C-40354": "Acharya and B M Reddy College of Pharmacy-Bengaluru",
    "C-40080": "Sri Adichunchanagiri College of Pharmacy",
    # Dec 2026: NIRF-only cards that were a second, empty card for a college
    # another card carries (NIRF_SAME_CARD / NIRF_RANKS_CARD)
    "C-29442": "Govt. Medical College & Hospital, Chandigarh",
    "C-30767": "Pandit Bhagwat Dayal Sharma University of Health Sciences",
    "C-45515": "PSG Institute of Medical Sciences and Research",
    "C-48124": "Government Medical College, Thiruvananthapuram",
    "C-49008": "Madras Medical College & Government General Hospital, Chennai",
    "U-0179": "Chaudhary Sarwan Kumar Himachal Pardesh Krishi Vishvavidyalaya",
    # the engineering cards AISHE_ID_PINS now gives these codes
    "U-0733": "PES University",
    "U-1288": "University Visvesvaraya College of Engineering",
    "C-56446": "A J Institute of Engineering and Technology Mangaluru",
    "C-1310": "B.L.D.E.A's V.P. Dr. P.G. Halakatti College of Engg. & Tech., Vijayapura",
    "C-1366": "UBDT College of Engineering, Davanagere",
    "C-33830": "Xavier Institute of Engineering, Mumbai",
    "C-24004": "AU College of Engineering (A)",
    "C-26849": "RAJEEV GANDHI MEMORIAL COLLEGE OF ENGINEERING & TECHNOLOGY",
    "C-16576": "Chennai Institute of Technology",
    # Dec 2026: NIRF-only cards for colleges that MP DTE and BCECEB now
    # carry with programmes and closing ranks
    "C-36022": "Lakshmi Narain College of Technology",
    "C-36223": "Rewa Engineering College",
    "C-36033": "Rustamji Institute of Technology",
    "C-35965": "Samrat Ashok Technological Institute, Vidisha",
    "C-36192": "Ujjain Engineering College",
    "C-49166": "Lok Nayak Jai Prakash Institute of Technology",
    "C-43247": "Muzaffarpur Institute of Technology",
    "C-56057": "Sitamarhi Institute of Technology",
}


# cards whose name, and so page address, changed: college id -> the old
# address. Nov 2026: IIIT Delhi's card name now ends in "Delhi". Dec 2026:
# NIRF_NAME_FIXES (NIPER Mohali, KLE Belagavi), and KLE Bengaluru no longer
# shares its name so drops its district
FORMER_SLUGS = {
    "U-0105": "indraprastha-institute-of-information-technology",
    "U-0380": "national-institute-of-pharmaceutical-education-and-research-hyderabad",
    "C-24505": "kle-college-of-pharmacy-bangalore-belagavi",
    "C-24502": "kle-college-of-pharmacy-bangalore-bengaluru-urban",
}


# the counselling cards above (AISHE_ID_PINS) print an address or a
# misspelling in their name; the page shows the college's own name, as the
# empty NIRF card did (the counselling spelling stays searchable, aka).
# PES University is NIRF's name for the Ring Road campus card (Electronic
# City keeps KEA's "PES UNIVERSITY(Electronic City Campus)"); a career
# sheet's "PES University" or "Andhra University" must still find one card
CARD_NAMES = {
    "kcet:pes university 100 feet ring road banashankari 3rd stage hos": "PES University",
    "kcet:univesity visvesvaraya college engineering k r circle bangal": "University of Visvesvaraya College of Engineering (UVCE), Bengaluru",
    "kcet:a j institute engineering technology kottar chowki boloor vi": "A J Institute of Engineering and Technology, Mangaluru",
    "kcet:bldeas vp dr p g hallakatti college engineering technology b": "BLDEA's V.P. Dr. P.G. Halakatti College of Engineering and Technology, Vijayapura",
    "kcet:university b d t college engineering davanagere p j extensio": "University B.D.T. College of Engineering, Davanagere",
    "mhtcet:03214": "Xavier Institute of Engineering, Mahim, Mumbai",
    "ap-eapcet:AUCE": "AU College of Engineering, Visakhapatnam",
    "ap-eapcet:RGIT": "Rajeev Gandhi Memorial College of Engineering and Technology, Nandyal",
    "tnea:1399": "Chennai Institute of Technology, Kundrathur, Chennai",
}


def _slug(name):
    """A page address as utils/collegesData.js slugify makes it."""
    return re.sub(r"^-+|-+$", "", re.sub(r"[^a-z0-9]+", "-", re.sub(r"['’`]", "", name.lower())))


def keep_former_ids(rows):
    ids = {r["college_id"] for r in rows}
    for r in rows:
        if r["college_id"] in FORMER_SLUGS:
            r["former_slugs"] = [FORMER_SLUGS[r["college_id"]]]
    slug = _slug
    found = set()
    for r in rows:
        # the old card's code: the card's own, or one its NIRF ids carry
        for old in [r.get("aishe_code"), *r.get("_nirf_codes", ())]:
            if old in FORMER_CARDS and old not in ids:
                r["former_ids"] = r.get("former_ids", []) + [old]
                r["former_slugs"] = r.get("former_slugs", []) + [slug(FORMER_CARDS[old])]
                found.add(old)
    missing = set(FORMER_CARDS) - ids - found
    if missing:
        print(f"  ! former cards with no successor: {sorted(missing)}")


def plainname(t):
    return re.sub(r"[^a-z0-9]", "", str(t).lower())


def warn_shared_aishe(rows):
    """Any AISHE code still on two cards is a duplicate or a bad pin."""
    by = {}
    for r in rows:
        if r.get("aishe_code") and "(Evening)" not in r["name"]:
            by.setdefault(r["aishe_code"], []).append(r["college_id"])
    shared = {k: v for k, v in by.items() if len(v) > 1}
    print(f"  AISHE codes on more than one card: {len(shared)}")
    for k, v in shared.items():
        print(f"    {k}: {v}")


# NIRF list names drift across editions; one name per list
_NIRF_CAT_CANON = {"Research": "Research Institutions", "Architecture": "Architecture and Planning",
                   "State Public University": "State Public Universities"}
_DISC_NIRF = {"Engineering": "Engineering", "Pharmacy": "Pharmacy", "Architecture": "Architecture and Planning",
              "Planning": "Architecture and Planning", "Law": "Law", "Agriculture": "Agriculture and Allied Sectors",
              "Fisheries": "Agriculture and Allied Sectors", "Management": "Management",
              "Dental": "Dental"}


# NIRF files a few universities under an older AISHE code: NSUT (U-1056)
# under the code of NSIT, the college it grew out of (C-6379)
NIRF_CODE_ALIASES = {"U-1056": "C-6379"}


def nirf_from_aishe(client, rows):
    """Last pass: NIRF ids end in the AISHE code (IR-O-U-0109 is AISHE
    U-0109), so a card that knows its AISHE code can take its rank from it
    when name matching found none (JNU, ICT Mumbai, Calcutta, the SPAs), or
    when name matching landed on an old spelling's id and stopped at that
    year (ARSD College at 2017 though it is ranked 2023-25).

    The list follows the card: its disciplines first, then College /
    University / Overall. An evening college shares its morning college's
    AISHE code but NIRF ranks the morning college, so evening cards are
    left alone."""
    r = client.query(f"""
    SELECT REGEXP_EXTRACT(institute_id, r'-([UCS]-[0-9]+)$') AS aishe, ranking_category,
           ranking_year, MIN(nirf_rank) AS nirf_rank, ANY_VALUE(overall_score) AS overall_score
    FROM `{D}.nirf_fact_rankings`
    WHERE nirf_rank IS NOT NULL AND institute_id IS NOT NULL
    GROUP BY 1, 2, 3""").to_dataframe()
    r["ranking_category"] = r.ranking_category.replace(_NIRF_CAT_CANON)
    # NIRF's ids carry the odd wrong AISHE code (Bharati Vidyapeeth's
    # College of Engineering filed under MMCOE Pune's C-41309; a Chittoor
    # college under a Thiruvallur one's C-16504): same state, and one
    # distinctive word of NIRF's name inside the card's name
    # names from the rankings AND the placement filings: a college NIRF never
    # ranked (Ujjain EC, from its own website's copy) is only in the latter
    names = client.query(f"""
    WITH n AS (
      SELECT institute_id, institute_name, state, city FROM `{D}.nirf_fact_rankings`
      UNION ALL SELECT institute_id, institute_name, CAST(NULL AS STRING), CAST(NULL AS STRING)
      FROM `{D}.nirf_fact_dcs_placements`)
    SELECT REGEXP_EXTRACT(institute_id, r'-([UCS]-[0-9]+)$') AS aishe,
           ARRAY_AGG(DISTINCT institute_name IGNORE NULLS) AS names, ANY_VALUE(state) AS state,
           ARRAY_AGG(DISTINCT city IGNORE NULLS) AS cities
    FROM n WHERE institute_id IS NOT NULL GROUP BY 1""").to_dataframe()
    names = {x.aishe: x for x in names.itertuples()}
    generic = {"college", "engineering", "institute", "technology", "university", "science", "sciences",
               "of", "and", "the", "for", "women", "deemed", "national", "indian", "school", "pharmacy",
               "pharmaceutical", "management", "research", "studies", "education", "agriculture",
               "agricultural", "new", "delhi", "be", "university", "vishwavidyalaya", "mahavidyalaya"}
    def squash(t):
        t = (t.lower().replace("orissa", "odisha").replace("bangalore", "bengaluru")
             .replace("mangalore", "mangaluru"))
        return re.sub(r"[^a-z ]", "", t)

    shared = collections.Counter(r["aishe_code"] for r in rows
                                 if r.get("aishe_code") and "(Evening)" not in r["name"])

    def same_place(row):
        x = names.get(_nirf_code(row))
        if x is None:
            return False
        # NIRF prints no state for some (NSUT): no state, no disagreement
        if isinstance(x.state, str) and x.state and row["state"] and x.state.lower() != row["state"].lower():
            return False
        card = squash(row["name"]).replace(" ", "")
        # a campus or centre of a ranked institute (ICT's Jalna campus, VTU's
        # Kalaburagi centre) is not the institute NIRF ranked: NIRF's city
        # must be on the card
        if re.search(r"off[- ]?campus", row["name"], re.I):
            return False
        is_campus = re.search(r"campus|centre|center|cpgs", row["name"], re.I)
        if shared[row.get("aishe_code") or _nirf_code(row)] > 1 or is_campus:
            # a campus card's district is its parent's (from the AISHE pin)
            here = card + ("" if is_campus else squash(row.get("district") or "").replace(" ", ""))
            if not any(squash(cty).replace(" ", "")[:6] in here for cty in x.cities):
                return False
        # 3-letter words are acronyms (GMR, BNM); long words by their stem
        # (Horticulture / Horticultural)
        return any(w[:7] in card for nm in x.names for w in squash(nm).split()
                   if len(w) >= 3 and w not in generic)
    by_aishe = {a: g for a, g in r.dropna(subset=["aishe"]).groupby("aishe")}
    sc = lambda v: round(float(v), 2) if v == v else None
    filled, refreshed = [], []
    for row in rows:
        g = by_aishe.get(_nirf_code(row))
        # a NIRF_LIST_TO_CARD unit card was checked by hand: its name needn't
        # carry NIRF's (Sharad Pawar Dental College is ranked as Datta Meghe)
        if g is None or "(Evening)" in row["name"] or not (row.get("_nirf_list_from") or same_place(row)):
            continue
        # NIRF_LIST_TO_CARD: a unit card takes its one list, the university
        # card every other
        if row.get("_nirf_list_from"):
            g = g[g.ranking_category == row["_nirf_list_from"][1]]
        if row.get("_nirf_skip"):
            g = g[~g.ranking_category.isin(row["_nirf_skip"])]
        if g.empty:
            continue
        n = row["nirf"]
        if n:
            cat = _NIRF_CAT_CANON.get(n["category"], n["category"])
            cat = {"Research": "Research Institutions", "Agriculture": "Agriculture and Allied Sectors"}.get(cat, cat)
            gc = g[g.ranking_category == cat]
            if n.get("rank") is None or gc.empty or gc.ranking_year.max() <= n["ranking_year"]:
                continue
            todo = refreshed
        else:
            prefs = [_DISC_NIRF[d] for d in (row["disciplines"] or []) if d in _DISC_NIRF]
            prefs += [l for l in ("Medical", "Dental") if l in row.get("_nirf_lists", ())]
            prefs += ["College", "University", "Overall", "Research Institutions", "State Public Universities"]
            if row.get("_nirf_lists") is not None:
                # a no-exam card: its most recent list first (DAVV is State
                # Public Universities #49 in 2025, not Pharmacy #55 in 2019)
                have = [c for c in prefs if (g.ranking_category == c).any()]
                latest = {c: g[g.ranking_category == c].ranking_year.max() for c in have}
                have.sort(key=lambda c: (-latest[c], prefs.index(c)))
                cat = have[0] if have else None
            else:
                # the card's own subjects' lists, the most recent first: AU
                # College of Engineering is Engineering #88 in 2025, not
                # Architecture #11 in 2019 (a card's subjects are listed
                # alphabetically, so the first is no choice of ours)
                own = [c for c in dict.fromkeys(prefs[:len(prefs) - 5]) if (g.ranking_category == c).any()]
                latest = {c: g[g.ranking_category == c].ranking_year.max() for c in own}
                own.sort(key=lambda c: (-latest[c], prefs.index(c)))
                cat = own[0] if own else next((c for c in prefs if (g.ranking_category == c).any()), None)
            if cat is None:
                # ranked only in a list the card's subjects don't cover
                # (a university ranked only in Pharmacy): no headline rank
                continue
            gc = g[g.ranking_category == cat]
            todo = filled
        gc = gc.sort_values("ranking_year", ascending=False)
        top = gc.iloc[0]
        row["nirf"] = {
            "category": ("Research" if cat.startswith("Research")
                         else "Agriculture" if cat.startswith("Agriculture") else cat),
            "rank": int(top.nirf_rank), "score": sc(top.overall_score),
            "ranking_year": int(top.ranking_year),
            "rank_history": [{"year": int(x.ranking_year), "rank": int(x.nirf_rank), "score": sc(x.overall_score)}
                             for x in gc.head(6).itertuples()],
        }
        row.setdefault("data_sources", {})["ranking"] = f"NIRF {int(top.ranking_year)}"
        todo.append(f"{row['name'][:40]} -> {cat} #{int(top.nirf_rank)} ({int(top.ranking_year)})")
    print(f"  NIRF by AISHE id: {len(filled)} filled, {len(refreshed)} refreshed")
    for x in filled + refreshed:
        print("    " + x)

    # Placement the same way, from the four DCS blocks cards already use:
    # Engineering UG-4Y, MBBS, College UG-3Y (DU-style colleges), Law UG-5Y.
    # A university's UG totals mix all its programmes, so none of those.
    pl = client.query(f"""
    SELECT REGEXP_EXTRACT(institute_id, r'-([UCS]-[0-9]+)$') AS aishe, discipline, program_level,
           edition_year AS ranking_year, graduating_academic_year AS academic_year, median_salary,
           graduated_on_time, students_placed, higher_studies_selected, first_year_intake
    FROM `{D}.nirf_fact_dcs_placements`
    WHERE NOT superseded AND median_salary > 0 AND graduated_on_time > 0
      AND STRUCT(discipline, program_level) IN (STRUCT('Engineering', 'UG-4Y'), STRUCT('Medical', 'UG-5Y'),
                                                STRUCT('College', 'UG-3Y'), STRUCT('Law', 'UG-5Y'))
    """).to_dataframe().dropna(subset=["aishe"])
    pl = pl.sort_values(["ranking_year", "academic_year"], ascending=False)
    pl_by = {k: g for k, g in pl.groupby(["aishe", "discipline"])}
    label = {"Engineering": "NIRF Engineering, UG 4-year", "Medical": "NIRF Medical, MBBS (UG 5-year)",
             "College": "NIRF College, UG 3-year", "Law": "NIRF Law, UG 5-year"}
    num = lambda v: None if v != v or v is None else int(v)
    got = collections.Counter()
    for row in rows:
        # a unit card takes its university's rank in one list, not the
        # university's placement filing
        if (row["placement"] or not _nirf_code(row) or "(Evening)" in row["name"]
                or row.get("_nirf_list_from")):
            continue
        disc = set(row["disciplines"] or [])
        nl = set(row.get("_nirf_lists", ()))
        # dental, AYUSH, nursing and allied colleges file under NIRF's Medical
        # discipline too: that filing is their own UG programme
        medical_like = disc & {"Dental", "AYUSH", "Nursing", "Paramedical"}
        others = (["Engineering"] if "Engineering" in disc else []) \
            + (["Law"] if "Law" in disc else []) \
            + (["College"] if disc & {"Arts", "Science", "Commerce"} or "College" in nl else [])
        headline = {"Engineering": "Engineering", "Medical": "Medical", "Dental": "Medical",
                    "Law": "Law", "College": "College"}.get((row.get("nirf") or {}).get("category"))
        # The placement must be about the card's own subject. A university
        # that runs a medical college files that college's MBBS outcomes
        # under its own NIRF id (KIIT's KIMS, SOA's IMS & SUM): an
        # engineering university's card showed MBBS salaries. MBBS figures
        # go only on a card that is medical: ranked in Medical / Dental, a
        # dental, AYUSH or nursing college, or one with no engineering, law
        # or degree-college filing to show and no other subject's rank (a
        # medical deemed university; not Jamia Hamdard, Pharmacy #1, whose
        # MBBS college is HIMSR)
        medical = ["Medical"] if ("NEET-UG" in row["entrance_exams"] or "Medical" in nl
                                  or medical_like) else []
        subject_list = (row.get("nirf") or {}).get("category") in (
            "Engineering", "Pharmacy", "Architecture", "Architecture and Planning", "Agriculture",
            "Law", "Management", "College")
        if medical and not (medical_like or headline == "Medical" or not (others or subject_list)):
            medical = []
        want = medical + others
        # the list the card is ranked in first (Law #14 is a law card's)
        if headline in want:
            want.remove(headline)
            want.insert(0, headline)
        code = _nirf_code(row)
        hit = next((d for d in want if (code, d) in pl_by), None)
        if hit is None or not same_place(row):
            continue
        x = pl_by[(code, hit)].iloc[0]
        grad, placed, higher = int(x.graduated_on_time), num(x.students_placed), num(x.higher_studies_selected)
        row["placement"] = {
            "median_salary": int(x.median_salary),
            "percentage_placed": round(placed / grad * 100, 1) if placed is not None else None,
            "percentage_with_outcome": (round(min(100.0, (placed + higher) / grad * 100), 1)
                                        if placed is not None and higher is not None else None),
            "students_placed": placed, "higher_studies_selected": higher,
            "first_year_intake": num(x.first_year_intake), "includes_dual_degree": False,
            "academic_year": x.academic_year, "ranking_year": int(x.ranking_year),
            # a homoeopathy or physiotherapy college's Medical filing is its
            # own UG, not MBBS (and see relabel_non_mbbs_placement)
            "source": ("NIRF Medical, UG 5-year" if hit == "Medical" and medical_like
                       and not any(p.get("degree") == "MBBS" for p in row["programs"]["list"])
                       else label[hit]),
            "is_branch_specific": False,
        }
        row.setdefault("data_sources", {})["placement"] = f"NIRF {int(x.ranking_year)} (AY {x.academic_year})"
        got[hit] += 1
    print(f"  placement by AISHE id: {dict(got)}")


def relabel_non_mbbs_placement(rows):
    """After the curated programmes: a NIRF Medical UG filing on a card whose
    programme list has no MBBS is that institute's own 5-year UG, not MBBS
    (NIMHANS lists nursing and allied B.Sc. only)."""
    n = 0
    for r in rows:
        pl = r.get("placement")
        if (pl and pl.get("source") == "NIRF Medical, MBBS (UG 5-year)" and r["programs"]["list"]
                and not any(p.get("degree") == "MBBS" for p in r["programs"]["list"])):
            pl["source"] = "NIRF Medical, UG 5-year"
            n += 1
    print(f"  NIRF Medical placement on a card with no MBBS, relabelled UG 5-year: {n}")


ACPMEC_COURSES = {
    # course_code: (programme name, years, degree, discipline, career_id)
    "BDS": ("Bachelor of Dental Surgery (BDS)", 5, "BDS", "Dental", "dentistry"),
    "BAMS": ("Ayurveda (BAMS)", 5, "BAMS", "AYUSH", "ayurveda"),
    "BHMS": ("Homoeopathy (BHMS)", 5, "BHMS", "AYUSH", "homeopathy"),
    "BNYS": ("Naturopathy and Yoga (BNYS)", 5, "BNYS", "AYUSH", "naturopathy"),
    "BSC_NURSING": ("B.Sc. Nursing", 4, "B.Sc.", "Nursing", "nursing"),
    "BPT": ("Physiotherapy (BPT)", 4, "BPT", "Paramedical", "physiotherapy"),
    "BO": ("Optometry (B.Optom)", 4, "B.Optom", "Paramedical", "ophthalmology-and-optometry"),
    "BOT": ("Occupational Therapy (BOT)", 4, "BOT", "Paramedical", "occupational-therapy"),
    "BOP": ("Prosthetics and Orthotics (BPO)", 4, "BPO", "Paramedical", "prosthetics-and-orthotics"),
    "BASLP": ("Audiology and Speech-Language Pathology (BASLP)", 4, "BASLP", "Paramedical", "audiology"),
}
ACPMEC_OWNERSHIP = {"Government": "Public", "Government-aided": "Government-aided",
                    "Self-financed": "Private"}


# ── JAC Delhi (DTU, NSUT, IGDTUW, IIIT Delhi, DSEU) ───────────────────────
# JAC Delhi fills five Delhi universities' B.Tech seats on the JEE Main CRL
# rank (external_data_sources.jacdelhi_fact_cutoffs, the predictor's source
# too: scripts/build_jacdelhi_2026.py). A card shows the latest year's
# Outside Delhi number, the one open to a student from any state: the plain
# General pool (no women's, PwD, defence or pooled seat), loosest over the
# rounds. B.Arch rides JEE Main Paper 2 (labelled). IIIT-Delhi admits on its
# own merit list (JEE percentile plus bonus points); the JEE rank JAC prints
# for it is "for reference", so it is labelled so and kept out of Compare's
# and Plans' JEE ranks (rank_scale). NSUT's East / West campus and DSEU's
# campus seats are separate seats and name their campus. Each university is
# keyed by its AISHE code, so the predictor's rows ("College ID") and the
# card are the same college.
JAC_DELHI_AISHE = {
    "DTU": ("U-0098", "Delhi Technological University (DTU)"),
    "NSUT": ("U-1056", "Netaji Subhas University of Technology (NSUT)"),
    "IIIT-Delhi": ("U-0105", "Indraprastha Institute of Information Technology Delhi (IIIT Delhi)"),
    "IGDTUW": ("U-0685", "Indira Gandhi Delhi Technical University for Women (IGDTUW)"),
    "DSEU": ("U-1146", "Delhi Skill and Entrepreneurship University (DSEU)"),
}
IIITD_REFERENCE = "JEE rank for reference only"


def build_jacdelhi_rows(client, careers_by_branch):
    from google.cloud import bigquery
    jac = client.query(f"""
    SELECT year, institute_short, campus, programme, degree, rank_basis,
           MAX(closing_rank) AS closing_rank
    FROM `{D}.jacdelhi_fact_cutoffs`
    WHERE year = (SELECT MAX(year) FROM `{D}.jacdelhi_fact_cutoffs`)
      AND quota = 'Outside Delhi' AND base_category = 'GEN' AND sub_category IS NULL
      AND NOT pooled AND closing_rank IS NOT NULL
      AND (iiitd_list IS NULL OR iiitd_list = 'Without Bonus')
    GROUP BY 1, 2, 3, 4, 5, 6""").to_dataframe()
    assert set(jac.institute_short) == set(JAC_DELHI_AISHE), set(jac.institute_short) ^ set(JAC_DELHI_AISHE)
    year = int(jac.year.max())
    careers_jac = career_lookup("JAC-Delhi")
    codes = sorted(c for c, _ in JAC_DELHI_AISHE.values())
    a = client.query(f"""
    SELECT aishe_code, name, district, website, year_of_establishment AS est,
           university_type AS kind
    FROM `{D}.aishe_dim_universities`
    WHERE aishe_code IN UNNEST(@codes)""", job_config=bigquery.QueryJobConfig(
        query_parameters=[bigquery.ArrayQueryParameter("codes", "STRING", codes)])).to_dataframe()
    info = {r.aishe_code: r for r in a.itertuples()}
    out = []
    for short, (code, inst) in JAC_DELHI_AISHE.items():
        lst = []
        for x in jac[jac.institute_short == short].itertuples():
            prog = str(x.programme)
            campus = x.campus if isinstance(x.campus, str) else None
            arch = x.rank_basis == "JEE Main Paper 2"
            branch = "Architecture (B.Arch)" if arch else prog
            if campus and campus != "Main Campus":
                branch += f" ({campus})"
            p = {
                "branch": branch,
                "years": 5 if arch or x.degree == "B.Tech + MBA" else 4,
                "degree": "B.Arch" if arch else "B.Tech",
                "indicative_closing_rank": int(x.closing_rank),
                "indicative_opening_rank": None,
                "career_id": careers_jac.get(prog) or careers_by_branch.get(prog),
            }
            if arch:
                p["rank_label"] = "JEE Main Paper 2"
                p["rank_scale"] = "JEE Main Paper 2 CRL"
            if short == "IIIT-Delhi":
                p["rank_label"] = IIITD_REFERENCE
                p["rank_scale"] = IIITD_REFERENCE
            lst.append(p)
        lst.sort(key=lambda z: (z["indicative_closing_rank"] is None,
                                z["indicative_closing_rank"] or 0, z["branch"]))
        i = info.get(code)
        assert i is not None, f"JAC Delhi: no AISHE record {code}"
        name = re.sub(r"\s*\([^)]*\)$", "", inst).strip()
        try:
            est = int(float(i.est))
        except (TypeError, ValueError):
            est = None
        src = f"JAC Delhi {year}"
        note = ("Indicative open-category JEE Main CRL closing rank, Outside Delhi seats "
                "(B.Arch: Paper 2 rank).")
        if short == "IIIT-Delhi":
            note = ("IIIT-Delhi admits on its own merit list (JEE Main percentile plus bonus "
                    "points); the JEE Main CRL JAC Delhi prints at its cut-off, Outside Delhi "
                    "seats, is for reference only.")
        out.append({
            "college_id": code, "aishe_code": code, "name": name, "display_name": name,
            "state": "Delhi", "state_is_inferred": False,
            "district": (str(i.district).strip().title() if i.district else None),
            "kind": i.kind or "State Public University",
            "management": "Government", "ownership": "Public",
            "disciplines": ["Architecture", "Engineering"] if any(p["degree"] == "B.Arch" for p in lst) else ["Engineering"],
            "year_established": est if est and 1800 <= est <= 2026 else None,
            "website": (str(i.website).strip().rstrip("/") if i.website
                        and str(i.website).strip() not in ("-", "NA") else None),
            "university": None, "entrance_exams": ["JEE Main"],
            # IIIT-Delhi's seats go by its own merit list: no JAC Delhi
            # predictor link (components/CollegeView.js)
            "counselling": ("JAC Delhi (own merit list)" if short == "IIIT-Delhi"
                            else "JAC Delhi"),
            "programs": {"count": len(lst), "degrees": sorted({p["degree"] for p in lst}),
                         "list": lst, "source": src, "rank_note": note},
            "nirf": None, "ug_gender": None, "fees": None, "placement": None,
            "naac": {"grade": None, "cgpa": None, "cycle": None, "not_applicable_reason": None},
            "data_sources": {"identity": "AISHE 2024-25", "programs": src, "ranking": None,
                             "placement": None, "accreditation": None},
            "aka": [inst],
        })
    print(f"  JAC Delhi: {len(out)} colleges, {sum(x['programs']['count'] for x in out)} programmes ({year})")
    return out


def build_acpmec_rows(client):
    df = client.query(f"""
    SELECT * FROM `{D}.acpmec_dim_institutes`""").to_dataframe()
    assert set(df.course_code) <= set(ACPMEC_COURSES), set(df.course_code) - set(ACPMEC_COURSES)

    # nursing & allied names run into their address with no comma ("...
    # INSTITUTE OF NURSING At - Rampura Tal - Vijapur Dist - Mehsana"); a
    # comma before the first address word keeps the name a name (AISHE
    # matching compares the part before the first comma)
    address = re.compile(r"\s+(?=(?:at(?:\s|[-.:&])"
                         r"|ta\.|tal\b|taluka\b|dist?\b|dis[.:]|near\b|nr\.|opp\.?\b|pin\b|po\.|p\.o\."
                         r"|survey\s+no|plot\s+no|s\.\s*no\.|behind\b|b/h\b"
                         r"|-?\s*\d{6}\b))", re.I)

    def display(n):
        # "Govt Akhandanand Ayurved College, Ahmedabad (Current Address: ...)"
        n = re.sub(r"\s*\(current address[^)]*\)\s*", " ", str(n), flags=re.I)
        n = re.sub(r"\s{2,}", " ", n).strip()
        # "ABAD" is the lists' shorthand for Ahmedabad
        n = re.sub(r"\babad\b", "Ahmedabad", n, flags=re.I)
        head = n.split(",", 1)[0]
        m = address.search(head)
        if m and len(head[:m.start()].split()) >= 3:
            n = head[:m.start()].rstrip(" -,") + ", " + n[m.end():].lstrip(" -,")
        return re.sub(r"\s+,", ",", n).strip().rstrip(".-, ").strip()

    def short(n):
        """the name without the address the list printed after it (shown on
        the card; the full text stays searchable)"""
        head = n.split(",", 1)[0]
        m = address.search(head)
        return head[:m.start()].rstrip(" -,.") if m and len(head[:m.start()].split()) >= 3 else None

    df["display"] = df.institute_name.map(display)
    df["key"] = df.display.map(lambda t: _mnorm(t)[:60])
    out = []
    for key, g in df.groupby("key", sort=True):
        g = g.sort_values("course_code")
        lst, discs = [], []
        for x in g.itertuples():
            branch, years, degree, disc, career = ACPMEC_COURSES[x.course_code]
            lst.append({"branch": branch, "years": years, "degree": degree,
                        "indicative_closing_rank": None, "indicative_opening_rank": None,
                        "seats": None if pd.isna(x.intake) else int(x.intake),
                        "career_id": career})
            if disc not in discs:
                discs.append(disc)
        first = g.iloc[0]
        owners = {ACPMEC_OWNERSHIP[o] for o in g.ownership}
        ug_med = (g.committee == "ug_medical").any()
        name = first.display
        n0 = re.sub(r"\babad\b", "Ahmedabad", re.sub(r"\s{2,}", " ", str(first.institute_name)), flags=re.I)
        short_name = short(n0)
        # one BDS college in Gujarat's counselling is in Daman
        state = ("Dadra and Nagar Haveli and Daman and Diu"
                 if re.search(r"\bDaman\b", name) else "Gujarat")
        unis = sorted({u for u in g.affiliated_university if isinstance(u, str) and u})
        src = f"ACPMEC {first.academic_year}"
        out.append({
            "college_id": f"acpmec:{key}",
            "aishe_code": None, "name": name, "display_name": name,
            "state": state, "state_is_inferred": False, "district": None,
            "kind": None, "management": ", ".join(sorted(set(g.inst_type_raw))),
            "ownership": owners.pop() if len(owners) == 1 else None,
            "disciplines": discs[:4], "year_established": None, "website": None,
            "university": unis[0] if len(unis) == 1 else None,
            "entrance_exams": ["NEET-UG"] if ug_med else [],
            # nursing & allied admit on Class 12 merit, no exam: the tab's
            # entrance-test filter offers that as its own choice
            "class12_merit": bool((g.committee == "nursing_allied").any()),
            # the committee's own keys for this card's courses (nursing &
            # allied: 4-digit code; BDS/BAMS/BHMS: label), so the ACPMEC
            # predictor rows link to it without matching names
            "committee_ids": sorted(f"{x.course_code}:{x.inst_code if isinstance(x.inst_code, str) else x.inst_label}"
                                    for x in g.itertuples()),
            "counselling": "ACPMEC (Gujarat)",
            "programs": {"count": len(lst), "degrees": sorted({p["degree"] for p in lst}),
                         "list": lst, "source": src,
                         "rank_note": "Annual intake from the admission committee's list."},
            "nirf": None, "ug_gender": None, "fees": None, "placement": None,
            "naac": {"grade": None, "cgpa": None, "cycle": None, "not_applicable_reason": None},
            "data_sources": {"identity": src, "programs": src, "ranking": None,
                             "placement": None, "accreditation": None},
        })
        if short_name and short_name != name:
            out[-1]["_short_name"] = short_name
    print(f"  ACPMEC: {len(df)} course rows -> {len(out)} cards "
          f"({sum(1 for r in out if len(r['programs']['list']) > 1)} with several courses)")

    return out


# ── IIMs (21 Indian Institutes of Management) ──────────────────────────────
# No counselling table names the IIMs, so they are cards of their own,
# pinned here: identity from AISHE (the IIMs are universities there, U-1000
# to U-1019 and U-1283), NIRF's Management list, the MBA's placement (NIRF
# Management, PG 2-year), and the programmes each IIM's own admission pages
# state (futures-data/ipm/raw and cat/raw, MANIFEST.csv gives the URLs).
#
# NIRF files the IIMs under their OLD AISHE codes (S-8890 for Ahmedabad, not
# U-1016), so the NIRF suffix is pinned beside the AISHE code. IIM Mumbai
# was NITIE until 2023: NIRF ranks it under the same code throughout.
#
# Admission numbers are never closing ranks. The MBA carries the minimum CAT
# percentile an IIM will consider for its interview shortlist
# (cat_fact_cutoffs); the IPM / BMS rows carry the threshold each IIM
# published (ipm_fact_cutoffs), in its own unit, said in words.
#
# Futures is for Class 11-12 students: the after-Class-12 programmes lead a
# card. The MBA (after a degree) is a `postgrad` programme row, its NIRF
# placement is `mba_placement`, not `placement`, so no MBA salary reaches
# the college list's salary column and sorts, compare or the predictor; the
# card shows both in a lower-key "Later: MBA" part. The 9 IIMs with no
# after-Class-12 programme carry ug_route False: the list puts them last.
IIM_PINS = [
    # card name, AISHE code, NIRF id suffix, cat_fact_cutoffs code, short names
    ("Indian Institute of Management Ahmedabad", "U-1016", "S-8890", "iima", ["IIM Ahmedabad", "IIMA"]),
    ("Indian Institute of Management Bangalore", "U-1014", "S-8903", "iimb", ["IIM Bangalore", "IIMB"]),
    ("Indian Institute of Management Calcutta", "U-1019", "S-8972", "iimc", ["IIM Calcutta", "IIMC"]),
    ("Indian Institute of Management Lucknow", "U-1008", "S-8959", "iiml", ["IIM Lucknow", "IIML"]),
    ("Indian Institute of Management Kozhikode", "U-1013", "S-8909", "iimk", ["IIM Kozhikode", "IIMK"]),
    ("Indian Institute of Management Indore", "U-1012", "S-8918", "iimidr", ["IIM Indore"]),
    ("Indian Institute of Management Shillong", "U-1011", "S-8937", "iimshillong", ["IIM Shillong"]),
    ("Indian Institute of Management Rohtak", "U-1015", "S-8895", "iimrohtak", ["IIM Rohtak"]),
    ("Indian Institute of Management Ranchi", "U-1003", "S-8904", "iimranchi", ["IIM Ranchi"]),
    ("Indian Institute of Management Raipur", "U-1017", "S-8868", "iimraipur", ["IIM Raipur"]),
    ("Indian Institute of Management Tiruchirappalli", "U-1000", "S-8948", "iimtrichy", ["IIM Tiruchirappalli", "IIM Trichy"]),
    ("Indian Institute of Management Udaipur", "U-1010", "S-8942", "iimu", ["IIM Udaipur"]),
    ("Indian Institute of Management Kashipur", "U-1009", "S-8967", "iimkashipur", ["IIM Kashipur"]),
    ("Indian Institute of Management Nagpur", "U-1018", "S-15962", "iimnagpur", ["IIM Nagpur"]),
    ("Indian Institute of Management Visakhapatnam", "U-1007", "U-1007", "iimv", ["IIM Visakhapatnam", "IIM Vizag"]),
    ("Indian Institute of Management Bodh Gaya", "U-1006", "U-1006", "iimbg", ["IIM Bodh Gaya"]),
    ("Indian Institute of Management Amritsar", "U-1001", "S-16881", "iimamritsar", ["IIM Amritsar"]),
    ("Indian Institute of Management Sambalpur", "U-1002", "S-6", "iimsambalpur", ["IIM Sambalpur"]),
    ("Indian Institute of Management Sirmaur", "U-1005", "S-15911", "iimsirmaur", ["IIM Sirmaur"]),
    ("Indian Institute of Management Jammu", "U-1004", "U-1004", "iimj", ["IIM Jammu"]),
    ("Indian Institute of Management Mumbai", "U-1283", "S-8931", "iimmumbai", ["IIM Mumbai", "NITIE Mumbai"]),
]

_BIZ = "business-administration-bba-mba"
# the 2027-31 batch's admission procedure (IIMB, Oct 2026)
_IIMB_HOW = ("Needs Maths in Class 11 and 12. Interview shortlist on the test and Class 10 "
             "marks; final: 40% test + 40% interview + 20% Class 10 marks")
_IIMB_URL = "https://ug.iimb.ac.in/wp-content/uploads/2026/10/UG-Admissions-Process_2026.pdf"
# Programmes after Class 12, as each IIM's own page or policy states them
# (name, degree, years, the test it admits on, career, official URL, and
# `how`: selection in brief, from that page, where it publishes no number).
# `ipm` names the ipm_fact_cutoffs institute whose published threshold the
# row shows. Not here: IIM Rohtak's Integrated Programme in Law (a law
# degree), IIM Sirmaur's online BMS.
IIM_UG = {
    "IIM Indore": [dict(branch="Integrated Programme in Management (IPM)",
                        degree="BA (Foundations of Management) + MBA", years=5,
                        exam="IPMAT Indore", career=_BIZ, ipm="IIM Indore",
                        url="https://iimidr.ac.in/programmes/academic-programmes/five-year-integrated-programme-in-management-ipm/")],
    "IIM Rohtak": [dict(branch="Integrated Programme in Management (IPM)", degree="BBA + MBA",
                        years=5, exam="IPMAT Rohtak", career=_BIZ, ipm="IIM Rohtak",
                        url="https://www.iimrohtak.ac.in/ipm-admission.php")],
    "IIM Ranchi": [dict(branch="Integrated Programme in Management (IPM)", degree="BBA + MBA",
                        years=5, exam="IPMAT Indore", career=_BIZ, ipm="IIM Ranchi",
                        url="https://iimranchi.ac.in/ipm/")],
    "IIM Shillong": [dict(branch="Integrated Program in Management (IPM)", degree="IPM",
                          years=5, exam="IPMAT Indore", career=_BIZ,
                          url="https://www.iimshillong.ac.in/ipm/admission-process")],
    "IIM Amritsar": [dict(branch="Integrated Program in Management (IPM)", degree="MBA (dual degree)",
                          years=5, exam="IPMAT Indore", career=_BIZ,
                          url="https://iimamritsar.ac.in/academics/ipm/about-program")],
    "IIM Bodh Gaya": [dict(branch="Integrated Programme in Management (IPM)", degree="BBA + MBA",
                           years=5, exam="JIPMAT", career=_BIZ, ipm="IIM Bodh Gaya",
                           url="https://iimbg.ac.in/programs/ipm/")],
    "IIM Jammu": [dict(branch="Integrated Program in Management (IPM)", degree="BBA + MBA",
                       years=5, exam="JIPMAT", career=_BIZ,
                       url="https://www.iimj.ac.in/programs/ipm/IPM_at_a_glance.php"),
                  dict(branch="BBA (Hons.), Leh campus", degree="BBA (Hons.)", years=4,
                       exam="JIPMAT, CUET (UG) or JEE Main", exams=["JIPMAT", "CUET (UG)", "JEE Main"],
                       how="Merit: 65% test percentile, 15% Class 10, 15% Class 12, 5% gender diversity",
                       career=_BIZ, url="https://www.iimj.ac.in/programs/bba/bba-admission-policy.php")],
    "IIM Sambalpur": [dict(branch="B.S. in Data Science & Artificial Intelligence", degree="B.S.",
                           years=4, exam="JEE Main", career="artificial-intelligence-and-data-science",
                           how="Interview shortlist on the JEE Main score. Needs Maths in Class 10 and 12, "
                               "and 60% in Class 10 and 12 (55% for reserved categories)",
                           url="https://iimsambalpur.ac.in/programmes/bs-data-science-ai"),
                      dict(branch="B.S. in Management and Public Policy", degree="B.S.",
                           years=4, exam="IPMAT Indore", career=_BIZ,
                           how="Interview shortlist on the IPMAT (IIM Indore) score. Needs 60% in "
                               "Class 10 and 12 (55% for reserved categories)",
                           url="https://iimsambalpur.ac.in/programmes/bs-management-public-policy")],
    "IIM Mumbai": [dict(branch="BS in Digital Science and Business Management", degree="BS",
                        years=4, exam="JEE Main", career=_BIZ,
                        how="Admission only through JEE Main Paper 1",
                        url="https://iimmumbai.ac.in/ug-application-procedure")],
    "IIM Kozhikode": [dict(branch="Bachelor of Management Studies (BMS)", degree="BMS", years=4,
                           exam="IIMK BMS Aptitude Test", career=_BIZ,
                           how="Needs 60% in Class 12, any stream. Interview shortlist: 65% test "
                               "percentile + 35% Class 10 marks",
                           url="https://iimk.ac.in/uploads/programsmenu/BMS-03%20admission%20policy_27-31_20261125051138.pdf")],
    "IIM Bangalore": [dict(branch="B.Sc. (Hons) in Economics", degree="B.Sc. (Hons)", years=4,
                           exam="IIMB UG Admissions Test", career="economics", how=_IIMB_HOW,
                           url=_IIMB_URL),
                      dict(branch="B.Sc. (Hons) in Data Science", degree="B.Sc. (Hons)", years=4,
                           exam="IIMB UG Admissions Test", career="artificial-intelligence-and-data-science",
                           how=_IIMB_HOW,
                           url=_IIMB_URL)],
    "IIM Sirmaur": [dict(branch="Bachelors in Management Studies (BMS)", degree="BMS", years=4,
                         exam="IPMAT Indore", career=_BIZ, ipm="IIM Sirmaur",
                         url="https://admissions.iimsirmaur.ac.in/bms-admissions-policy-2026")],
}
# the IPM cut-off rows whose score is the IIM's own weighted sum of the
# IPMAT Indore section marks (ipm_fact_cutoffs notes)
_IPM_WEIGHTED = {
    "IIM Ranchi": "IIM Ranchi's own score: half of Quant (MCQ + short answer) plus half of Verbal raw marks",
    "IIM Sirmaur": "IIM Sirmaur's own score: 25% Quant MCQ + 25% Quant short answer + 50% Verbal raw marks",
}


def _ipm_note(inst, g):
    """The General-category threshold an IIM published for its IPM / BMS,
    in its own unit, or None. Never a closing rank: Indore and Rohtak
    publish interview-shortlist minimums, Bodh Gaya its offer lists."""
    g = g[(g.category == "GEN") & g.pool.isin(["all", "gender_neutral"])]
    if g.empty:
        return None, None
    year = int(g.year.max())
    g = g[g.year == year]
    src = g.source_url.iloc[0]
    val = lambda df: int(df.min_marks.iloc[0]) if len(df) and df.min_marks.iloc[0] == df.min_marks.iloc[0] else None
    if inst == "IIM Indore":
        s = g[(g.stage == "pi_eligible_pool") & (g.score_type == "raw_marks")].set_index("section").min_marks
        assert {"quant_sa", "quant_mcq", "verbal"} <= set(s.index), inst
        return (f"IPMAT Indore {year}, General: to reach the interview, at least "
                f"{int(s.quant_mcq)} in Quant MCQ, {int(s.quant_sa)} in Quant short answer and "
                f"{int(s.verbal)} in Verbal (raw marks)", src)
    if inst == "IIM Rohtak":
        r = g[(g.stage == "pi_shortlist") & (g.section == "overall") & (g.score_type == "raw_marks")]
        assert len(r) == 1 and int(r.out_of.iloc[0]) == 480, inst
        return (f"IPMAT Rohtak {year}, General: {val(r)} of 480 marks to be shortlisted "
                f"for the interview", src)
    if inst == "IIM Bodh Gaya":
        tot = g[(g.section == "overall") & (g.score_type == "raw_marks")]
        offer = tot[tot.stage == "type_i_offer"]
        wait = tot[tot.stage == "type_ii_waitlist"]
        if not len(offer):
            return None, None
        assert int(offer.out_of.iloc[0]) == 400, inst
        note = f"JIPMAT {year}, General: first-list offers from {val(offer)} of 400"
        if len(wait) and val(wait) is not None:
            note += f"; waitlist from {val(wait)}"
        return note, src
    if inst in _IPM_WEIGHTED:
        r = g[(g.stage == "pi_shortlist") & (g.score_type == "weighted_raw_marks")]
        assert len(r) == 1, inst
        return (f"IPMAT Indore {year}, General: {val(r)} to be shortlisted for the interview "
                f"({_IPM_WEIGHTED[inst]})", src)
    raise SystemExit(f"ipm_fact_cutoffs: no rule to word {inst}'s cut-off")


def _pct(v):
    return f"{v:g}"


def _cat_note(r):
    """One CAT row in words: the minimums to be CONSIDERED for interview."""
    secs = [r.varc_min_pct, r.dilr_min_pct, r.qa_min_pct]
    have = [s for s in secs if s == s and s is not None]
    parts = []
    if r.overall_min_pct == r.overall_min_pct and r.overall_min_pct is not None:
        parts.append(f"{_pct(r.overall_min_pct)} overall")
    if have and len(set(have)) == 1 and len(have) == 3:
        parts.append(f"{_pct(have[0])} in each section")
    elif have:
        parts.append(", ".join(f"{lab} {_pct(s)}" for lab, s in zip(("VARC", "DILR", "QA"), secs)
                               if s == s and s is not None))
    # a gender-wise table (CAP 2026): the men's row, which is the higher
    who = "General" if r.gender_pool == "all" else "General, men"
    via = f", {r.process} joint process" if r.process in ("CAP", "JAP") else ""
    return (f"Minimum CAT percentile to be considered for interview ({who}, "
            f"{r.admission_cycle} batch{via}): {'; '.join(parts)}. Not a cut-off for admission.")


def build_iim_rows(client):
    codes = [p[1] for p in IIM_PINS]
    sufs = [p[2] for p in IIM_PINS]
    sql_in = lambda xs: ", ".join(f"'{x}'" for x in xs)
    ident = client.query(f"""
    SELECT aishe_code, ANY_VALUE(state) AS state, ANY_VALUE(district) AS district,
           ANY_VALUE(website) AS website, ANY_VALUE(year_of_establishment) AS est,
           ANY_VALUE(university_type) AS kind
    FROM `{D}.aishe_dim_universities` WHERE aishe_code IN ({sql_in(codes)})
    GROUP BY 1""").to_dataframe()
    ident = {r.aishe_code: r for r in ident.itertuples()}
    missing = set(codes) - set(ident)
    assert not missing, f"IIMs missing from aishe_dim_universities: {missing}"

    nirf = client.query(f"""
    SELECT REGEXP_EXTRACT(institute_id, r'-([A-Z]-[0-9]+)$') AS suf, ranking_year,
           ANY_VALUE(nirf_rank) AS nirf_rank, ANY_VALUE(overall_score) AS overall_score
    FROM `{D}.nirf_fact_rankings`
    WHERE ranking_category = 'Management' AND nirf_rank IS NOT NULL
      AND STARTS_WITH(institute_id, 'IR-M-')
      AND REGEXP_EXTRACT(institute_id, r'-([A-Z]-[0-9]+)$') IN ({sql_in(sufs)})
    GROUP BY 1, 2""").to_dataframe()
    place = client.query(f"""
    SELECT REGEXP_EXTRACT(institute_id, r'-([A-Z]-[0-9]+)$') AS suf, edition_year,
           graduating_academic_year, first_year_intake, graduated_on_time,
           students_placed, higher_studies_selected, median_salary
    FROM `{D}.nirf_fact_dcs_placements`
    WHERE discipline = 'Management' AND program_level = 'PG-2Y' AND NOT superseded
      AND median_salary > 0 AND graduated_on_time > 0
      AND REGEXP_EXTRACT(institute_id, r'-([A-Z]-[0-9]+)$') IN ({sql_in(sufs)})
    QUALIFY ROW_NUMBER() OVER (PARTITION BY institute_id
                               ORDER BY graduating_academic_year DESC, edition_year DESC) = 1
    """).to_dataframe()
    place = {r.suf: r for r in place.itertuples()}
    ipm = client.query(f"SELECT * FROM `{D}.ipm_fact_cutoffs`").to_dataframe()

    # CAT: General, not PwD, the default seat pool, the flagship MBA; an
    # IIM's own rows first, its CAP / JAP table for a cycle it has none
    # (JAP's step-1 registration table is not the shortlist). The latest
    # cycle each IIM has.
    cat = client.query(f"""
    SELECT * FROM `{D}.cat_fact_cutoffs`
    WHERE category = 'GEN' AND NOT pwd AND sub_pool IS NULL
      AND gender_pool IN ('all', 'male') AND programme = 'MBA' AND process != 'SAP'
      AND NOT (institute_code = 'jap' AND stage = 'first_screen')""").to_dataframe()
    cat_by_code = {}
    for code in {p[3] for p in IIM_PINS}:
        own = cat[cat.institute_code == code]
        joint = cat[cat.institute_code.isin(["cap", "jap"])
                    & cat.joint_members.fillna("").str.split(",").apply(lambda m: code in m)]
        joint = joint[~joint.admission_cycle.isin(set(own.admission_cycle))]
        both = pd.concat([own, joint])
        if both.empty:
            continue
        latest = both[both.admission_cycle == both.admission_cycle.max()]
        # 'all' over 'male' where a table has both
        latest = latest.sort_values("gender_pool")
        assert latest.gender_pool.iloc[0] in ("all", "male"), code
        cat_by_code[code] = latest.iloc[0]

    out = []
    for name, aishe, suf, cat_code, aka in IIM_PINS:
        short = aka[0]
        a = ident[aishe]
        lst = []
        exams = []
        for p in IIM_UG.get(short, []):
            note, src = (_ipm_note(p["ipm"], ipm[ipm.institute_name == p["ipm"]])
                         if p.get("ipm") else (None, None))
            # no published number: how selection works, as the IIM states it
            note = note or p.get("how")
            lst.append({"branch": p["branch"], "years": p["years"], "degree": p["degree"],
                        "indicative_closing_rank": None, "indicative_opening_rank": None,
                        "admission": p["exam"], "admission_note": note,
                        "admission_source": src or p["url"], "career_id": p["career"]})
            for e in p.get("exams", [p["exam"]]):
                if e not in exams:
                    exams.append(e)
        c = cat_by_code.get(cat_code)
        lst.append({"branch": "MBA (Post Graduate Programme)", "years": 2, "degree": "MBA",
                    "postgrad": True,
                    "indicative_closing_rank": None, "indicative_opening_rank": None,
                    "admission": "CAT, after a bachelor's degree",
                    # HOOK: no cat_fact_cutoffs row -> the exam alone
                    "admission_note": _cat_note(c) if c is not None else None,
                    "admission_source": c.source_url if c is not None else None,
                    "career_id": _BIZ})

        g = nirf[nirf.suf == suf].sort_values("ranking_year", ascending=False)
        nirf_block = None
        if len(g):
            top = g.iloc[0]
            sc = lambda v: round(float(v), 2) if v == v else None
            nirf_block = {"category": "Management", "rank": int(top.nirf_rank),
                          "score": sc(top.overall_score), "ranking_year": int(top.ranking_year),
                          "rank_history": [{"year": int(x.ranking_year), "rank": int(x.nirf_rank),
                                            "score": sc(x.overall_score)} for x in g.head(6).itertuples()]}
        pl = None
        pr = place.get(suf)
        if pr is not None:
            grad, placed, higher = int(pr.graduated_on_time), int(pr.students_placed), int(pr.higher_studies_selected)
            pl = {"median_salary": int(pr.median_salary),
                  "percentage_placed": round(placed / grad * 100, 1),
                  "percentage_with_outcome": round(min(100.0, (placed + higher) / grad * 100), 1),
                  "students_placed": placed, "higher_studies_selected": higher,
                  # the MBA's first-year intake: MBA seats, not a Class 12 student's
                  "first_year_intake": int(pr.first_year_intake) if pr.first_year_intake == pr.first_year_intake else None,
                  "includes_dual_degree": False,
                  "academic_year": pr.graduating_academic_year, "ranking_year": int(pr.edition_year),
                  "source": "NIRF Management, PG 2-year (MBA/PGDM)", "is_branch_specific": False}
        est = a.est
        out.append({
            "college_id": "iim:" + short.removeprefix("IIM ").lower().replace(" ", "-"),
            "aishe_code": aishe, "name": name, "display_name": name,
            "state": a.state, "state_is_inferred": False, "district": a.district,
            "kind": a.kind, "management": None, "ownership": "Public",
            "disciplines": ["Management"],
            "year_established": int(est) if est == est and est is not None and str(est).isdigit() else None,
            "website": a.website, "university": None,
            # the after-Class-12 tests (CAT sits in the MBA row)
            "entrance_exams": exams,
            "ug_route": bool(IIM_UG.get(short)),
            # no predictor runs IIM admissions (CollegeView hides its link)
            "counselling": "IIM admissions",
            "programs": {"count": len(lst), "degrees": sorted({p["degree"] for p in lst}), "list": lst,
                         "source": "Each IIM's admission pages (2026); cut-offs from cat_fact_cutoffs and ipm_fact_cutoffs",
                         "branch_label": "Programme",
                         "rank_note": "No closing ranks: the IIMs publish minimum scores to be considered "
                                      "for interview (and Bodh Gaya its offer lists), not the last rank admitted."},
            "nirf": nirf_block, "ug_gender": None, "fees": None,
            # no placement for an after-Class-12 programme: the MBA's sits apart
            "placement": None, "mba_placement": pl,
            "naac": {"grade": None, "cgpa": None, "cycle": None, "not_applicable_reason": None},
            "data_sources": {"identity": "AISHE", "programs": "IIM admission pages and policies",
                             "ranking": f"NIRF {nirf_block['ranking_year']} (Management)" if nirf_block else None,
                             "placement": (f"NIRF {pl['ranking_year']} (AY {pl['academic_year']}, MBA)"
                                           if pl else None),
                             "accreditation": None},
            "aka": aka,
        })
    print(f"  IIM cards {len(out)}: NIRF {sum(1 for r in out if r['nirf'])}, "
          f"MBA placement {sum(1 for r in out if r['mba_placement'])}, "
          f"CAT minimums {sum(1 for r in out if r['programs']['list'][-1]['admission_note'])}, "
          f"no after-Class-12 route {sum(1 for r in out if not r['ug_route'])}, "
          f"after-Class-12 programmes {sum(len(IIM_UG.get(r['aka'][0], [])) for r in out)}")
    return out


# AISHE-listed websites whose domain has lapsed and now serves something
# else (checked by hand). The card shows no link rather than a bad one.
DEAD_WEBSITES = {
    "sgclaw.in",  # Sikkim Govt Law College: a gambling page since 2026
    "cuiet.info",  # Calicut University's engineering institute: casino spam since 2026
}
# AISHE's website for a college that moved domain (checked Dec 2026)
WEBSITE_FIX = {
    "C-43921": "https://www.pcc.ac.in",  # Presidency College, Chennai
    "C-8308": "https://pucollege.edu.in",  # Pachhunga University College
    "C-11971": "https://ladybrabourne.ac.in",  # Lady Brabourne College
}


def _site_host(url):
    return re.sub(r"^(https?://)?(www\.)?", "", str(url).strip().lower()).split("/")[0]


# the Colleges tab's state names (see the end of main)
STATE_CANON = {
    "Uttrakhand": "Uttarakhand",
    "Orissa": "Odisha",
    "Pondicherry": "Puducherry",
    "Jammu & Kashmir": "Jammu and Kashmir",
    "Jammu And Kashmir": "Jammu and Kashmir",
    # merged into one Union Territory in 2020
    "Dadra and Nagar Haveli": "Dadra and Nagar Haveli and Daman and Diu",
    "Daman & Diu": "Dadra and Nagar Haveli and Daman and Diu",
    "Daman and Diu": "Dadra and Nagar Haveli and Daman and Diu",
    "The Dadra and Nagar Haveli and Daman and Diu":
        "Dadra and Nagar Haveli and Daman and Diu",
}


# ── programmes from a college's own admission pages ─────────────────────────
# Colleges ranked by NIRF that admit on their own test, a state test or
# Class 12 marks, none of which is a spine here: add_nirf_only_cards gives
# them a card with no programme and no exam. Their after-Class-12
# programmes come from hand-kept files, one row per programme with the
# college's own admission page or prospectus as its source, versioned like
# the other hand-kept CSVs (scripts/data_versions.py):
#   data-sources/law_programmes.csv     NIRF-Law cards, law programmes only
#                                       (career law-llb), Dec 2026
#   data-sources/curated_programmes.csv any card, any subject: its own
#                                       career_id and seats columns
# Only the programmes a student joins after Class 12 (Futures is
# undergraduate-first). On a multi-discipline university the rows may cover
# one school only; programmes.source says the list is the college's own.
CURATED_FILES = {
    # file: (counselling label, programmes.source, data_sources.programs,
    # programmes.rank_note)
    "law_programmes.csv": ("Law admissions",
                           "The college's own admission pages (law programmes only)",
                           "College admission pages (law)",
                           "No closing ranks: these colleges admit on their own or a state test."),
    "curated_programmes.csv": ("College admissions",
                               "The college's own admission pages",
                               "College admission pages",
                               "No closing ranks: this college admits on its own test, a state "
                               "test or Class 12 marks."),
}
LAW_CAREER = "law-llb"
# cards with no programme a Class 12 student can join, with the institute's
# own course list as the source (an institute that teaches only after a
# degree: Ph.D., M.D., LL.M.)
NO_UG_ROUTE = {
    "U-0103": ("No programme here you can join after Class 12. The Indian Law Institute "
               "teaches Ph.D., a one-year LL.M. (after a law degree), postgraduate diplomas "
               "and online certificate courses.",
               "https://ili.ac.in/image/banner_top/999330445Prospectus%202026-2027_revised.pdf"),
    # Dec 2026, from each institute's own programme list
    "U-0380": ("No programme here you can join after Class 12. NIPER Mohali teaches "
               "M.S. (Pharm.), M.Pharm., M.Tech. (Pharm.), M.B.A. (Pharm.) and Ph.D., all "
               "after a degree.",
               "https://niper.gov.in/academic-programs"),
    "U-0266": ("No degree here you can join after Class 12. Sree Chitra Tirunal Institute "
               "teaches DM, MCh, MD, M.Tech., MPH and Ph.D., postgraduate diplomas, and "
               "specialty nursing and medical technology diplomas.",
               "https://www.sctimst.ac.in/academic-research/academic/academic-programs/"),
    "U-0293": ("No programme here you can join after Class 12. ICAR-CIFE Mumbai teaches the "
               "M.F.Sc. and Ph.D. in 11 fisheries subjects, after a degree.",
               "https://www.cife.edu.in/academic-programs-disciplines"),
    "S-14553": ("No programme here you can join after Class 12. MANAGE (the National Institute "
                "of Agricultural Extension Management) teaches a two-year PGDM in Agri-Business "
                "Management after a degree, and diplomas for extension workers.",
                "https://www.manage.gov.in/pgdmABM/pgdmABM.asp"),
    "U-0106": ("No programme here you can join after Class 12. The Institute of Liver and "
               "Biliary Sciences teaches DM, MCh and DNB, fellowships, M.Sc. and Ph.D. Nursing, "
               "Ph.D. and certificate courses, all after a degree or diploma.",
               "https://www.ilbs.in/?page=internal&itemid=348"),
    "C-5838": ("No programme here you can join after Class 12. The Gujarat Cancer & Research "
               "Institute teaches DM, MCh, MD, fellowships and M.Sc. (Cancer Biology, Medical "
               "Physics), and lab technology certificates after a B.Sc.",
               "https://www.gcriindia.org/Download/Courses.pdf"),
    "U-0304": ("No admission here after Class 12. Homi Bhabha National Institute is a research "
               "university. Its one route after Class 12 is NISER Bhubaneswar's 5-year integrated "
               "M.Sc., through the NEST exam; HBNI awards that degree.",
               "https://www.niser.ac.in/acad/admission"),
}


def add_curated_programmes(rows):
    """Attach the CURATED_FILES rows to their cards by college_id. A card a
    spine already gives programmes or exams to is an error: that spine is
    the source now, so the rows here should go."""
    import csv
    careers = {c["career_id"] for c in json.load(open("public/data/careers/careers.json"))}
    assert LAW_CAREER in careers, f"no career {LAW_CAREER}"
    # the tests with an Exams-tab card (its acronym is the chip CollegeView
    # links); a chip with none opens the college's admission source instead
    # or a chip other cards already show (JEE Main, NEET-UG, CUET: its exam search)
    carded = ({e["acronym"] for e in json.load(open("public/data/exams/exams.json"))}
              | {e for r in rows for e in r["entrance_exams"]})
    by_id = {r["college_id"]: r for r in rows}
    claimed = {}
    for fname, (counselling, source, ds, rank_note) in CURATED_FILES.items():
        path = Path(__file__).resolve().parent.parent / "data-sources" / fname
        with open(path, newline="", encoding="utf-8") as fh:
            recs = list(csv.DictReader(fh))
        groups = {}
        for x in recs:
            groups.setdefault(x["college_id"], []).append(x)
        for cid, g in groups.items():
            card = by_id.get(cid)
            assert card is not None, f"{fname}: no card {cid} ({g[0]['college_name']})"
            assert cid not in claimed, f"{cid} is in {claimed.get(cid)} and {fname}"
            claimed[cid] = fname
            assert not card["programs"]["list"] and not card["entrance_exams"], \
                f"{cid} has programmes from {card['data_sources'].get('programs')}: drop its {fname} rows"
            lst, exams, own = [], [], {}
            for x in g:
                # http:// only where the college serves no https (St. Xavier's,
                # Palayamkottai; Osmania's law college)
                assert x["admission_source"].startswith(("https://", "http://")), (cid, x["branch"])
                # a law row is LL.B.; another row may have no career that fits
                career = x.get("career_id") or (LAW_CAREER if fname == "law_programmes.csv" else None)
                assert career is None or career in careers, \
                    f"{fname}: {cid} {x['branch']}: no career {career}"
                # years blank: the college's page doesn't say
                years = float(x["years"]) if x["years"] else None
                p = {"branch": x["branch"],
                     "years": int(years) if years is not None and years.is_integer() else years,
                     "degree": x["degree"]}
                if x.get("seats"):
                    p["seats"] = int(x["seats"])
                p.update({"indicative_closing_rank": None, "indicative_opening_rank": None,
                          "admission": x["admission"], "admission_note": x["admission_note"] or None,
                          "admission_source": x["admission_source"], "career_id": career})
                lst.append(p)
                for e in (s_.strip() for s_ in x["exams"].split(";")):
                    if e and e not in exams:
                        exams.append(e)
                    if e and e not in carded:
                        own.setdefault(e, x["admission_source"])
            card["programs"] = {
                "count": len(lst), "degrees": sorted({p["degree"] for p in lst}), "list": lst,
                "source": source,
                "branch_label": "Programme",
                "rank_note": rank_note,
            }
            if any("seats" in p for p in lst):
                card["programs"]["seats_note"] = "Seats as the college's admission page states them."
            card["entrance_exams"] = exams
            if own:
                card["exam_sources"] = own
            if any(x["class12_merit"] == "yes" for x in g):
                card["class12_merit"] = True
            # no predictor runs these admissions (CollegeView hides its link)
            card["counselling"] = counselling
            card["data_sources"]["programs"] = ds
        print(f"  {fname}: {len(recs)} programmes on {len(groups)} cards")
    for cid, (note, url) in NO_UG_ROUTE.items():
        card = by_id.get(cid)
        assert card is not None and not card["programs"]["list"], cid
        assert url.startswith("https://"), cid
        card["ug_route"] = False
        card["ug_route_note"] = note
        card["ug_route_source"] = url
    print(f"  {len(NO_UG_ROUTE)} card(s) with no programme after Class 12")


# ── NEET closing ranks on MBBS / BDS programmes ───────────────────────────
NEET_CROSSWALK = "data-sources/predictor_college_crosswalk.csv"
# the seats a student of the state competes for in its own counselling, open
# category (management, NRI, minority, institute, ESI and the like are not):
# the state boards' names for them
NEET_HOME_SEATS = {
    "State Quota",
    "Government",        # Karnataka KEA, Rajasthan 2026: government college seats
    "General",           # Rajasthan 2026: private colleges' state (non-management) seats
    "Govt. Quota",       # Punjab
    "GGSIPU Delhi Region",       # Delhi: IP University colleges
    "Delhi University Quota",    # Delhi: DU colleges (MAMC, LHMC, UCMS, ...)
    "Internal -Puducherry UT Domicile",  # JIPMER's Puducherry seats
}
# a state-quota NEET AIR below this is not a closing rank (Bihar 2025's
# GMC Bettiah "4" is a misread); such rows are left out and listed
NEET_AIR_FLOOR = 500


def add_neet_cutoffs(client, rows):
    """Each MBBS / BDS programme on a card takes two open-category NEET
    closing ranks from neet_fact_cutoffs: the All India Quota's (MCC; a
    deemed university's MCC seats where it has no All India Quota seat) and
    its home-state quota's, labelled with the state and the rank's own scale
    (Jharkhand's is JCECEB's state merit rank, never shown as an AIR). Each
    from the latest year its track has for that college; the loosest round
    of that year, as every other exam's card rank. A women's college with
    no gender-neutral seat takes its girls' seats, labelled. Names reach a
    card only through the reviewed predictor crosswalk; a counselling name
    it doesn't link is left unmatched and listed."""
    import csv
    x = [r for r in csv.DictReader(open(NEET_CROSSWALK)) if r["exam"] == "NEETUG"]
    card_of = {r["predictor_name"]: r["college_id"] for r in x if r["method"] != "none" and r["college_id"]}
    df = client.query(f"""
    SELECT track, college_state, institute, program, seat_type, seat_gender,
           exam_year, rank_space, MAX(closing_rank) AS closing_rank
    FROM `{D}.neet_fact_cutoffs`
    WHERE program IN ('MBBS', 'BDS') AND category = 'Gen' AND IFNULL(sub_pool, '') = ''
      AND closing_rank IS NOT NULL
    GROUP BY 1, 2, 3, 4, 5, 6, 7, 8""").to_dataframe()
    aiq = df.track == "All India"
    keep = (aiq & df.seat_type.isin(["All India", "Deemed/Paid Seats Quota"])) \
        | (~aiq & df.seat_type.isin(NEET_HOME_SEATS))
    df = df[keep].copy()
    bad = df[(df.rank_space == "NEET AIR") & ~aiq & (df.closing_rank < NEET_AIR_FLOOR)]
    for b in bad.itertuples():
        print(f"    ! left out: {b.track} {b.exam_year} {b.institute[:50]} {b.program} closing {b.closing_rank}")
    df = df.drop(bad.index)
    df["college_id"] = df.institute.map(card_of)
    unmatched = df[df.college_id.isna()].drop_duplicates(["track", "institute"])
    df = df.dropna(subset=["college_id"])
    by_id = {r["college_id"]: r for r in rows}

    def pick(g):
        """The latest year's loosest closing rank: the gender-neutral seats,
        else the girls' seats"""
        g = g[g.exam_year == g.exam_year.max()]
        gn = g[g.seat_gender == "Gender-Neutral"]
        girls = gn.empty
        g = g if girls else gn
        top = g.loc[g.closing_rank.idxmax()]
        return int(top.closing_rank), int(top.exam_year), top.rank_space, girls

    n = collections.Counter()
    no_programme = set()
    for (cid, prog), g in df.groupby(["college_id", "program"]):
        card = by_id.get(cid)
        rows_ = [p for p in card["programs"]["list"] if p.get("degree") == prog] if card else []
        if not rows_:
            no_programme.add((cid, prog))
            continue
        out = {}
        a = g[g.track == "All India"]
        if not a.empty:
            main = a[a.seat_type == "All India"]
            deemed = main.empty
            rank, yr, space, girls = pick(a if deemed else main)
            seats = "MCC deemed-university seats" if deemed else "All India Quota"
            out["indicative_closing_rank"] = rank
            out["rank_label"] = f"{seats} · {space} · {yr}" + (" · girls' seats" if girls else "")
        st = g[g.track != "All India"]
        if not st.empty:
            # the card's own state's track (a college is in one state's
            # counselling); the latest if names reach two
            own = st[st.track.map(_state_key) == _state_key(card.get("state"))]
            st = own if not own.empty else st[st.exam_year == st.exam_year.max()]
            track = st.iloc[0].track if st.track.nunique() == 1 else None
            if track is None:
                print(f"    ! {cid} {prog}: home-state rows from {sorted(st.track.unique())}, none taken")
            else:
                rank, yr, space, girls = pick(st)
                # "(CML)" is the board's own shorthand; the name says enough
                space = space.replace(" (CML)", "")
                out["state_closing_rank"] = rank
                out["state_rank_label"] = (f"{track} state quota · {space} · {yr}"
                                           + (" · girls' seats" if girls else ""))
        if not out:
            continue
        for p in rows_:
            p.update(out)
            p.setdefault("state_closing_rank", None)
            n[prog, "aiq" if p.get("indicative_closing_rank") is not None else "-",
              "state" if p.get("state_closing_rank") is not None else "-"] += 1
        note = ("Open-category NEET closing ranks: the All India Quota (MCC) and the "
                "home-state quota, each from its latest year (named under each rank).")
        old = card["programs"].get("rank_note")
        if not old or note not in old:
            card["programs"]["rank_note"] = f"{old} {note}" if old else note
    for k, v in sorted(n.items()):
        print(f"  NEET ranks: {k[0]} AIQ={k[1]} state={k[2]}: {v}")
    print(f"  NEET counselling names with no reviewed card link: {len(unmatched)}")
    for u in unmatched.sort_values(["track", "institute"]).itertuples():
        print(f"    unmatched: {u.track} {u.exam_year} | {u.institute}")
    for cid, prog in sorted(no_programme):
        print(f"    ! linked card lists no {prog}: {cid}")


def _state_key(s):
    return re.sub(r"[^a-z]", "", str(s or "").lower().replace("&", "and").replace("(nct)", ""))


# Universities whose B.Tech / B.E. seats are their campus colleges' own
# counselling codes (TNEA, AP EAPCET, JAC Chandigarh, ACPC), each campus with
# its own card, programmes and closing ranks. The university card keeps its
# identity (NIRF rank, placement filing) and links to the campus cards rather
# than copying their programmes: a rank on two cards would sort and compare
# twice. Labels are the campuses' plain names (the counselling lists print
# addresses). Checked by hand, Dec 2026.
UNIVERSITY_CAMPUSES = {
    "U-0439": [  # Anna University
        ("tnea:1", "College of Engineering, Guindy (CEG), Chennai"),
        ("tnea:2", "Alagappa College of Technology (ACT), Chennai"),
        ("tnea:4", "Madras Institute of Technology (MIT), Chromepet"),
        ("tnea:2025", "Anna University Regional Campus, Coimbatore"),
        ("tnea:5010", "Anna University Regional Campus, Madurai"),
        ("tnea:4020", "Anna University Regional Campus, Tirunelveli"),
    ],
    "U-0015": [  # JNTU Kakinada
        ("ap-eapcet:JNTK", "JNTUK College of Engineering, Kakinada"),
        ("ap-eapcet:JNTKSF", "JNTUK College of Engineering, Kakinada (self-finance seats)"),
        ("ap-eapcet:JNTKSS", "JNTUK College of Engineering, Kakinada (self-supporting seats)"),
        ("ap-eapcet:JNTN", "JNTUK College of Engineering, Narasaraopet"),
    ],
    "U-0016": [  # JNTU Anantapur
        ("ap-eapcet:JNTA", "JNTUA College of Engineering, Anantapuramu"),
        ("ap-eapcet:JNTASF", "JNTUA College of Engineering, Anantapuramu (self-finance seats)"),
        ("ap-eapcet:JNTASS", "JNTUA College of Engineering, Anantapuramu (self-supporting seats)"),
        ("ap-eapcet:JNTP", "JNTUA College of Engineering, Pulivendula"),
        ("ap-eapcet:JNTC", "JNTUA College of Engineering, Kalikiri"),
        ("ap-eapcet:JNTSKSF", "JNTUA Sri Kalahasteeswara Institute of Technology (self-finance seats)"),
    ],
    "U-0037": [  # Sri Venkateswara University
        ("ap-eapcet:SVUC", "SVU College of Engineering, Tirupati"),
        ("ap-eapcet:SVUCSS", "SVU College of Engineering, Tirupati (self-supporting seats)"),
    ],
    "U-0078": [  # Panjab University
        ("jac-chandigarh:university institute engineering technology panjab universit",
         "University Institute of Engineering and Technology (UIET), Chandigarh"),
        ("jac-chandigarh:dr s s bhatnagar university institute chemical engineering t",
         "Dr. S.S. Bhatnagar University Institute of Chemical Engineering and Technology, Chandigarh"),
        ("jac-chandigarh:university institute engineering technology pussg regional c",
         "UIET, Swami Sarvanand Giri Regional Centre, Hoshiarpur"),
    ],
    "U-0143": [  # Maharaja Sayajirao University of Baroda
        ("gujcet:faculty technology engineering vadodara", "Faculty of Technology & Engineering, Vadodara"),
    ],
    "U-0099": [  # GGSIPU: B.Tech at its own schools, on IPU counselling
        ("ggsipu:university school information communication technology ggsip",
         "University School of Information, Communication & Technology (USICT), Dwarka"),
        ("ggsipu:university school automation robotics ggsipu east delhi camp",
         "University School of Automation & Robotics (USAR), East Delhi Campus"),
        ("ggsipu:university school chemical technology ggsipu dwarka new delh",
         "University School of Chemical Technology (USCT), Dwarka"),
        ("ggsipu:university school basic applied sciences ggsipu dwarka new d",
         "University School of Basic & Applied Sciences (USBAS), Dwarka"),
    ],
    "U-0287": [  # RGPV: its own institutes' B.Tech seats, on MP DTE
        ("mp-dte:university institute technology rgpv bhopal", "University Institute of Technology (UIT RGPV), Bhopal"),
        ("mp-dte:school information technology rgpv bhopal", "School of Information Technology, RGPV, Bhopal"),
        ("mp-dte:university institute technology rgpv shivpuri", "University Institute of Technology, Shivpuri"),
        ("mp-dte:university institute technology shahdol constituent college ", "University Institute of Technology, Shahdol"),
        ("mp-dte:dr a p j abdul kalam uit jhabua", "Dr. A.P.J. Abdul Kalam University Institute of Technology, Jhabua"),
    ],
    # Bihar Agricultural University: its colleges' seats are BCECEB's
    # (BCECE agriculture group); the 2 ICAR rows stay on the university card
    "icar:bihar-agricultural-university-sabour": [
        ("bceceb:bihar agricultural college sabour", "Bihar Agricultural College, Sabour"),
        ("bceceb:college agricultural biotechnology sabour", "College of Agricultural Biotechnology, Sabour"),
        ("bceceb:bhola paswan shastri agricultural college purnea", "Bhola Paswan Shastri Agricultural College, Purnea"),
        ("bceceb:mandan bharti agricultural college agwanpur saharsa", "Mandan Bharti Agricultural College, Saharsa"),
        ("bceceb:dr kalam agricultural college arrabari kishanganj", "Dr. Kalam Agricultural College, Kishanganj"),
        ("bceceb:nalanda college horticulture noorsarai", "Nalanda College of Horticulture, Noorsarai"),
        ("bceceb:veer kunwar singh college agriculture dumraon", "Veer Kunwar Singh College of Agriculture, Dumraon"),
        ("bceceb:college agricultural engineering ara", "College of Agricultural Engineering, Ara"),
        ("bceceb:college forestry environmental sciences munger", "College of Forestry and Environmental Sciences, Munger"),
    ],
}

# the subject a university's campus colleges admit to, when not engineering
CAMPUS_SUBJECT = {"icar:bihar-agricultural-university-sabour": "Agriculture"}


def add_campus_cards(rows):
    by_id = {r["college_id"]: r for r in rows}
    for uid, campuses in UNIVERSITY_CAMPUSES.items():
        card = by_id.get(uid)
        assert card is not None, f"UNIVERSITY_CAMPUSES: no card {uid}"
        for cid, _ in campuses:
            assert cid in by_id, f"UNIVERSITY_CAMPUSES {uid}: no card {cid}"
            assert by_id[cid]["programs"]["list"], f"UNIVERSITY_CAMPUSES {uid}: {cid} lists no programme"
        card["campus_colleges"] = [{"college_id": cid, "name": label} for cid, label in campuses]
        if uid in CAMPUS_SUBJECT:
            card["campus_subject"] = CAMPUS_SUBJECT[uid]
    print(f"  {len(UNIVERSITY_CAMPUSES)} university card(s) link their campus colleges")


# ── M.Tech and other master's on GATE (Dec 2026) ────────────────────────────
# After a B.Tech, so `postgrad` programme rows: shown folded below the
# after-Class-12 programmes (CollegeView), never in a list sort, a filter,
# Compare or the predictor's UG ranks. They carry no indicative_closing_rank
# and no career_id: a GATE SCORE (out of 1000, higher is harder) is not a
# rank, so it sits in its own field, gate_closing_score, named with its
# source, year and category in gate_score_label.
#
# CCMT (NITs, IIITs, IIEST and the other centrally funded institutes):
# ccmt_fact_cutoffs, the latest year with all six rounds. A programme's
# closing score is the lowest GATE score allotted a seat across the rounds
# (the table's own rule: special rounds list only new or upgraded seats).
# Seats are split into eligibility groups by GATE paper or degree; the row
# shows group 1, every institute's base group (CCMT converts unfilled
# group 2+ seats into it), and says when other groups exist.
# CCMT institute code -> card, reviewed by hand (the JoSAA crosswalk's names,
# and AISHE names for the five that JoSAA lacks). Not linked, no card on
# Futures: Sardar Patel University of Police, Jodhpur (441999); NITTTR Kolkata
# (442999) and Bhopal (444999); NIELIT Srinagar, Calicut, Imphal, Kohima,
# Agartala, Itanagar, Aizawl (449999, 450999, 453999-456999, 458999); Central
# Universities of Kashmir (452999) and Karnataka (459999); Sindhu Central
# University, Ladakh (462999).
CCMT_CARDS = {
    "201999": "U-0374", "202999": "U-0410", "203999": "U-0284", "204999": "U-0530",
    "205999": "U-0493", "206999": "U-0263", "207999": "U-0622", "208999": "U-0577",
    "209999": "U-0620", "210999": "U-0189", "211999": "U-0237", "212999": "U-0619",
    "213999": "U-0618", "214999": "U-0072", "215999": "U-0621", "216999": "U-0092",
    "217999": "U-0614", "218999": "U-0615", "219999": "U-0207", "220999": "U-0172",
    "221999": "U-0613", "222999": "U-0617", "223999": "U-0357", "224999": "U-0055",
    "225999": "U-0197", "226999": "U-0467", "227999": "U-0616", "228999": "U-0025",
    "229999": "U-0149", "230999": "U-0334", "231999": "U-0855",
    "232999": "U-0584",  # IIEST Shibpur
    "301999": "U-0267", "309999": "U-0516", "310999": "U-0455", "311999": "U-0286",
    "314999": "U-0754", "315999": "U-0801", "316999": "U-0796", "317999": "U-0863",
    "321999": "U-0804", "322999": "U-0953", "323999": "U-0797", "324999": "U-0799",
    "325999": "U-1193",
    "326999": "U-0798",  # IIIT Vadodara (its Gandhinagar campus)
    "327999": "C-63929",  # IIIT Vadodara, Diu campus
    "328999": "U-0954",
    "408999": "C-34391",  # NIELIT Aurangabad
    "409999": "U-1339",  # NIAMT Ranchi (was NIFFT)
    "410999": "U-0384", "420999": "U-0970", "421999": "U-0042", "422999": "U-0080",
    "424999": "U-1032", "425999": "U-1067",
    "428999": "U-0392",  # Central University of Rajasthan
    "434999": "U-0297",  # DIAT Pune
    "435999": "U-0372",  # Central University of Punjab
    "436999": "U-0085", "438999": "U-0765",
    "440999": "U-0255",  # IIST Thiruvananthapuram
    "445999": "U-0109",
    "446999": "U-1394",  # NIELIT Ropar
    "447999": "C-71846",  # NIELIT Ajmer
    "448999": "josaa:national-institute-of-electronics-and-information-technology-62e6f7",  # NIELIT Gorakhpur
    "457999": "U-0266",  # SCTIMST Thiruvananthapuram
    "460999": "S-14559",  # GKCIET Malda
    "461999": "U-0556",
    "463999": "U-0201",  # SMVDU Katra
    "464999": "U-0631",
}

# COAP (the IITs' M.Tech offers): coap_fact_cutoffs, only where an IIT's own
# document gives one GATE score per programme and category, the latest year
# it has. Left out, each for a stated reason: IIT Gandhinagar and IIT Jammu
# rank on GATE plus academic marks; IIT Kanpur prints General and OBC as one
# column; IIT Madras splits each programme by qualifying degree and stipend;
# IIT Roorkee prints normalised marks out of 100, not GATE scores; IIT
# Dharwad and IIT Palakkad split by GATE paper or candidate pool; IIT Bombay's
# only file is 2020. IIT Bhilai's composite-score rows are dropped (row note).
# code -> (card, stage, what the number is)
COAP_CARDS = {
    "iitbbs": ("U-0355", "final_admit", "the last admitted candidate's"),
    "iitbhilai": ("U-0946", "offer", "the lowest offered"),
    "iitbhu": ("U-0701", "offer", "the lowest offered"),
    "iitg": ("U-0053", "offer", "the lowest offered"),
    "iitgoa": ("U-0907", "offer", "the lowest offered"),
    "iith": ("U-0013", "offer", "the lowest offered"),
    "iitj": ("U-0395", "offer", "the lowest offered"),
    "iitkgp": ("U-0573", "offer", "the lowest offered"),
    "iitmandi": ("U-0184", "offer", "the lowest offered"),
}
GATE_CATS = ["EWS", "OBC-NCL", "SC", "ST"]


def _pg_degree(name):
    """The degree a CCMT programme leads to, from its printed name. CCMT
    names no degree: a name that says M.Plan / M.Arch / Master of Science is
    that; an architecture or planning programme that doesn't say is
    "Master's" (it may be an M.Arch, M.Plan or M.Tech); the rest M.Tech."""
    low = name.lower()
    if re.search(r"^m\.?\s?plan\b|master of planning|master of urban (&|and) regional planning", low):
        return "M.Plan"
    if re.search(r"^m\.?\s?arch\b|master of architecture", low):
        return "M.Arch"
    if low.startswith("master of science"):
        return "Master of Science"
    if re.search(r"^m\.?\s?tech", low):
        return "M.Tech"
    if re.search(r"architect|\bplanning\b|urban design", low) and not re.search(r"transport|traffic", low):
        return "Master's"
    return "M.Tech"


def _pg_branch(name):
    """The programme's name without the degree printed in front of it
    ("M.Tech. in Cyber Physical System" -> "Cyber Physical System",
    "M.Plan. (Urban Planning)" -> "Urban Planning")."""
    b = re.sub(r"^(m\.?\s?tech\.?|m\.?\s?plan\.?|m\.?\s?arch\.?)\s*(in\s+)?", "", name.strip(), flags=re.I)
    m = re.fullmatch(r"\((.*)\)", b.strip())
    return (m.group(1) if m else b).strip() or name.strip()


def _gate_row(branch, degree, scores, label):
    """One postgrad programme row: the General closing score and, beside
    it, the other categories'."""
    gen = scores.get("GEN")
    return {
        "branch": branch, "years": 2, "degree": degree, "postgrad": True,
        "indicative_closing_rank": None, "indicative_opening_rank": None,
        "gate_closing_score": int(gen) if gen is not None else None,
        "gate_category_scores": {k: int(scores[k]) for k in GATE_CATS if scores.get(k) is not None},
        "gate_score_label": label,
    }


def add_gate_pg_courses(client, rows):
    by_id = {r["college_id"]: r for r in rows}
    missing = sorted({*CCMT_CARDS.values(), *(v[0] for v in COAP_CARDS.values())} - set(by_id))
    assert not missing, f"CCMT_CARDS / COAP_CARDS name cards that are gone: {missing}"

    cc = client.query(f"""
    WITH latest AS (
      SELECT MAX(year) AS year FROM (
        SELECT year FROM `{D}.ccmt_fact_cutoffs` GROUP BY year HAVING MAX(round_order) = 6))
    SELECT c.year, institute_code, ANY_VALUE(institute_name) AS institute_name, program_name,
           group_no, category, MIN(min_gate_score) AS closing
    FROM `{D}.ccmt_fact_cutoffs` c JOIN latest USING (year)
    WHERE NOT pwd
    GROUP BY 1, 2, 4, 5, 6""").to_dataframe()
    year = int(cc.year.iloc[0])
    cc["category"] = cc.category.replace({"OPEN": "GEN"})
    added = collections.Counter()
    cards = set()
    unlinked = sorted(set(cc.institute_code.dropna()) - set(CCMT_CARDS))
    for (code, prog), g in cc.groupby(["institute_code", "program_name"], sort=True):
        cid = CCMT_CARDS.get(code)
        if cid is None:
            continue
        groups = sorted(g.group_no.unique())
        grp = 1 if 1 in groups else groups[0]
        s = g[g.group_no == grp].set_index("category").closing.to_dict()
        label = f"General · CCMT {year}"
        if len(groups) > 1 or grp != 1:
            label += f" · group {grp}"
        degree = _pg_degree(prog)
        by_id[cid]["programs"]["list"].append(_gate_row(_pg_branch(prog), degree, s, label))
        added[degree] += 1
        cards.add(cid)
    for cid in cards:
        by_id[cid].setdefault("pg_exams", []).append("GATE")
        ds = by_id[cid]["data_sources"]
        ds["programs"] = f"{ds['programs']}; CCMT {year} (master's)" if ds.get("programs") else f"CCMT {year} (master's)"
        by_id[cid]["programs"]["pg_note"] = (
            f"Closing GATE score: the lowest score (out of 1000) that got a seat in CCMT {year}, "
            "across all six rounds, General category, not PwD. CCMT accepts GATE "
            f"{year - 2}, {year - 1} and {year} scores. Some programmes split their seats into groups by GATE paper or "
            "degree, each with its own cut-off: the score shown is group 1's, and the row says "
            "so when there are others (CCMT's eligibility matrix lists who fits which group).")
    print(f"  CCMT {year}: {sum(added.values())} master's programmes on {len(cards)} cards "
          f"({dict(added)}); institutes with no card: {len(unlinked)} {unlinked}")

    co = client.query(f"""
    SELECT institute_code, year, stage, program_name, category, applicant_pool, note,
           gate_paper, MIN(min_gate_score) AS closing
    FROM `{D}.coap_fact_cutoffs`
    WHERE score_type = 'gate_score' AND pwd = FALSE
      AND category IN ('GEN', 'EWS', 'OBC-NCL', 'SC', 'ST')
      AND institute_code IN ({", ".join(f"'{k}'" for k in COAP_CARDS)})
    GROUP BY 1, 2, 3, 4, 5, 6, 7, 8""").to_dataframe()
    n_iit = collections.Counter()
    for code, (cid, stage, what) in COAP_CARDS.items():
        g = co[(co.institute_code == code) & (co.stage == stage)]
        g = g[g.year == g.year.max()]
        # IIT Bhilai: composite scores (GATE + marks) and GATE/GPAT
        # normalised, as the document's own notes say
        g = g[~g.note.fillna("").str.contains("composite|normali[sz]ed|cumulative", case=False)]
        # IIT Kharagpur: the seats for the programme's main GATE papers
        g = g[g.applicant_pool.isna() | (g.applicant_pool == "Major")]
        assert g.applicant_pool.isna().all() or code == "iitkgp", code
        yr = int(g.year.iloc[0])
        card = by_id[cid]
        for prog, p in g.groupby("program_name", sort=True):
            if p.gate_paper.nunique() > 1 or p.applicant_pool.nunique() > 1:
                continue
            s = p.groupby("category").closing.min().to_dict()
            if "GEN" not in s:
                continue
            card["programs"]["list"].append(_gate_row(
                _pg_branch(prog), "M.Tech", s,
                f"General · COAP {yr}" + (", last admitted" if stage == "final_admit" else "")))
            n_iit[code] += 1
        if n_iit[code]:
            card.setdefault("pg_exams", []).append("GATE")
            card["programs"]["pg_note"] = (
                f"Closing GATE score: {what} GATE score (out of 1000) in this IIT's own M.Tech "
                f"cut-off document for {yr}, across its COAP rounds, General category, not PwD. "
                "COAP is the portal the IITs make offers through; each IIT publishes its own "
                "cut-offs, so programmes whose document splits seats by GATE paper are left out.")
            ds = card["data_sources"]
            src = f"the IIT's COAP cut-offs {yr} (M.Tech)"
            ds["programs"] = f"{ds['programs']}; {src}" if ds.get("programs") else src
    print(f"  COAP: M.Tech programmes on {len(n_iit)} IIT cards: {dict(n_iit)}")
    for cid in cards | {COAP_CARDS[k][0] for k in n_iit}:
        card = by_id[cid]
        # after the card's own programmes; the hardest to get first, as the
        # after-Class-12 list is ordered by closing rank
        lst = card["programs"]["list"]
        ug = [p for p in lst if "gate_score_label" not in p]
        pg = sorted((p for p in lst if "gate_score_label" in p),
                    key=lambda p: (p["gate_closing_score"] is None, -(p["gate_closing_score"] or 0), p["branch"]))
        card["programs"]["list"] = ug + pg
        card["programs"]["count"] = len(card["programs"]["list"])
        card["programs"]["degrees"] = sorted({p["degree"] for p in card["programs"]["list"]})


def main():
    careers_by_branch = career_lookup()
    careers_by_branch_mhtcet = career_lookup("MHT-CET")
    careers_by_spine = {exam: career_lookup(sp["map_exam"]) for exam, sp in STATE_SPECS.items()}
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    from google.cloud import bigquery
    client = bigquery.Client(project="avantifellows", location="asia-south1")
    identity, nirf, bands, place, gender, fees, naac, prog = build_josaa(client)
    print(f"  identity {len(identity)}  nirf {len(nirf)}  placement {len(place)}  "
          f"naac {len(naac)}  program rows {len(prog)}")

    # index NIRF by institute_id
    nirf_by_id = {}
    for iid, g in nirf.groupby("institute_id"):
        g = g.sort_values("ranking_year", ascending=False)
        nirf_by_id[iid] = g

    place_by_id = {}
    for iid, g in place.groupby("institute_id"):
        place_by_id[iid] = g.sort_values(["ranking_year", "academic_year"], ascending=False)

    naac_by_aishe = {r.aishe_id: r for r in naac.itertuples()}

    fees_by_aishe = {r.aishe_code: r for r in fees.itertuples()}

    gender_by_id = {}
    for iid, g in gender.groupby("institute_id"):
        gender_by_id[iid] = g.sort_values("edition_year", ascending=False).iloc[0]

    # band rows keyed by normalised NIRF-printed name
    def _nname(x):
        return re.sub(r"[^a-z0-9]", "", str(x).lower())
    bands_by_name = {}
    for r in bands.itertuples():
        bands_by_name.setdefault(_nname(r.institute_name), []).append(
            (int(r.ranking_year), r.rank_band))

    # programs grouped by the JoSAA institute name (the crosswalk's join key)
    prog_by_inst = {}
    for inst, g in prog.groupby("institute"):
        prog_by_inst[inst] = g

    EXEMPT = ("Indian Institute of Technology", "National Institute of Technology",
              "Indian Institute of Information Technology")

    # For the 32 institutes the crosswalk has not matched, AISHE gives us no
    # state — but JoSAA usually names it ("IIIT Una, Himachal Pradesh"). Reading
    # it off the name keeps the state filter usable for every row instead of 3/4
    # of them. Only exact state-name matches count; no guessing from city.
    STATES = [
        "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
        "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka",
        "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya",
        "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim",
        "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand",
        "West Bengal", "Andaman and Nicobar Islands", "Chandigarh", "Delhi",
        "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
    ]
    STATE_ALIASES = {"Gujrat": "Gujarat", "Jammu & Kashmir": "Jammu and Kashmir",
                     "Orissa": "Odisha", "Pondicherry": "Puducherry"}

    def state_from_name(nm: str):
        low = str(nm).lower()
        for alias, real in STATE_ALIASES.items():
            if alias.lower() in low:
                return real
        for st in STATES:
            if st.lower() in low:
                return st
        return None

    rows = []
    for r in identity.itertuples():
        josaa_name = r.josaa_name
        nids = list(r.nirf_institute_ids) if r.nirf_institute_ids is not None else []

        # NIRF: POOL every id, do not take the first that happens to have data.
        # A college carries several NIRF ids across format changes — IIT Madras
        # has IR-E-U-0456 (2019-2025), IR-2-E-OE-U-0456 (2018), IR17-ENGG-1-1-77
        # (2017) and more. nids arrives alphabetically, so "first id with any
        # rows" picked the 2018-only id and reported IIT Madras as "rank 1 as of
        # 2018" with a single history point — which also hid its trend entirely.
        nirf_block = None
        frames = [nirf_by_id[n] for n in nids if n in nirf_by_id]
        if frames:
            g = (pd.concat(frames)
                   .drop_duplicates(subset=["ranking_year"], keep="first")
                   .sort_values("ranking_year", ascending=False))
            top = g.iloc[0]
            nirf_block = {
                # rank within its NIRF category — never compare across
                # categories (Engineering #40 vs Medical #40 means nothing)
                "category": "Engineering",
                "rank": int(top.nirf_rank),
                "score": (round(float(top.overall_score), 2)
                          if top.overall_score == top.overall_score else None),
                "ranking_year": int(top.ranking_year),
                # Score as well as rank. Rank is ORDINAL — it moves when other
                # institutes move — so a falling rank can hide a rising college:
                # IIT Ropar's score went 55.95 -> 59.66 since 2020 while its rank
                # fell #25 -> #32. It improved; the field improved faster. The
                # score is a property of the institute itself, is present on
                # 100% of Engineering rows, and IS comparable across years (the
                # rank-1 score sits at 88-90 every year; the moving mean is only
                # because NIRF publishes 100 institutes some years and 200 in
                # others, which lengthens the tail).
                "rank_history": [
                    {"year": int(x.ranking_year), "rank": int(x.nirf_rank),
                     "score": (round(float(x.overall_score), 2)
                               if x.overall_score == x.overall_score else None)}
                    for x in g.head(6).itertuples()
                ],
            }
            # If the college fell out of the exact-rank list into a band in a
            # LATER year, surface that as the current position — the exact
            # rank stays as history.
            band_hits = []
            for nm in set(g.institute_name.dropna()):
                band_hits += bands_by_name.get(_nname(nm), [])
            band_hits = [b for b in band_hits if b[0] > int(top.ranking_year)]
            if band_hits:
                by, bb = max(band_hits)
                nirf_block["latest_band"] = {"year": by, "band": bb}

        placement = None
        pframes = [place_by_id[n] for n in nids if n in place_by_id]
        if pframes:
            g = (pd.concat(pframes)
                   .sort_values(["ranking_year", "academic_year"], ascending=False))
            if True:
                p = g.iloc[0]
                def num(v, cast=float):
                    return None if v != v else cast(v)
                # "Placed" counts JOBS ONLY, so a graduate who went to an MS or
                # a PhD reads as "not placed". That understates research-heavy
                # institutes badly — IIT Bombay 73.8% placed vs 99.9% with an
                # outcome. Amogh flagged the IIT numbers as implausible, and he
                # was right. Both percentages ship, on the same denominator:
                # graduated_on_time as the institute filed it with NIRF.
                placed_n = num(p.students_placed, int)
                higher_n = num(p.higher_studies_selected, int)
                grad_n = num(p.graduated_on_time, int)
                pct = outcome = None
                if grad_n:
                    if placed_n is not None:
                        pct = round(placed_n / grad_n * 100, 1)
                    if placed_n is not None and higher_n is not None:
                        outcome = round(min(100.0, (placed_n + higher_n) / grad_n * 100), 1)

                placement = {
                    "median_salary": num(p.median_salary, int),
                    "percentage_placed": pct,
                    # placed OR higher studies — what "did this degree lead
                    # somewhere" actually means for an engineering cohort.
                    "percentage_with_outcome": outcome,
                    "students_placed": num(p.students_placed, int),
                    "higher_studies_selected": num(p.higher_studies_selected, int),
                    "first_year_intake": num(p.first_year_intake, int),
                    "includes_dual_degree": bool(getattr(p, "includes_dual_degree", False)),
                    "academic_year": p.academic_year,
                    "ranking_year": int(p.ranking_year),
                    "source": "NIRF Engineering, UG 4-year",
                    # NIRF publishes one figure per institute per programme LEVEL,
                    # never per branch — a CSE and a Civil student see the same
                    # number. Stated so the UI can say so rather than let a
                    # student over-read it.
                    "is_branch_specific": False,
                }

        ug_gender = None
        grows = [gender_by_id[n] for n in nids if n in gender_by_id]
        if grows:
            gr = max(grows, key=lambda x: x.edition_year)
            m, f = int(gr.male), int(gr.female)
            if m + f > 0:
                ug_gender = {
                    "female_pct": round(f / (m + f) * 100, 1),
                    "female": f,
                    "male": m,
                    "edition_year": int(gr.edition_year),
                }

        fee_block = None
        fr = fees_by_aishe.get(r.aishe_code)
        if fr is not None and not pd.isna(fr.annual_fee_open):
            def _i(v):
                return None if pd.isna(v) else int(v)
            fee_block = {
                "annual_fee": _i(fr.annual_fee_open),
                "annual_fee_waived": _i(fr.annual_fee_waived),
                "annual_hostel_mess": _i(fr.annual_hostel_mess),
                "cycle": "2025-26",
                "source_url": fr.source_url,
                # first-year figure including one-time charges; later years
                # are usually lower. The UI says so.
                "is_entry_year": True,
            }

        nb = naac_by_aishe.get(r.aishe_code)
        if nb is not None and nb.current_grade == nb.current_grade:
            naac_block = {
                "grade": nb.current_grade,
                "cgpa": (round(float(nb.current_cgpa), 2)
                         if nb.current_cgpa == nb.current_cgpa else None),
                "cycle": (int(nb.current_cycle_number)
                          if nb.current_cycle_number == nb.current_cycle_number else None),
                "not_applicable_reason": None,
            }
        else:
            exempt = any(k in str(josaa_name) for k in EXEMPT)
            naac_block = {
                "grade": None, "cgpa": None, "cycle": None,
                "not_applicable_reason": (
                    "Institutes of National Importance are exempt from NAAC accreditation"
                    if exempt else None),
            }

        # programs
        g = prog_by_inst.get(josaa_name)
        programs = {"count": 0, "degrees": [], "list": [],
                    "source": None, "rank_note": None}
        if g is not None and len(g):
            best = {}
            degrees, branches = set(), {}
            for x in g.itertuples():
                branch, years, degree = split_program(x.academic_program_name)
                if degree:
                    degrees.add(degree)
                branches[(branch, years, degree)] = True
                # NITs/GFTIs have NO 'AI' quota at all — they split into HS
                # (home-state) and OS (other-state). Filtering on AI alone left
                # every branch blank for 34 of 128 colleges, NIT Raipur among
                # them. Take the LOOSEST (highest) OPEN/Gender-Neutral rank
                # across whatever quotas the institute actually uses: it is the
                # one number comparable across IITs and NITs, and it is the
                # easier door, so it never overstates how hard a branch is.
                if x.seat_type == "OPEN" and x.gender == "Gender-Neutral":
                    rank, prep = parse_rank(x.closing_rank)
                    if rank is not None and not prep and not x.closing_is_preparatory:
                        k = (branch, years, degree)
                        if k not in best or rank > best[k][0]:
                            # opening rank travels with its own closing row so
                            # the pair is one real quota, never a mix
                            orank, oprep = parse_rank(x.opening_rank)
                            best[k] = (rank, orank if not oprep else None)
            lst = [{"branch": b, "years": y, "degree": d,
                    "indicative_closing_rank": (best.get((b, y, d)) or (None,))[0],
                    "indicative_opening_rank": (best.get((b, y, d)) or (None, None))[1],
                    "career_id": careers_by_branch.get(b)}
                   for (b, y, d) in branches]
            lst.sort(key=lambda z: (z["indicative_closing_rank"] is None,
                                    z["indicative_closing_rank"] or 0, z["branch"]))
            yr = int(g.iloc[0]["year"]); rd = int(g.iloc[0]["round"])
            programs = {
                "count": len(lst),
                "degrees": sorted(degrees),
                "quotas_offered": sorted(set(g["quota"])),
                "list": lst,
                "source": f"JoSAA {yr} Round {rd}",
                "rank_note": "Indicative open-category closing rank.",
            }

        exams = sorted({"JEE Advanced" if "Indian Institute of Technology" in str(josaa_name)
                        else "JEE Main"})

        has_aishe = isinstance(r.aishe_code, str) and r.aishe_code
        # Stable id: the AISHE code where we have one, else a slug of the JoSAA
        # name. The slug is a placeholder, not an identifier to build on — when
        # the crosswalk matches these 32, college_id becomes the AISHE code and
        # aishe_code stops being null. Anything persisting this must key on
        # aishe_code and treat slug ids as provisional.
        # Truncating at 60 chars collided: the three NIELIT centres
        # (Aurangabad / Gorakhpur / Patna) share their first 60 characters, so
        # all three produced ONE id — React key collisions, and expanding one row
        # expanded all three. Keep the truncated slug for readability but append a
        # short hash of the FULL name so it is unique.
        full_slug = re.sub(r"[^a-z0-9]+", "-", str(josaa_name).lower()).strip("-")
        slug = full_slug[:60].rstrip("-")
        if len(full_slug) > 60:
            slug += "-" + hashlib.sha1(full_slug.encode()).hexdigest()[:6]
        rows.append({
            "college_id": r.aishe_code if has_aishe else f"josaa:{slug}",
            "aishe_code": r.aishe_code if has_aishe else None,
            "name": (r.aishe_name if isinstance(r.aishe_name, str) and r.aishe_name
                     else josaa_name),
            "display_name": josaa_name,
            "state": (r.state if isinstance(r.state, str) and r.state
                      else state_from_name(josaa_name)),
            "state_is_inferred": not (isinstance(r.state, str) and r.state),
            "district": r.district if isinstance(r.district, str) else None,
            "kind": r.kind if isinstance(r.kind, str) else None,
            "management": r.management if isinstance(r.management, str) else None,
            "ownership": ownership_of(r.kind, r.management, josaa_name),
            "disciplines": disciplines_of(programs),
            "year_established": (int(r.year_of_establishment)
                                 if r.year_of_establishment == r.year_of_establishment
                                 and r.year_of_establishment is not None else None),
            "website": r.website if isinstance(r.website, str) else None,
            "entrance_exams": exams,
            "counselling": "JoSAA",
            "programs": programs,
            "nirf": nirf_block,
            "ug_gender": ug_gender,
            "fees": fee_block,
            "placement": placement,
            "naac": naac_block,
            "data_sources": {
                "identity": "AISHE 2024-25",
                "programs": programs["source"],
                "ranking": f"NIRF {nirf_block['ranking_year']}" if nirf_block else None,
                "placement": (f"NIRF {placement['ranking_year']} (AY {placement['academic_year']})"
                              if placement else None),
                "accreditation": "NAAC" if naac_block["grade"] else None,
            },
        })

    # ── medical rows: NMC spine ──────────────────────────────────────────────
    nmc, xwalk, nirf_med, mplace, mgender, nmc_live = build_medical(client)
    print(f"  nmc {len(nmc)}  crosswalked {len(xwalk)}  nirf-medical rows {len(nirf_med)}  "
          f"placement {len(mplace)}  gender {len(mgender)}")

    # the MBBS programme links to its career page like any JoSAA branch does
    careers_file = json.load(open("public/data/careers/careers.json"))
    mbbs_career = next((c["career_id"] for c in careers_file
                        if c.get("branch_id") == "MBBS"), None)

    xwalk_by_nmc = {r.nmc_college_name: r for r in xwalk.itertuples()}
    nirf_by_nmc = {}
    for iid, cname in match_nirf_medical_to_nmc(nirf_med, nmc).items():
        nirf_by_nmc.setdefault(cname, set()).add(iid)
    med_nirf_by_id = {}
    for iid, g in nirf_med.groupby("institute_id"):
        med_nirf_by_id[iid] = g.sort_values("ranking_year", ascending=False)
    mplace_by_id = {}
    for iid, g in mplace.groupby("institute_id"):
        mplace_by_id[iid] = g.sort_values(["ranking_year", "academic_year"],
                                          ascending=False)
    mgender_by_id = {}
    for iid, g in mgender.groupby("institute_id"):
        mgender_by_id[iid] = g.sort_values("edition_year", ascending=False).iloc[0]

    used_ids = {z["college_id"] for z in rows}
    med_rows = []
    for r in nmc.itertuples():
        xr = xwalk_by_nmc.get(r.college)
        wrong_aishe = NMC_WRONG_AISHE.get(r.college)
        if wrong_aishe and xr is not None and xr.aishe_code == wrong_aishe:
            xr = None
        # NIRF ids: the crosswalk's where present, plus the name-matched ones
        nids = set(list(xr.nirf_institute_ids) if xr is not None
                   and xr.nirf_institute_ids is not None else [])
        nids |= nirf_by_nmc.get(r.college, set())

        nirf_block = None
        frames = [med_nirf_by_id[n] for n in nids if n in med_nirf_by_id]
        if frames:
            g = (pd.concat(frames)
                   .drop_duplicates(subset=["ranking_year"], keep="first")
                   .sort_values("ranking_year", ascending=False))
            top = g.iloc[0]
            nirf_block = {
                "category": "Medical",
                "rank": int(top.nirf_rank),
                "score": (round(float(top.overall_score), 2)
                          if top.overall_score == top.overall_score else None),
                "ranking_year": int(top.ranking_year),
                "rank_history": [
                    {"year": int(x.ranking_year), "rank": int(x.nirf_rank),
                     "score": (round(float(x.overall_score), 2)
                               if x.overall_score == x.overall_score else None)}
                    for x in g.head(6).itertuples()
                ],
            }

        placement = None
        pframes = [mplace_by_id[n] for n in nids if n in mplace_by_id]
        if pframes:
            g = pd.concat(pframes).sort_values(["ranking_year", "academic_year"],
                                               ascending=False)
            pr = g.iloc[0]
            def num(v, cast=float):
                return None if v != v else cast(v)
            placed_n = num(pr.students_placed, int)
            higher_n = num(pr.higher_studies_selected, int)
            grad_n = num(pr.graduated_on_time, int)
            pct = outcome = None
            if grad_n:
                if placed_n is not None:
                    pct = round(placed_n / grad_n * 100, 1)
                if placed_n is not None and higher_n is not None:
                    outcome = round(min(100.0, (placed_n + higher_n) / grad_n * 100), 1)
            placement = {
                "median_salary": num(pr.median_salary, int),
                "percentage_placed": pct,
                "percentage_with_outcome": outcome,
                "students_placed": num(pr.students_placed, int),
                "higher_studies_selected": num(pr.higher_studies_selected, int),
                "first_year_intake": num(pr.first_year_intake, int),
                "includes_dual_degree": bool(getattr(pr, "includes_dual_degree", False)),
                "academic_year": pr.academic_year,
                "ranking_year": int(pr.ranking_year),
                "source": "NIRF Medical, MBBS (UG 5-year)",
                "is_branch_specific": False,
            }

        ug_gender = None
        grows = [mgender_by_id[n] for n in nids if n in mgender_by_id]
        if grows:
            gr = max(grows, key=lambda x: x.edition_year)
            m, f = int(gr.male), int(gr.female)
            if m + f > 0:
                ug_gender = {
                    "female_pct": round(f / (m + f) * 100, 1),
                    "female": f,
                    "male": m,
                    "edition_year": int(gr.edition_year),
                }

        aishe_code = (xr.aishe_code if xr is not None
                      and isinstance(xr.aishe_code, str) and xr.aishe_code else None)
        nb = naac_by_aishe.get(aishe_code) if aishe_code else None
        is_aiims = "All India Institute of Medical Science" in str(r.college)
        if nb is not None and nb.current_grade == nb.current_grade:
            naac_block = {
                "grade": nb.current_grade,
                "cgpa": (round(float(nb.current_cgpa), 2)
                         if nb.current_cgpa == nb.current_cgpa else None),
                "cycle": (int(nb.current_cycle_number)
                          if nb.current_cycle_number == nb.current_cycle_number else None),
                "not_applicable_reason": None,
            }
        else:
            naac_block = {
                "grade": None, "cgpa": None, "cycle": None,
                # AIIMS are Institutes of National Importance, same as IITs
                "not_applicable_reason": (
                    "Institutes of National Importance are exempt from NAAC accreditation"
                    if is_aiims else None),
            }

        display = clean_nmc_name(r.college)
        seats = (int(r.annual_intake_seats)
                 if r.annual_intake_seats == r.annual_intake_seats
                 and r.annual_intake_seats is not None else None)
        programs = {
            "count": 1,
            "degrees": ["MBBS"],
            "list": [{
                "branch": "MBBS",
                "years": 5.5,
                "degree": "MBBS",
                "seats": seats,
                "indicative_closing_rank": None,
                "indicative_opening_rank": None,
                "career_id": mbbs_career,
            }],
            "source": "NMC 2024-25",
            "rank_note": None,
            "seats_note": "Annual MBBS intake approved by NMC.",
        }

        mgmt = str(r.management_category or "")
        ownership = ("Public" if mgmt == "Government"
                     else "Private" if mgmt in ("Trust", "Society", "Private")
                     else None)

        full_slug = re.sub(r"[^a-z0-9]+", "-", display.lower()).strip("-")
        slug = full_slug[:60].rstrip("-")
        if len(full_slug) > 60:
            slug += "-" + hashlib.sha1(full_slug.encode()).hexdigest()[:6]
        cid = wrong_aishe or aishe_code or f"nmc:{slug}"
        if cid in used_ids:  # same AISHE row already on the tab (unlikely)
            cid = f"nmc:{slug}"
        used_ids.add(cid)

        med_rows.append({
            "college_id": cid,
            "aishe_code": aishe_code,
            "name": (xr.aishe_name if xr is not None
                     and isinstance(xr.aishe_name, str) and xr.aishe_name else display),
            "display_name": display,
            "state": r.state if isinstance(r.state, str) and r.state else None,
            "state_is_inferred": False,  # NMC states every college itself
            "district": r.district if isinstance(r.district, str) and r.district else None,
            "kind": (xr.kind if xr is not None and isinstance(xr.kind, str)
                     else "Medical College"),
            "management": mgmt or None,
            "ownership": ownership,
            # no discipline badge: the NEET-UG chip already says medicine
            "disciplines": [],
            "year_established": (int(r.year_of_inception)
                                 if r.year_of_inception == r.year_of_inception
                                 and r.year_of_inception is not None else None),
            "website": (xr.website if xr is not None
                        and isinstance(xr.website, str) and xr.website else None),
            "university": (r.university
                           if isinstance(r.university, str) and r.university else None),
            "entrance_exams": ["NEET-UG"],
            "counselling": "MCC / state NEET counselling",
            "programs": programs,
            "nirf": nirf_block,
            "ug_gender": ug_gender,
            "fees": None,
            "placement": placement,
            "naac": naac_block,
            "data_sources": {
                "identity": "NMC 2024-25" + (" / AISHE 2024-25" if aishe_code else ""),
                "programs": "NMC 2024-25",
                "ranking": f"NIRF {nirf_block['ranking_year']}" if nirf_block else None,
                "placement": (f"NIRF {placement['ranking_year']} (AY {placement['academic_year']})"
                              if placement else None),
                "accreditation": "NAAC" if naac_block["grade"] else None,
            },
        })

    live_rows = nmc_live_new_rows(nmc_live, mbbs_career, used_ids, rows + med_rows)
    print(f"  nmc live list {len(nmc_live)}  new cards {len(live_rows)}")
    med_rows += live_rows

    # dental colleges: the National Dental Commission's list
    ndc, ndc_seats = build_dental(client)
    dental_career = next((c["career_id"] for c in careers_file
                          if c.get("branch_id") == "DENTAL"), None)
    dental_rows = ndc_new_rows(ndc, ndc_seats, dental_career, used_ids, rows + med_rows)
    print(f"  ndc dental colleges {len(ndc)}  new cards {len(dental_rows)}")
    med_rows += dental_rows

    # ── MHT-CET rows: State CET Cell spine ──────────────────────────────────
    mh_colleges, mh_programs, nirf_mh, mh_place = build_mhtcet(client)
    print(f"  mhtcet colleges {len(mh_colleges)}  programme rows {len(mh_programs)}  "
          f"nirf-MH rows {len(nirf_mh)}  placement {len(mh_place)}")
    nirf_code_by_id = match_nirf_to_mhtcet(nirf_mh, mh_colleges)
    nirf_ids_by_code = {}
    for iid, code in nirf_code_by_id.items():
        nirf_ids_by_code.setdefault(code, set()).add(iid)
    nirf_mh_by_id = {iid: g.sort_values("ranking_year", ascending=False)
                     for iid, g in nirf_mh.groupby("institute_id")}
    mh_place_by_id = {iid: g.sort_values(["ranking_year", "academic_year"], ascending=False)
                      for iid, g in mh_place.groupby("institute_id")}
    mh_prog_by_code = {code: g for code, g in mh_programs.groupby("college_code")}

    mh_rows = []
    for r in mh_colleges.itertuples():
        nids = nirf_ids_by_code.get(r.college_code, set())
        nirf_block = None
        frames = [nirf_mh_by_id[n] for n in nids if n in nirf_mh_by_id]
        if frames:
            # one institute may sit in two NIRF lists (Engineering AND
            # Pharmacy); _latest_nirf keeps one
            top_cat, g = _latest_nirf(frames)
            top = g.iloc[0]
            nirf_block = {
                "category": "Architecture" if top_cat.startswith("Architecture") else top_cat,
                "rank": int(top.nirf_rank),
                "score": (round(float(top.overall_score), 2)
                          if top.overall_score == top.overall_score else None),
                "ranking_year": int(top.ranking_year),
                "rank_history": [
                    {"year": int(x.ranking_year), "rank": int(x.nirf_rank),
                     "score": (round(float(x.overall_score), 2)
                               if x.overall_score == x.overall_score else None)}
                    for x in g.head(6).itertuples()
                ],
            }

        placement = None
        pframes = [mh_place_by_id[n] for n in nids if n in mh_place_by_id]
        if pframes:
            pr = pd.concat(pframes).sort_values(["ranking_year", "academic_year"],
                                                ascending=False).iloc[0]
            def num(v, cast=float):
                return None if v != v else cast(v)
            placed_n, higher_n, grad_n = (num(pr.students_placed, int),
                                          num(pr.higher_studies_selected, int),
                                          num(pr.graduated_on_time, int))
            pct = outcome = None
            if grad_n:
                if placed_n is not None:
                    pct = round(placed_n / grad_n * 100, 1)
                if placed_n is not None and higher_n is not None:
                    outcome = round(min(100.0, (placed_n + higher_n) / grad_n * 100), 1)
            placement = {
                "median_salary": num(pr.median_salary, int),
                "percentage_placed": pct,
                "percentage_with_outcome": outcome,
                "students_placed": placed_n,
                "higher_studies_selected": higher_n,
                "first_year_intake": num(pr.first_year_intake, int),
                "includes_dual_degree": bool(getattr(pr, "includes_dual_degree", False)),
                "academic_year": pr.academic_year,
                "ranking_year": int(pr.ranking_year),
                "source": f"NIRF {pr.discipline}, UG 4-year",
                "is_branch_specific": False,
            }

        # programmes: one row per branch with the open-category loosest rank
        g = mh_prog_by_code.get(r.college_code)
        lst, degrees, streams = [], set(), set()
        # a women's college: no open all-gender seat in any branch, open
        # girls' seats instead
        women_only = bool(g is not None and len(g) and not g["any_all_gender"].any()
                          and g["girls_best"].notna().any())
        if g is not None:
            for x in g.itertuples():
                degree, years, discipline = STREAM_DEGREE.get(
                    str(x.stream), ("Degree", None, str(x.stream).title()))
                degrees.add(degree)
                streams.add(discipline)
                best = x.girls_best if women_only else x.best
                closing = opening = None
                if best is not None and best.get("closing_rank") is not None:
                    closing = int(best["closing_rank"])
                    if best.get("opening_rank") is not None:
                        opening = int(best["opening_rank"])
                lst.append({
                    "branch": x.branch_name,
                    "years": years,
                    "degree": degree,
                    "indicative_closing_rank": closing,
                    "indicative_opening_rank": opening,
                    **({"rank_label": "Girls' seats"} if women_only and closing is not None else {}),
                    "career_id": careers_by_branch_mhtcet.get(x.branch_name),
                })
        lst.sort(key=lambda z: (z["indicative_closing_rank"] is None,
                                z["indicative_closing_rank"] or 0, z["branch"]))
        programs = {
            "count": len(lst),
            "degrees": sorted(degrees),
            "list": lst,
            "source": f"MHT-CET CAP {int(r.year)}, rounds 1-4",
            "rank_note": ("Indicative open-category MHT-CET state merit rank on girls' seats "
                          "(a women's college)." if women_only
                          else "Indicative open-category MHT-CET state merit rank."),
        }

        # CET Cell spacing quirks: "Institute , Andheri", double spaces
        display = re.sub(r"\s+,", ",", re.sub(r"\s{2,}", " ", str(r.college_name))).strip()
        mh_rows.append({
            "college_id": f"mhtcet:{r.college_code}",
            "aishe_code": None,
            "name": display,
            "display_name": display,
            "state": "Maharashtra",
            "state_is_inferred": False,
            "district": mh_district_of(display),
            "kind": r.status if isinstance(r.status, str) and r.status else None,
            "management": r.college_type if isinstance(r.college_type, str) else None,
            "ownership": mhtcet_ownership(r.college_type),
            "disciplines": sorted(streams)[:4],
            "year_established": None,
            "website": None,
            "university": (r.home_university
                           if isinstance(r.home_university, str)
                           and r.home_university != "Autonomous Institute" else None),
            "entrance_exams": ["MHT CET"],
            "counselling": "MHT-CET CAP (State CET Cell)",
            "programs": programs,
            "nirf": nirf_block,
            "ug_gender": None,
            "fees": None,
            "placement": placement,
            "naac": {"grade": None, "cgpa": None, "cycle": None,
                     "not_applicable_reason": None},
            "data_sources": {
                "identity": f"State CET Cell, Maharashtra {int(r.year)}",
                "programs": programs["source"],
                "ranking": f"NIRF {nirf_block['ranking_year']}" if nirf_block else None,
                "placement": (f"NIRF {placement['ranking_year']} (AY {placement['academic_year']})"
                              if placement else None),
                "accreditation": None,
            },
        })
    print(f"  mhtcet rows {len(mh_rows)}"
          f"  with NIRF {sum(1 for x in mh_rows if x['nirf'])}"
          f"  with placement {sum(1 for x in mh_rows if x['placement'])}"
          f"  with district {sum(1 for x in mh_rows if x['district'])}"
          f"  branches career-linked {sum(1 for x in mh_rows for p in x['programs']['list'] if p['career_id'])}")
    rows += mh_rows

    # ── the nine state / CLAT spines ─────────────────────────────────────────
    spines = build_state_spines(client)
    nirf_all = client.query(f"""
    SELECT institute_id, institute_name, city, state, ranking_category, ranking_year,
           nirf_rank, overall_score
    FROM `{D}.nirf_fact_rankings`
    WHERE nirf_rank IS NOT NULL
      AND ranking_category IN ('Engineering', 'Pharmacy', 'Architecture and Planning', 'Law')
    """).to_dataframe()
    nirf_all_by_id = {iid: g.sort_values("ranking_year", ascending=False)
                      for iid, g in nirf_all.groupby("institute_id")}
    place_all = client.query(f"""
    SELECT p.institute_id, p.edition_year AS ranking_year,
           p.graduating_academic_year AS academic_year, p.median_salary,
           {ENG_UG5_COLS},
           {ENG_UG_INTAKE_COL}, p.discipline
    FROM `{D}.nirf_fact_dcs_placements` p
    {ENG_UG_INTAKE_JOIN}
    {ENG_UG5_JOIN}
    WHERE ((p.discipline IN ('Engineering', 'Pharmacy') AND p.program_level = 'UG-4Y')
           OR (p.discipline = 'Law' AND p.program_level = 'UG-5Y'))
      AND NOT p.superseded
      AND p.median_salary IS NOT NULL AND p.median_salary > 0
      AND p.graduated_on_time IS NOT NULL AND p.graduated_on_time > 0
    """).to_dataframe()
    place_all_by_id = {iid: g.sort_values(["ranking_year", "academic_year"], ascending=False)
                       for iid, g in place_all.groupby("institute_id")}
    # Most state-counselling colleges were never in NIRF's exact-rank list,
    # only its 101-300 bands, which carry a name and city but no id. Bands
    # from the last two editions attach by name within the state (older ones
    # would be stale). Placements do NOT fall back to a name match on the
    # filings: they carry no state, and exact names repeat across states
    # (CBIT Hyderabad vs CBIT Proddatur; Centurion's Odisha vs AP campus).
    state_bands = client.query(f"""
    SELECT institute_name, state, ranking_year, rank_band
    FROM `{D}.nirf_fact_rankings`
    WHERE ranking_category = 'Engineering' AND rank_band IS NOT NULL
      AND ranking_year >= {LATEST_NIRF - 1}""").to_dataframe()

    spine_rows = []
    for exam, sp in STATE_SPECS.items():
        allc, prog = spines[exam]
        # synthetic code where the source has none, so the matcher has a key
        def cid_of(row):
            c = row.college_code
            if sp.get("key_by_name") or not (isinstance(c, str) and c and c != "None"):
                # MP DTE's "Technocrats Institute of Technology (Excellence)"
                # is not "Technocrats Institute of Technology": its bracket
                # stays in the key
                nm = (re.sub(r"[()]", " ", str(row.college_name)) if sp.get("key_keeps_brackets")
                      else row.college_name)
                return _mnorm(nm)[:60]
            return c
        if exam == "KCET":
            # KEA's pharmacy and agriculture lists print the postal address
            # after the name ("Mallige College of Pharmacy,#71, silvepura,
            # chikkabanavara, Bangalore"): the card keeps the name and its
            # town; the printed name stays searchable (aka), so predictor
            # rows still find the card
            allc = allc.assign(raw_name=allc.college_name,
                               college_name=[_kcet_name(n, st) for n, st in zip(allc.college_name, allc.stream)])
            prog = prog.assign(college_name=[_kcet_name(n, st) for n, st in zip(prog.college_name, prog.stream)])
        allc = allc.assign(college_code=[cid_of(r) for r in allc.itertuples()])
        prog = prog.assign(college_code=[cid_of(r) for r in prog.itertuples()])
        # one code, two spellings across phases/rounds (KEAM's "TVE") — same
        # college; keep one row, the programme rows already share the code
        # (or one name key, two spellings: GUJCET's "SHARDA SCHOOL OF PHARMACY
        # (DIPLOMA) ,GANDHINAGAR" is the B.Pharm college's card; the other
        # spelling stays searchable, so predictor rows printing it link here)
        spellings = allc.groupby("college_code").college_name.agg(lambda v: sorted({str(x) for x in v}))
        if "raw_name" in allc:
            raw_sp = allc.groupby("college_code").raw_name.agg(lambda v: {str(x) for x in v})
            spellings = pd.Series({c: sorted(set(v) | raw_sp.get(c, set())) for c, v in spellings.items()})
        allc = allc.drop_duplicates(subset=["college_code"], keep="first")
        # a source whose course names need a hand map (Bihar's) names each
        # course's branch, discipline, degree and length there
        course_map = globals()[sp["course_map"]] if sp.get("course_map") else None
        if course_map is not None:
            unknown = set(prog.branch.astype(str)) - set(course_map)
            assert not unknown, f"{exam}: courses not in {sp['course_map']}: {sorted(unknown)}"

        def prog_info(x):
            """(branch shown, discipline, degree, years) of a programme row."""
            if course_map is not None:
                return course_map[str(x.branch)]
            disc, degree, years = discipline_of_program(x.branch, x.stream if sp["stream"] else None)
            return (sp.get("branch_labels", {}).get(str(x.branch), str(x.branch)), disc, degree, years)
        if sp.get("label_priority") and len(prog):
            # one row per course: the first merit list in label_priority
            # that fills it (UGEAC before BCECE PCM's leftover seats)
            order = {lab: i for i, lab in enumerate(sp["label_priority"])}
            assert set(prog.rank_label) <= set(order), set(prog.rank_label) - set(order)
            prog = prog.assign(_shown=[prog_info(x)[0] for x in prog.itertuples()],
                               _pri=prog.rank_label.map(order))
            prog = (prog.sort_values(["college_code", "_shown", "_pri"])
                        .drop_duplicates(subset=["college_code", "_shown"], keep="first")
                        .drop(columns=["_shown", "_pri"]))
        prog_by_code = {c: g for c, g in prog.groupby("college_code")}
        careers_here = careers_by_spine[exam]

        # NIRF within this state (CLAT: Law list, all states)
        if sp["state"]:
            nirf_here = nirf_all[(nirf_all.state == sp["state"])
                                 & (nirf_all.ranking_category != "Law")]
            if sp.get("nirf_cats"):
                nirf_here = nirf_here[nirf_here.ranking_category.isin(sp["nirf_cats"])]
        else:
            nirf_here = nirf_all[nirf_all.ranking_category == "Law"]
        places = None
        if not sp["state"]:
            places = {iid: list(dict.fromkeys(
                          str(x) for x in list(g.city) + list(g.state) if x == x))
                      for iid, g in nirf_here.groupby("institute_id")}
        # each card's discipline (a college with no open-category row
        # still has its stream)
        disc_by_code = {}
        for code_, g_ in prog_by_code.items():
            disc_by_code[code_] = {prog_info(x)[1] for x in g_.itertuples()}
        for x in allc.itertuples():
            if not disc_by_code.get(x.college_code):
                disc_by_code[x.college_code] = {discipline_of_program("", x.stream if sp["stream"] else None)[0]}
        if len(sp.get("nirf_cats") or []) > 1:
            # a list's ids go to cards of that list's discipline only:
            # Nirma University's id is the Institute of Technology on the
            # Engineering list and the Institute of Pharmacy on the Pharmacy one
            code_by_nirf = {}
            for cat in sp["nirf_cats"]:
                discs = {d for d, c in _DISC_NIRF.items() if c == cat}
                sub = allc[[bool(disc_by_code[c] & discs) for c in allc.college_code]]
                code_by_nirf.update(match_nirf_to_mhtcet(
                    nirf_here[nirf_here.ranking_category == cat], sub, places))
        else:
            code_by_nirf = match_nirf_to_mhtcet(nirf_here, allc, places)
        if exam == "KCET":
            # a pharmacy / agriculture college takes a NIRF rank by name only
            # when NIRF's town is in its name: "KLE College of Pharmacy" is
            # Belagavi's, not Gadag's; "College of Pharmacy-Bangalore" is not
            # PES's. Engineering matches are left as they were.
            city_of = {iid: {str(x) for x in g.city if x == x}
                       for iid, g in nirf_here.groupby("institute_id")}
            for iid, code in list(code_by_nirf.items()):
                if "Engineering" in disc_by_code[code]:
                    continue
                hay = _town_key(" ".join(spellings.get(code, [])))
                cities = city_of.get(iid) or set()
                if not cities or not any(_town_key(c) and _town_key(c) in hay for c in cities):
                    del code_by_nirf[iid]
        nirf_ids_by_code = {}
        for iid, code in code_by_nirf.items():
            nirf_ids_by_code.setdefault(code, set()).add(iid)
        bands_by_code = {}
        if sp["state"]:
            bh = state_bands[state_bands.state == sp["state"]]
            band_frame = pd.DataFrame({"institute_id": ["band:" + n for n in bh.institute_name],
                                       "institute_name": bh.institute_name}).drop_duplicates()
            # the bands are NIRF's Engineering list: engineering cards only
            eng = allc[["Engineering" in disc_by_code[c] for c in allc.college_code]]
            for bid, code in match_nirf_to_mhtcet(band_frame, eng).items():
                g_b = bh[bh.institute_name == bid[5:]]
                bands_by_code.setdefault(code, []).extend(
                    (int(x.ranking_year), x.rank_band) for x in g_b.itertuples())
            # hand-checked pairs the name match can't make
            code_by_name = dict(zip(allc.college_name, allc.college_code))
            for college_name, band_name in sp.get("band_pins", {}).items():
                code = code_by_name.get(college_name)
                g_b = bh[bh.institute_name == band_name]
                if code is None or g_b.empty:
                    print(f"  ! band pin unused: {college_name!r} -> {band_name!r}")
                    continue
                bands_by_code.setdefault(code, []).extend(
                    (int(x.ranking_year), x.rank_band) for x in g_b.itertuples())

        n_nirf = n_place = 0
        for r in allc.itertuples():
            nids = nirf_ids_by_code.get(r.college_code, set())
            nirf_block = None
            pg = prog_by_code.get(r.college_code)
            card_discs = disc_by_code[r.college_code]
            frames = [nirf_all_by_id[n] for n in nids if n in nirf_all_by_id]
            if sp.get("nirf_cats"):
                # only the lists this spine's colleges belong to, and of
                # those only the card's own (a pharmacy college is ranked on
                # the Pharmacy list, never the Engineering one)
                cats = [c for c in sp["nirf_cats"]
                        if len(sp["nirf_cats"]) == 1 or c in {_DISC_NIRF.get(d) for d in card_discs}]
                frames = [f[f.ranking_category.isin(cats)] for f in frames]
                frames = [f for f in frames if not f.empty]
            if frames:
                top_cat, g = _latest_nirf(frames)
                top = g.iloc[0]
                nirf_block = {
                    "category": "Architecture" if top_cat.startswith("Architecture") else top_cat,
                    "rank": int(top.nirf_rank),
                    "score": (round(float(top.overall_score), 2)
                              if top.overall_score == top.overall_score else None),
                    "ranking_year": int(top.ranking_year),
                    "rank_history": [
                        {"year": int(x.ranking_year), "rank": int(x.nirf_rank),
                         "score": (round(float(x.overall_score), 2)
                                   if x.overall_score == x.overall_score else None)}
                        for x in g.head(6).itertuples()
                    ],
                }
                n_nirf += 1
            # the bands are NIRF's Engineering list
            band_hits = (bands_by_code.get(r.college_code, [])
                         if "Engineering" in card_discs else [])
            if band_hits:
                by, bb = max(band_hits)
                if nirf_block is None:
                    # band-only: no exact rank, no score, no history
                    nirf_block = {"category": "Engineering", "rank": None, "score": None,
                                  "ranking_year": by, "rank_history": [],
                                  "latest_band": {"year": by, "band": bb}}
                    n_nirf += 1
                elif by > nirf_block["ranking_year"]:
                    nirf_block["latest_band"] = {"year": by, "band": bb}
            placement = None
            pframes = [place_all_by_id[n] for n in nids if n in place_all_by_id]
            if len(sp.get("nirf_cats") or []) > 1:
                # placement from the card's own discipline's filing
                pframes = [f[f.discipline.isin(card_discs)] for f in pframes]
                pframes = [f for f in pframes if not f.empty]

            if pframes:
                pr = pd.concat(pframes).sort_values(["ranking_year", "academic_year"],
                                                    ascending=False).iloc[0]
                def num(v, cast=float):
                    return None if v != v else cast(v)
                placed_n, higher_n, grad_n = (num(pr.students_placed, int),
                                              num(pr.higher_studies_selected, int),
                                              num(pr.graduated_on_time, int))
                pct = outcome = None
                if grad_n:
                    if placed_n is not None:
                        pct = round(placed_n / grad_n * 100, 1)
                    if placed_n is not None and higher_n is not None:
                        outcome = round(min(100.0, (placed_n + higher_n) / grad_n * 100), 1)
                placement = {
                    "median_salary": num(pr.median_salary, int),
                    "percentage_placed": pct,
                    "percentage_with_outcome": outcome,
                    "students_placed": placed_n,
                    "higher_studies_selected": higher_n,
                    "first_year_intake": num(pr.first_year_intake, int),
                    "includes_dual_degree": bool(getattr(pr, "includes_dual_degree", False)),
                    "academic_year": pr.academic_year,
                    "ranking_year": int(pr.ranking_year),
                    "source": f"NIRF {pr.discipline}, UG "
                              + ("5-year" if pr.discipline == "Law" else "4-year"),
                    "is_branch_specific": False,
                }
                n_place += 1

            g = pg
            lst, degrees, disciplines = [], set(), set()
            women_only = bool(g is not None and len(g) and g["women_only"].all())
            if g is not None:
                for x in g.itertuples():
                    shown, disc, degree, years = prog_info(x)
                    if exam == "CLAT":
                        degree, years, disc = str(x.branch), 5, "Law"
                    degrees.add(degree)
                    disciplines.add(disc)
                    closing = None if pd.isna(x.closing_rank) else int(x.closing_rank)
                    seats = None if pd.isna(x.seats) else int(x.seats)
                    entry = {
                        "branch": shown,
                        "years": years,
                        "degree": degree,
                        "indicative_closing_rank": closing,
                        "indicative_opening_rank": None,
                        "career_id": careers_here.get(str(x.branch)),
                    }
                    if seats is not None:
                        entry["seats"] = seats
                    # a women's college's rank is the Girls pool's: say so
                    if women_only and closing is not None:
                        entry["rank_label"] = "Girls' seats"
                    # the rank's own pool or merit list ("MP students'
                    # seats", "UGEAC rank (Bihar)"); a merit list that is
                    # not the card's exam's own rank is its rank_scale too,
                    # so Compare and Plans never read it as a JEE rank
                    if sp.get("label_sql") and closing is not None and x.rank_label:
                        entry["rank_label"] = x.rank_label
                        if sp.get("label_is_scale"):
                            entry["rank_scale"] = x.rank_label
                    lst.append(entry)
            lst.sort(key=lambda z: (z["indicative_closing_rank"] is None,
                                    z["indicative_closing_rank"] or 0, z["branch"]))
            year = None if pd.isna(r.year) else int(r.year)
            # a stream on its own cycle (year_by_stream) can give one card
            # ranks from two years: name both
            ys = sorted({int(v) for v in g["year"].dropna()}) if g is not None else []
            y_label = " and ".join(map(str, ys)) if len(ys) > 1 else year
            programs = {
                "count": len(lst),
                "degrees": sorted(degrees),
                "list": lst,
                "source": sp["source"].format(y=y_label),
                "rank_note": sp.get("rank_note") or f"Indicative open-category {sp['label']} closing rank.",
            }
            display = re.sub(r"\s+,", ",", re.sub(r"\s{2,}", " ", str(r.college_name))).strip()
            others = [n for n in spellings.get(r.college_code, []) if n != r.college_name]
            state = getattr(r, "state_v", None) or sp["state"]
            for part, st in sp.get("state_by_name", {}).items():
                if part in display:
                    state = st
            if exam == "CLAT":
                state = next((st for city, st in NLU_CITY_STATE.items() if city in display), None)
            ka_district = (_kcet_town(getattr(r, "raw_name", r.college_name))[1]
                           if exam == "KCET" else None)
            # the source's own AISHE code (Bihar's, each checked by name and
            # district): the card takes that record, never a name match
            src_aishe = getattr(r, "aishe_v", None)
            src_aishe = src_aishe if isinstance(src_aishe, str) and src_aishe not in ("", "None") else None
            # the exams and counselling of the lists the card's ranks are on
            labels = {p.get("rank_label") for p in lst} - {None}
            exams_here = sorted({sp.get("label_exam", {}).get(lab, sp["label"]) for lab in labels}) or [sp["label"]]
            counselling = next((c for lab, c in sp.get("label_counselling", {}).items() if lab in labels),
                               sp["counselling"])
            spine_rows.append({
                # the town's district, for the AISHE match's place check
                # (dropped before the file is written)
                "_ka_district": ka_district,
                "college_id": f"{sp['map_exam'].lower()}:{r.college_code}",
                "aishe_code": src_aishe,
                "_aishe_from_source": bool(src_aishe),
                "name": display,
                "display_name": display,
                "state": state,
                # CLAT's NLU states come from a hand-checked city list, not
                # a guess — no "inferred" star
                "state_is_inferred": False,
                "district": (r.district if isinstance(r.district, str) and r.district
                             and r.district != "None"
                             else ka_district),
                "kind": "Women's college" if women_only else None,
                "management": (r.college_type if isinstance(r.college_type, str)
                               and r.college_type not in ("None", "Unknown") else None),
                # sources without a college type: the spec says what every
                # college in it is (the NLUs, Chandigarh's institutes, HBTU)
                "ownership": (sp.get("ownership_by_type", {}).get(r.college_type)
                              or generic_ownership(r.college_type)
                              or sp.get("ownership_by_name", {}).get(r.college_name)
                              or sp.get("ownership")
                              or ("Public" if exam == "KCET"
                                  and _KA_STATE_FARM_COLLEGE.match(display) else None)),
                "disciplines": (sorted(disciplines)[:4] or (["Law"] if exam == "CLAT" else [])
                                or (sorted(card_discs) if sp["stream"] else [])),
                "year_established": None,
                "website": None,
                "university": (r.university if isinstance(r.university, str)
                               and r.university != "None" else None),
                "entrance_exams": exams_here,
                "counselling": counselling,
                "programs": programs,
                "nirf": nirf_block,
                "ug_gender": None,
                "fees": None,
                "placement": placement,
                "naac": {"grade": None, "cgpa": None, "cycle": None,
                         "not_applicable_reason": None},
                "data_sources": {
                    "identity": programs["source"],
                    "programs": programs["source"],
                    "ranking": f"NIRF {nirf_block['ranking_year']}" if nirf_block else None,
                    "placement": (f"NIRF {placement['ranking_year']} (AY {placement['academic_year']})"
                                  if placement else None),
                    "accreditation": None,
                },
            })
            if others:
                spine_rows[-1]["aka"] = others
        print(f"  {exam}: {len(allc)} rows, NIRF {n_nirf}, placement {n_place}")
    rows += spine_rows

    # ── DU (CUET-UG) and IISER (IAT) ────────────────────────────────────────
    # DU publishes minimum allocation SCORES (higher = harder), not ranks:
    # they ride `indicative_min_score`, never the rank field. IISER closing
    # ranks are IAT overall ranks (loosest across rounds, UR).
    import re as _re
    careers_file_ids = {c["career_id"] for c in json.load(open("public/data/careers/careers.json"))}
    PROGRAM_CAREER = [  # first keyword hit wins; only ids that exist are used
        (r"b\.?\s?com|commerce|accounting", "commerce"),
        (r"economic", "economics"), (r"psycholog", "psychology"),
        (r"political", "political-science"), (r"histor", "history"),
        (r"english", "english"), (r"journalism|mass comm", "journalism"),
        (r"social work", "social-work"), (r"elementary education|b\.el\.ed", "teaching"),
        (r"computer science|informatics|data science", "computer-science-information-technology"),
        (r"biomedical", "biomedical-engineering"), (r"biochem", "biochemistry"),
        (r"botany", "botany"), (r"zoology", "zoology"), (r"microbio|life science|biolog", "biology"),
        (r"physics", "physics"), (r"chemistry|chemical engineering", "chemistry"),
        (r"mathemat|\bmaths\b|statistic", "mathematics"), (r"music", "music"),
        (r"\bllb\b|law", "law-llb"), (r"pharmacy|pharm", "pharmacy"),
        (r"b\.?ed\b|education", "teaching"), (r"agricultur", "agriculture"),
        (r"geolog", "geology-geophysics-geological-technology"), (r"sociolog", "sociology"),
        (r"bba|\bmba\b|management studies|business administration", "business-administration-mba"),
        (r"software", "computer-science-information-technology"),
        (r"food technology", "food-engineering"),
        (r"electrical engineering", "electrical-electronics-communications-engineering"),
        (r"bs-ms|computational", "natural-science"),
    ]
    def career_of_program(name):
        n = name.lower()
        if "chemical engineering" in n:
            return "chemical-engineering" if "chemical-engineering" in careers_file_ids else None
        for pat, cid in PROGRAM_CAREER:
            if _re.search(pat, n):
                return cid if cid in careers_file_ids else None
        return None

    du = client.query(f"""
    SELECT college_name, program_name,
           MAX(IF(category = 'UR', min_allocation_score, NULL)) AS ur_score
    FROM `{D}.ducuet_fact_cutoffs` GROUP BY 1, 2""").to_dataframe()
    iiser = client.query(f"""
    SELECT institute, program_name, MAX(IF(category = 'UR', closing_rank, NULL)) AS ur_rank,
           MAX(year) AS year
    FROM `{D}.iiser_fact_cutoffs` GROUP BY 1, 2""").to_dataframe()
    nirf_extra = client.query(f"""
    SELECT institute_id, institute_name, state, ranking_category, ranking_year,
           nirf_rank, overall_score
    FROM `{D}.nirf_fact_rankings`
    WHERE nirf_rank IS NOT NULL
      AND ranking_category IN ('College', 'Research Institutions', 'Overall',
                               'Agriculture and Allied Sectors', 'University')""").to_dataframe()
    nirf_extra_by_id = {iid: g.sort_values("ranking_year", ascending=False)
                        for iid, g in nirf_extra.groupby("institute_id")}

    nirf_ids_by_name = {}

    # NIRF's College list (first-party DCS since Sep 2026): UG 3-year pools
    # BA/BSc/BCom
    college_place = client.query(f"""
    SELECT institute_id, edition_year AS ranking_year,
           graduating_academic_year AS academic_year, median_salary,
           graduated_on_time, students_placed, higher_studies_selected,
           first_year_intake
    FROM `{D}.nirf_fact_dcs_placements`
    WHERE discipline = 'College' AND program_level = 'UG-3Y'
      AND NOT superseded
      AND median_salary IS NOT NULL AND median_salary > 0
      AND graduated_on_time IS NOT NULL AND graduated_on_time > 0""").to_dataframe()
    college_place_by_id = {iid: g.sort_values(["ranking_year", "academic_year"], ascending=False)
                           for iid, g in college_place.groupby("institute_id")}

    def placement_for(name):
        frames = [college_place_by_id[i] for i in nirf_ids_by_name.get(name, ()) if i in college_place_by_id]
        if not frames:
            return None
        pr = pd.concat(frames).sort_values(["ranking_year", "academic_year"], ascending=False).iloc[0]
        num = lambda v: None if pd.isna(v) else int(v)
        placed, higher, grad = num(pr.students_placed), num(pr.higher_studies_selected), num(pr.graduated_on_time)
        pct = outcome = None
        if grad:
            if placed is not None:
                pct = round(placed / grad * 100, 1)
            if placed is not None and higher is not None:
                outcome = round(min(100.0, (placed + higher) / grad * 100), 1)
        return {
            "median_salary": num(pr.median_salary),
            "percentage_placed": pct,
            "percentage_with_outcome": outcome,
            "students_placed": placed,
            "higher_studies_selected": higher,
            "first_year_intake": num(pr.first_year_intake),
            "academic_year": pr.academic_year,
            "ranking_year": int(pr.ranking_year),
            "source": "NIRF College, UG 3-year",
            "is_branch_specific": False,
        }

    def nirf_block_for(names, cats, state=None):
        pool = nirf_extra[nirf_extra.ranking_category.isin(cats)]
        if state:
            pool = pool[pool.state == state]
        frame = pd.DataFrame({"college_code": names, "college_name": names})
        ids = match_nirf_to_mhtcet(pool, frame)
        by_name = {}
        for iid, nm in ids.items():
            by_name.setdefault(nm, set()).add(iid)
        out = {}
        nirf_ids_by_name.update(by_name)
        for nm, iids in by_name.items():
            g = pd.concat([nirf_extra_by_id[i] for i in iids if i in nirf_extra_by_id])
            g = g[g.ranking_category.isin(cats)]
            # prefer the first category in `cats` the college is ranked in
            for cat in cats:
                gc = g[g.ranking_category == cat].drop_duplicates(subset=["ranking_year"]).sort_values("ranking_year", ascending=False)
                if len(gc):
                    top = gc.iloc[0]
                    out[nm] = {
                        "category": ("Research" if cat.startswith("Research")
                                     else "Agriculture" if cat.startswith("Agriculture") else cat),
                        "rank": int(top.nirf_rank),
                        "score": round(float(top.overall_score), 2) if top.overall_score == top.overall_score else None,
                        "ranking_year": int(top.ranking_year),
                        "rank_history": [{"year": int(x.ranking_year), "rank": int(x.nirf_rank),
                                          "score": round(float(x.overall_score), 2) if x.overall_score == x.overall_score else None}
                                         for x in gc.head(6).itertuples()],
                    }
                    break
        return out

    def base_row(cid, name, state, exam, counselling, programs, nirf_block, disciplines, source):
        return {
            "college_id": cid, "aishe_code": None, "name": name, "display_name": name,
            "state": state, "state_is_inferred": False, "district": None,
            "kind": None, "management": None,
            "ownership": "Public", "disciplines": disciplines, "year_established": None,
            "website": None, "university": None, "entrance_exams": [exam],
            "counselling": counselling, "programs": programs, "nirf": nirf_block,
            "ug_gender": None, "fees": None, "placement": None,
            "naac": {"grade": None, "cgpa": None, "cycle": None, "not_applicable_reason": None},
            "data_sources": {"identity": source, "programs": source,
                             "ranking": f"NIRF {nirf_block['ranking_year']}" if nirf_block else None,
                             "placement": None, "accreditation": None},
        }

    # each CUET course's rule (which papers it adds up, out of what), from
    # the predictor's data: the card shows "226 / 250" and the papers
    CUET_RULE = {(x["University"], x["Academic Program Name"]): x["Rule"]
                 for x in json.load(open("public/data/CUET/cuet_data.json"))}
    du = du.assign(college_name=du.college_name.str.replace("Hansraj", "Hans Raj", regex=False))
    du_names = sorted(du.college_name.unique())
    du_nirf = nirf_block_for(du_names, ["College", "Overall"], state="Delhi")
    du_rows = []
    for nm, g in du.groupby("college_name"):
        lst = []
        for x in g.itertuples():
            deg = _re.match(r"^(B\.?\s?[A-Za-z.]+(?:\s*\((?:Hons|Prog)\.?\))?)", x.program_name)
            lst.append({"branch": x.program_name, "years": 3 if "B.Tech" not in x.program_name else 4,
                        "degree": deg.group(1).strip() if deg else "UG",
                        "indicative_closing_rank": None, "indicative_opening_rank": None,
                        "indicative_min_score": None if pd.isna(x.ur_score) else round(float(x.ur_score), 1),
                        "cuet_rule": CUET_RULE.get(("Delhi University", x.program_name)),
                        "career_id": career_of_program(x.program_name)})
        lst.sort(key=lambda z: (z["indicative_min_score"] is None, -(z["indicative_min_score"] or 0), z["branch"]))
        disc = sorted({("Commerce" if "com" in p["branch"].lower() else
                        "Science" if "b.sc" in p["branch"].lower() else "Arts") for p in lst})
        programs = {"count": len(lst), "degrees": sorted({p["degree"] for p in lst}), "list": lst,
                    "source": "DU CSAS 2025, rounds 1-3",
                    "rank_note": "Lowest open-category CUET score that got a seat (out of about 1000 for most courses)."}
        # full-name slug: DU lists day and evening colleges separately
        # ("Satyawati College" / "… (Evening)"), and _mnorm drops brackets
        du_rows.append(base_row("du:" + re.sub(r"[^a-z0-9]+", "-", nm.lower()).strip("-")[:70], re.sub(r"\s+", " ", nm).strip(), "Delhi",
                                "CUET (UG)", "DU CSAS (CUET-UG)", programs, du_nirf.get(nm), disc,
                                "University of Delhi CSAS 2025"))
        du_rows[-1]["_nirf_name"] = nm

    for r in du_rows:
        pl = placement_for(r["_nirf_name"]) if r.get("_nirf_name") else None
        r.pop("_nirf_name", None)
        if pl:
            r["placement"] = pl
            r["data_sources"]["placement"] = f"NIRF {pl['ranking_year']} (AY {pl['academic_year']})"
    ii_names = sorted(iiser.institute.unique())
    long_names = {n: n.replace("IISER", "Indian Institute of Science Education and Research") for n in ii_names}
    ii_nirf_long = nirf_block_for(list(long_names.values()), ["Research Institutions", "Overall"])
    iiser_state = {"Berhampur": "Odisha", "Bhopal": "Madhya Pradesh", "Kolkata": "West Bengal",
                   "Mohali": "Punjab", "Pune": "Maharashtra", "Thiruvananthapuram": "Kerala",
                   "Tirupati": "Andhra Pradesh"}
    ii_rows = []
    for inst, g in iiser.groupby("institute"):
        lst = []
        for x in g.itertuples():
            prog = x.program_name.replace(inst, "").strip()
            deg = "B.Tech" if prog.startswith("B.Tech") else "BS-MS" if prog.startswith("BS-MS") else "BS"
            lst.append({"branch": prog, "years": 5 if deg == "BS-MS" else 4, "degree": deg,
                        "indicative_closing_rank": None if pd.isna(x.ur_rank) else int(x.ur_rank),
                        "indicative_opening_rank": None,
                        "career_id": career_of_program(prog)})
        lst.sort(key=lambda z: (z["indicative_closing_rank"] is None, z["indicative_closing_rank"] or 0))
        programs = {"count": len(lst), "degrees": sorted({p["degree"] for p in lst}), "list": lst,
                    "source": "IISER admissions 2025, rounds 1-9",
                    "rank_note": "Indicative open-category IAT overall closing rank."}
        city = inst.replace("IISER ", "")
        disc = sorted({"Engineering" if p["degree"] == "B.Tech" else "Science" for p in lst})
        ii_rows.append(base_row(f"iiser:{city.lower()}", inst.replace("IISER", "Indian Institute of Science Education and Research"),
                                iiser_state.get(city), "IAT", "IISER Joint Admissions (IAT)",
                                programs, ii_nirf_long.get(long_names[inst]), disc,
                                "IISER Admissions 2025"))
    print(f"  DU rows {len(du_rows)} (NIRF {sum(1 for r in du_rows if r['nirf'])}),"
          f" IISER rows {len(ii_rows)} (NIRF {sum(1 for r in ii_rows if r['nirf'])}),"
          f" career-linked DU programmes {sum(1 for r in du_rows for p in r['programs']['list'] if p['career_id'])}"
          f"/{sum(r['programs']['count'] for r in du_rows)}")
    # ── ICAR-UG (CUET): 72 agricultural universities ───────────────────────
    # Cutoffs are CUET MARKS (three subjects, of 750; higher = harder), so
    # they ride indicative_min_score like DU. ICAR's ranks are stream-wise
    # and not comparable, so none are shown. Open number = lowest UR marks
    # allotted, over home states and all five rounds.
    icar = client.query(f"""
    SELECT university, ANY_VALUE(university_city) AS city,
           ANY_VALUE(university_state) AS state, course, course_raw,
           MIN(IF(category = 'UR', marks_start, NULL)) AS ur_marks
    FROM `{D}.icarug_fact_cutoffs` GROUP BY university, course, course_raw""").to_dataframe()
    icar_careers = career_lookup("ICAR-UG")
    ICAR_DISC = [(r"B\.Tech", "Engineering"), (r"Fisheries", "Fisheries"),
                 (r"Community Science|Nutrition", "Science")]
    def icar_disc(course):
        return next((d for pat, d in ICAR_DISC if _re.search(pat, course)), "Agriculture")
    icar_nirf = nirf_block_for(sorted(icar.university.unique()),
                               ["Agriculture and Allied Sectors", "University", "Overall"])
    icar_rows = []
    for uni, g in icar.groupby("university"):
        lst = [{"branch": x.course, "years": 4,
                "degree": x.course.split(" ")[0] if not x.course.startswith("B.Sc. (Hons.)") else "B.Sc. (Hons.)",
                "indicative_closing_rank": None, "indicative_opening_rank": None,
                "indicative_min_score": None if pd.isna(x.ur_marks) else round(float(x.ur_marks), 1),
                "score_max": 750,
                "career_id": icar_careers.get(x.course_raw)}
               for x in g.itertuples()]
        lst.sort(key=lambda z: (z["indicative_min_score"] is None, -(z["indicative_min_score"] or 0), z["branch"]))
        programs = {"count": len(lst), "degrees": sorted({p["degree"] for p in lst}), "list": lst,
                    "source": "ICAR-UG counselling 2025, rounds 1-4 and mop-up",
                    "rank_note": "Lowest open-category CUET marks that got a seat (three subjects, out of 750)."}
        row = base_row("icar:" + re.sub(r"[^a-z0-9]+", "-", uni.lower()).strip("-")[:70], uni,
                       g.state.iloc[0], "CUET (UG)", "ICAR-UG counselling (CUET)", programs,
                       icar_nirf.get(uni), sorted({icar_disc(c) for c in g.course})[:4],
                       "ICAR-UG counselling 2025")
        row["district"] = g.city.iloc[0]
        icar_rows.append(row)
    print(f"  ICAR rows {len(icar_rows)} (NIRF {sum(1 for r in icar_rows if r['nirf'])}),"
          f" career-linked programmes {sum(1 for r in icar_rows for p in r['programs']['list'] if p['career_id'])}"
          f"/{sum(r['programs']['count'] for r in icar_rows)}")
    # ── BHU UG (CUET): BHU's faculties and admitted colleges ───────────────
    # Scores are BHU's CUET-based merit score, on each programme's own scale
    # (B.A. up to ~374, B.Sc. ~637): indicative_min_score, like DU. Paid /
    # special fee seats are separate pools with their own rows. Names carry
    # the university ("Faculty of Arts, Banaras Hindu University").
    bhu = client.query(f"""
    SELECT college, kind, city, program, fee_type,
           MIN(IF(category = 'UR', min_score, NULL)) AS ur_score
    FROM `{D}.bhuug_fact_cutoffs` GROUP BY 1, 2, 3, 4, 5""").to_dataframe()
    bhu_uni = nirf_block_for(["Banaras Hindu University"], ["University", "Overall"]).get("Banaras Hindu University")
    bhu_colleges = nirf_block_for(sorted(bhu[bhu.kind == "BHU admitted college"].college.str.replace(r", Varanasi \(BHU\)$", "", regex=True).unique()),
                                  ["College"], state="Uttar Pradesh")
    BHU_DEGREE = [(r"^Bachelor of Arts and Bachelor of Legislative Law", "B.A. LL.B. (Hons.)", 5, "Law"),
                  (r"^Bachelor of Technology", "B.Tech", 4, "Engineering"),
                  (r"^Bachelor of Commerce \(Honours\)", "B.Com (Hons.)", 4, "Commerce"),
                  (r"^Bachelor of Commerce", "B.Com", 3, "Commerce"),
                  (r"^Bachelor of Science \(Honours\)", "B.Sc. (Hons.)", 4, "Science"),
                  (r"^Bachelor of Science", "B.Sc.", 3, "Science"),
                  (r"^Bachelor of Vocation", "B.Voc", 3, "Vocational"),
                  (r"^Bachelor of Arts \(Honours\)", "B.A. (Hons.)", 4, "Arts"),
                  # the Sanskrit faculty's four-year honours degree
                  (r"^Shastri \(Honours\)", "Shastri (Hons.)", 4, "Arts"),
                  (r"^Bachelor of", "UG", 3, "Arts")]
    def bhu_degree(prog):
        hit = next(((d, y, disc) for pat, d, y, disc in BHU_DEGREE if _re.search(pat, prog)), None)
        if hit is None:
            raise SystemExit(f"BHU programme with no degree rule: {prog!r}")
        return hit
    FEE_LABEL = {"paid": " (paid seat)", "special": " (special fee seat)"}
    bhu_rows = []
    for col, g in bhu.groupby("college"):
        lst, discs = [], set()
        for x in g.itertuples():
            deg, yrs, disc = bhu_degree(x.program)
            discs.add(disc)
            lst.append({"branch": x.program + FEE_LABEL.get(x.fee_type, ""), "years": yrs, "degree": deg,
                        "indicative_closing_rank": None, "indicative_opening_rank": None,
                        "indicative_min_score": None if pd.isna(x.ur_score) else round(float(x.ur_score), 1),
                        "cuet_rule": CUET_RULE.get(("BHU", x.program)),
                        "career_id": career_of_program(x.program)})
        lst.sort(key=lambda z: (z["indicative_min_score"] is None, -(z["indicative_min_score"] or 0), z["branch"]))
        programs = {"count": len(lst), "degrees": sorted({p["degree"] for p in lst}), "list": lst,
                    "source": "BHU UG admission 2025, Round 1 and Spot Round 2",
                    "rank_note": "Lowest open-category BHU merit score (from CUET) that got a seat; each programme has its own scale."}
        own = g.kind.iloc[0] == "BHU faculty"
        nirf = bhu_uni if own else bhu_colleges.get(col.replace(", Varanasi (BHU)", ""))
        row = base_row("bhu:" + re.sub(r"[^a-z0-9]+", "-", col.lower()).strip("-")[:70], col, "Uttar Pradesh",
                       "CUET (UG)", "BHU UG admission (CUET)", programs, nirf, sorted(discs)[:4],
                       "BHU UG admission 2025")
        row["district"] = g.city.iloc[0]
        row["university"] = "Banaras Hindu University"
        if not own:
            # admitted colleges (DAV PG, Arya Mahila, Vasanta, Vasant Kanya)
            # are government-aided, not BHU itself
            row["ownership"] = "Government-aided"
        bhu_rows.append(row)
    print(f"  BHU rows {len(bhu_rows)} (NIRF {sum(1 for r in bhu_rows if r['nirf'])}),"
          f" career-linked programmes {sum(1 for r in bhu_rows for p in r['programs']['list'] if p['career_id'])}"
          f"/{sum(r['programs']['count'] for r in bhu_rows)}")
    # ── University of Allahabad (CUET): UG programmes on its JoSAA card ────
    # (U-0548, the J.K. Institute B.Tech), as for JNU: the programmes table
    # shows a rank column and a CUET column side by side.
    # Open number = loosest 2025 UR round; "All" admitted -> no number.
    ald = client.query(f"""
    SELECT program, MIN(IF(category = 'UR' AND NOT all_admitted, cutoff, NULL)) AS ur_cutoff
    FROM `{D}.allahabadug_fact_cutoffs` WHERE year = 2025 GROUP BY 1""").to_dataframe()
    ALD_DEGREE = [(r"^B\.A\.", "B.A.", 3, "Arts"), (r"^B\.Com", "B.Com", 3, "Commerce"),
                  (r"^B\.Sc\.", "B.Sc.", 3, "Science"), (r"^BBA-MBA", "BBA-MBA", 5, "Management"),
                  (r"^Disaster", "Integrated", 5, "Science"), (r"^B\.Voc", "B.Voc", 3, "Vocational"),
                  (r"^B\.P\.A", "B.P.A.", 3, "Arts"), (r"^Family", "B.Sc. & M.Sc.", 5, "Science")]
    lst, discs = [], set()
    for x in ald.itertuples():
        deg, yrs, disc = next((d, y, dd) for pat, d, y, dd in ALD_DEGREE if _re.search(pat, x.program))
        discs.add(disc)
        lst.append({"branch": x.program, "years": yrs, "degree": deg,
                    "indicative_closing_rank": None, "indicative_opening_rank": None,
                    "indicative_min_score": None if pd.isna(x.ur_cutoff) else round(float(x.ur_cutoff), 1),
                    "cuet_rule": CUET_RULE.get(("University of Allahabad", x.program)),
                    "career_id": career_of_program(x.program)})
    lst.sort(key=lambda z: (z["indicative_min_score"] is None, -(z["indicative_min_score"] or 0), z["branch"]))
    ald_row = base_row("ald:university-of-allahabad", "University of Allahabad, Prayagraj", "Uttar Pradesh",
                       "CUET (UG)", "University of Allahabad UG admission (CUET)",
                       {"count": len(lst), "degrees": sorted({p["degree"] for p in lst}), "list": lst,
                        "source": "University of Allahabad UG admission 2025, all rounds",
                        "rank_note": "Lowest open-category CUET marks (of 750) that got a seat."},
                       nirf_block_for(["University of Allahabad"], ["University", "Overall"]).get("University of Allahabad"),
                       sorted(discs)[:4], "University of Allahabad UG admission 2025")
    ald_progs, ald_discs, ald_nirf = lst, discs, ald_row["nirf"]
    print(f"  Allahabad: {len(lst)} CUET programmes")
    # ── Central University of South Bihar (CUET): one card ────────────────
    cusb = client.query(f"""
    SELECT program, MIN(IF(category = 'UR' AND NOT all_admitted, cutoff, NULL)) AS ur_cutoff
    FROM `{D}.cusbug_fact_cutoffs` GROUP BY 1""").to_dataframe()
    CUSB_DEGREE = [(r"B\.Ed", "B.A./B.Sc. B.Ed.", 4, "Education"), (r"Agriculture", "B.Sc. (Hons.)", 4, "Agriculture"),
                   (r"LLB", "Law (integrated)", 5, "Law"), (r"Pharmacy", "D.Pharm", 2, "Pharmacy"),
                   (r"UG-PG", "Integrated UG-PG", 5, "Science")]
    lst, discs = [], set()
    for x in cusb.itertuples():
        deg, yrs, disc = next((d, y, dd) for pat, d, y, dd in CUSB_DEGREE if _re.search(pat, x.program))
        discs.add(disc)
        lst.append({"branch": x.program, "years": yrs, "degree": deg,
                    "indicative_closing_rank": None, "indicative_opening_rank": None,
                    "indicative_min_score": None if pd.isna(x.ur_cutoff) else round(float(x.ur_cutoff), 1),
                    "cuet_rule": CUET_RULE.get(("Central University of South Bihar", x.program)),
                    "career_id": career_of_program(x.program)})
    lst.sort(key=lambda z: (z["indicative_min_score"] is None, -(z["indicative_min_score"] or 0), z["branch"]))
    cusb_row = base_row("cusb:central-university-of-south-bihar", "Central University of South Bihar, Gaya", "Bihar",
                        "CUET (UG)", "CUSB UG admission (CUET)",
                        {"count": len(lst), "degrees": sorted({p["degree"] for p in lst}), "list": lst,
                         "source": "CUSB UG admission 2025, rounds 1-6",
                         "rank_note": "Lowest open-category CUET score that got a seat; each programme has its own scale (250 or 500)."},
                        nirf_block_for(["Central University of South Bihar"], ["University", "Overall"]).get("Central University of South Bihar"),
                        sorted(discs)[:4], "CUSB UG admission 2025")
    cusb_row.update(district="Gaya", kind="Central University", website="https://www.cusb.ac.in")
    print(f"  CUSB card: {len(lst)} programmes, NIRF {'yes' if cusb_row['nirf'] else 'no'}")
    # ── JNU and Jamia (CUET) ───────────────────────────────────────────────
    # JNU's card already exists (JoSAA B.Tech): its CUET programmes join that
    # card (the programmes table shows a rank and a CUET-score column).
    # Jamia gets a card. Open numbers: JNU Code-I UR, Jamia GENERAL, loosest list.
    jnu = client.query(f"""
    SELECT program, MIN(IF(category = 'UR' AND seat_code = 1, cutoff_marks, NULL)) AS ur
    FROM `{D}.jnuug_fact_cutoffs` GROUP BY 1""").to_dataframe()
    jnu_progs = [{"branch": x.program, "years": 3, "degree": "B.A. (Hons.)",
                  "indicative_closing_rank": None, "indicative_opening_rank": None,
                  "indicative_min_score": None if pd.isna(x.ur) else round(float(x.ur), 1),
                  "cuet_rule": CUET_RULE.get(("JNU", x.program)),
                  "career_id": career_of_program(x.program)} for x in jnu.itertuples()]
    jmi = client.query(f"""
    SELECT program, MIN(IF(category = 'GENERAL', cutoff, NULL)) AS ur
    FROM `{D}.jamiaug_fact_cutoffs` GROUP BY 1""").to_dataframe()
    jmi_progs = [{"branch": x.program, "years": 4 if "B.Sc." in x.program else 3,
                  "degree": "B.Sc." if "B.Sc." in x.program else "B.A. (Hons.)",
                  "indicative_closing_rank": None, "indicative_opening_rank": None,
                  "indicative_min_score": None if pd.isna(x.ur) else round(float(x.ur), 1),
                  "cuet_rule": CUET_RULE.get(("Jamia Millia Islamia", x.program)),
                  "career_id": career_of_program(x.program)} for x in jmi.itertuples()]
    for lst in (jnu_progs, jmi_progs):
        lst.sort(key=lambda z: (z["indicative_min_score"] is None, -(z["indicative_min_score"] or 0), z["branch"]))
    jmi_row = base_row("jmi:jamia-millia-islamia", "Jamia Millia Islamia, New Delhi", "Delhi",
                       "CUET (UG)", "Jamia Millia Islamia admission (CUET)",
                       {"count": len(jmi_progs), "degrees": sorted({p["degree"] for p in jmi_progs}),
                        "list": jmi_progs, "source": "JMI CUET UG admission 2025, selection lists 1-3",
                        "rank_note": "Lowest GENERAL-category CUET marks (of 250, one paper) that got a seat."},
                       nirf_block_for(["Jamia Millia Islamia"], ["University", "Overall"]).get("Jamia Millia Islamia"),
                       ["Arts", "Science"], "JMI CUET UG admission 2025")
    jmi_row.update(district="South East Delhi", kind="Central University", website="https://www.jmi.ac.in")
    # ── BITS Pilani (BITSAT): a card per campus ─────────────────────────────
    # Latest BITSAT year's cut-off per programme (no categories at BITS).
    bits = client.query(f"""
    SELECT campus, program, cutoff_score, max_score FROM `{D}.bitsat_fact_cutoffs`
    WHERE exam_year = (SELECT MAX(exam_year) FROM `{D}.bitsat_fact_cutoffs`)""").to_dataframe()
    # NIRF ranks BITS as ONE institute (one return covers Pilani, Goa and
    # Hyderabad: its first-year intake is all three campuses). Its
    # NIRF spells the name differently per list, so pin its id (U-0391).
    def nirf_block_by_id(suffix, cat):
        gc = client.query(f"""
        SELECT ranking_year, ANY_VALUE(nirf_rank) AS nirf_rank, ANY_VALUE(overall_score) AS overall_score
        FROM `{D}.nirf_fact_rankings`
        WHERE ENDS_WITH(institute_id, '{suffix}') AND ranking_category = '{cat}' AND nirf_rank IS NOT NULL
        GROUP BY 1 ORDER BY 1 DESC""").to_dataframe()
        if gc.empty:
            return None
        top = gc.iloc[0]
        sc = lambda v: round(float(v), 2) if v == v else None
        return {"category": cat, "rank": int(top.nirf_rank), "score": sc(top.overall_score),
                "ranking_year": int(top.ranking_year),
                "rank_history": [{"year": int(x.ranking_year), "rank": int(x.nirf_rank), "score": sc(x.overall_score)}
                                 for x in gc.head(6).itertuples()]}
    bits_nirf = nirf_block_by_id("-U-0391", "Engineering")
    bp = client.query(f"""
    SELECT edition_year, graduating_academic_year, graduated_on_time, students_placed,
           higher_studies_selected, median_salary, first_year_intake
    FROM `{D}.nirf_fact_dcs_placements`
    WHERE institute_id LIKE 'IR-%-U-0391' AND discipline = 'Engineering'
      AND program_level = 'UG-4Y' AND NOT superseded
    ORDER BY edition_year DESC, graduating_academic_year DESC LIMIT 1""").to_dataframe()
    bits_place = None
    if len(bp):
        b = bp.iloc[0]
        grad, placed, higher = int(b.graduated_on_time), int(b.students_placed), int(b.higher_studies_selected)
        bits_place = {
            "median_salary": int(b.median_salary),
            "percentage_placed": round(placed / grad * 100, 1) if grad else None,
            "percentage_with_outcome": round(min(100.0, (placed + higher) / grad * 100), 1) if grad else None,
            "students_placed": placed, "higher_studies_selected": higher,
            # NIRF's intake is all three campuses: on a campus card it would
            # read as that campus's
            "first_year_intake": None, "includes_dual_degree": False,
            "academic_year": b.graduating_academic_year, "ranking_year": int(b.edition_year),
            "source": "NIRF Engineering, UG 4-year (BITS as a whole: Pilani, Goa and Hyderabad together)",
            "is_branch_specific": False,
        }
    # AISHE lists each campus: the university (U-0391) and the Goa and
    # Hyderabad campuses as colleges; districts as AISHE gives them
    BITS_CARDS = {"Pilani": ("bits:pilani", "BITS Pilani, Pilani Campus", "Rajasthan", "Jhunjhunu", "U-0391"),
                  "K K Birla Goa": ("bits:goa", "BITS Pilani, K K Birla Goa Campus", "Goa", "South Goa", "C-61982"),
                  "Hyderabad": ("bits:hyderabad", "BITS Pilani, Hyderabad Campus", "Telangana",
                                "Medchal-Malkajgiri", "C-55231")}
    bits_est = client.query(f"""
    SELECT aishe_code, year_of_establishment AS est FROM `{D}.aishe_dim_universities` WHERE aishe_code = 'U-0391'
    UNION ALL SELECT aishe_code, year_of_establishment FROM `{D}.aishe_dim_colleges`
    WHERE aishe_code IN ('C-61982', 'C-55231')""").to_dataframe()
    bits_est = {x.aishe_code: x.est for x in bits_est.itertuples()}
    bits_rows = []
    for campus, g in bits.groupby("campus"):
        cid, name, state, district, aishe = BITS_CARDS[campus]
        lst = [{"branch": x.program, "years": 5 if x.program.startswith("M.Sc.") else 4,
                "degree": x.program.split(" ")[0],
                "indicative_closing_rank": None, "indicative_opening_rank": None,
                "indicative_min_score": int(x.cutoff_score), "score_max": int(x.max_score),
                "career_id": career_of_program(x.program)} for x in g.itertuples()]
        lst.sort(key=lambda z: (-z["indicative_min_score"], z["branch"]))
        row = base_row(cid, name, state, "BITSAT", "BITS admissions (BITSAT)",
                       {"count": len(lst), "degrees": sorted({p["degree"] for p in lst}), "list": lst,
                        "source": "BITS Pilani cut-off page, latest BITSAT",
                        "score_label": "BITSAT score",
                        "rank_note": f"Final BITSAT cut-off score (of {int(g.max_score.iloc[0])}); BITS has no category reservation."},
                       bits_nirf, ["Engineering", "Pharmacy", "Science"], "BITS cut-off page")
        # Pilani goes through AISHE_NAME_PINS with the rest (that pass also
        # brings its NAAC grade); the two campuses are set here
        if campus != "Pilani":
            est = bits_est.get(aishe)
            row.update(aishe_code=aishe, year_established=int(est) if est and str(est).isdigit() else None)
        row.update(district=district, kind="Deemed University", ownership="Private",
                   website="https://www.bits-pilani.ac.in")
        if bits_nirf:
            row["data_sources"]["ranking"] = f"NIRF {bits_nirf['ranking_year']} (BITS as a whole)"
        if bits_place:
            row["placement"] = bits_place
            row["data_sources"]["placement"] = (f"NIRF {bits_place['ranking_year']} "
                                                f"(AY {bits_place['academic_year']}, BITS as a whole)")
        bits_rows.append(row)
    print(f"  BITS cards {len(bits_rows)}; NIRF {bits_nirf and bits_nirf['rank']} {bits_nirf and bits_nirf['category']}; placement {'yes' if bits_place else 'no'}")
    rows += du_rows + ii_rows + icar_rows + bhu_rows + [cusb_row, jmi_row] + bits_rows
    jnu_card = next((r for r in rows if r["college_id"] == "U-0109"), None)
    if jnu_card is None:
        raise SystemExit("JNU's JoSAA card (U-0109) is gone: attach the CUET programmes elsewhere")
    jnu_card["programs"]["list"] += jnu_progs
    jnu_card["programs"]["count"] = len(jnu_card["programs"]["list"])
    jnu_card["programs"]["degrees"] = sorted(set(jnu_card["programs"]["degrees"]) | {"B.A. (Hons.)"})
    jnu_card["programs"]["source"] += "; JNU CUET UG 2025, lists 1-4"
    jnu_card["programs"]["rank_note"] += " CUET score: JNU merit marks of 100 (English + GAT), Code-I."
    jnu_card["entrance_exams"] = sorted(set(jnu_card["entrance_exams"]) | {"CUET (UG)"})
    # the CUET predictor's links ask for "..., New Delhi" (as Jamia's card reads)
    jnu_card.update(name="Jawaharlal Nehru University, New Delhi",
                    display_name="Jawaharlal Nehru University, New Delhi")
    if "Arts" not in jnu_card["disciplines"]:
        jnu_card["disciplines"] = jnu_card["disciplines"] + ["Arts"]
    ald_card = next((r for r in rows if r["college_id"] == "U-0548"), None)
    if ald_card is None:
        raise SystemExit("Allahabad's JoSAA card (U-0548) is gone: attach the CUET programmes elsewhere")
    ald_card["programs"]["list"] += ald_progs
    ald_card["programs"]["count"] = len(ald_card["programs"]["list"])
    ald_card["programs"]["degrees"] = sorted(set(ald_card["programs"]["degrees"]) | {p["degree"] for p in ald_progs})
    ald_card["programs"]["source"] += "; University of Allahabad UG admission 2025, all rounds"
    ald_card["programs"]["rank_note"] += " CUET score: lowest open-category CUET marks (of 750) that got a seat."
    ald_card["entrance_exams"] = sorted(set(ald_card["entrance_exams"]) | {"CUET (UG)"})
    ald_card["disciplines"] = (ald_card["disciplines"] + sorted(ald_discs - set(ald_card["disciplines"])))[:4]
    # the city is Prayagraj since 2018; the CUET predictor's links ask for it
    ald_card.update(name="University of Allahabad, Prayagraj", display_name="University of Allahabad, Prayagraj",
                    district="Prayagraj")
    if not ald_card["nirf"]:
        ald_card["nirf"] = ald_nirf
    print(f"  Allahabad card +{len(ald_progs)} CUET programmes")
    print(f"  JNU card +{len(jnu_progs)} CUET programmes; Jamia card {len(jmi_progs)} programmes, NIRF {'yes' if jmi_row['nirf'] else 'no'}")

    print(f"  medical rows {len(med_rows)}"
          f"  with NIRF {sum(1 for x in med_rows if x['nirf'])}"
          f"  with placement {sum(1 for x in med_rows if x['placement'])}"
          f"  with aishe {sum(1 for x in med_rows if x['aishe_code'])}")
    rows += med_rows

    # ── AIIMS B.Sc. (Hons.) Nursing on the 18 AIIMS cards ──────────────────
    # A second programme with its OWN rank scale (AIIMS nursing entrance
    # overall rank), so it carries rank_label and the card's column header
    # ignores it. Open number = UR seat, loosest of the rounds.
    nursing = client.query(f"""
    SELECT institute, MAX(closing_rank) AS closing, MAX(year) AS year
    FROM `{D}.aiimsnursing_fact_cutoffs` WHERE seat_category = 'UR'
    GROUP BY 1""").to_dataframe()
    aiims_city = {"DELHI": "new delhi", "BHATINDA": "bathinda",
                  "MANGLAGIRI": "mangalagiri", "RAEBARELI": "rae bareli"}
    aiims_cards = [r for r in rows if r["name"].lower().startswith("all india institute of medical")]
    for x in nursing.itertuples():
        key = x.institute.removeprefix("AIIMS ")
        city = aiims_city.get(key, key.lower())
        hits = [r for r in aiims_cards if city in r["name"].lower()]
        assert len(hits) == 1, (x.institute, [h["name"] for h in hits])
        card = hits[0]
        card["programs"]["list"].append({
            "branch": "B.Sc. (Hons.) Nursing", "years": 4, "degree": "B.Sc. (Hons.)",
            "indicative_closing_rank": int(x.closing),
            "indicative_opening_rank": None,
            "rank_label": "AIIMS nursing",
            "career_id": "nursing",
        })
        card["programs"]["count"] = len(card["programs"]["list"])
        card["programs"]["degrees"] = sorted(set(card["programs"]["degrees"]) | {"B.Sc. (Hons.)"})
        if "AIIMS-EE" not in card["entrance_exams"]:
            card["entrance_exams"] = card["entrance_exams"] + ["AIIMS-EE"]
    print(f"  AIIMS nursing programme on {len(nursing)} AIIMS cards")

    # ── Gujarat dental, AYUSH, nursing & allied (ACPMEC 2026-27 lists) ──────
    # The committees' institute lists: a card per institute name, a
    # programme per course with its annual intake (no cutoffs: those are the
    # predictor's). Type from the committee's own GOV / GIA / SFI column.
    # Nursing & allied admit on Class 12 marks, so those cards name no exam.
    rows += build_acpmec_rows(client)
    rows += build_jacdelhi_rows(client, careers_by_branch)
    merge_kcet_same_college(rows)
    fill_from_aishe(client, rows)
    merge_duplicate_cards(rows)
    add_nirf_only_cards(client, rows)
    drop_old_nirf_ranks(rows)
    nirf_from_aishe(client, rows)
    shorten_names(rows)
    warn_shared_aishe(rows)
    drop_old_nirf_ranks(rows)
    keep_former_ids(rows)
    add_ndc_to_cards(rows, ndc, ndc_seats, dental_career)
    add_curated_programmes(rows)
    relabel_non_mbbs_placement(rows)
    add_campus_cards(rows)
    add_neet_cutoffs(client, rows)
    add_gate_pg_courses(client, rows)
    # the IIMs after every matching pass: pinned cards no other card shares
    # a source with, so no pass may merge or re-pin them
    have = {r["college_id"] for r in rows}
    iim_rows = build_iim_rows(client)
    assert not have & {r["college_id"] for r in iim_rows}, "an IIM card id is taken"
    assert not any(r["display_name"].startswith("Indian Institute of Management") for r in rows), \
        "an IIM card already exists: merge into it"
    rows += iim_rows
    for x in rows:
        x.pop("_ka_district", None)
        x.pop("_aishe_from_source", None)
    for x in rows:
        x.pop("_nirf_lists", None)
        x.pop("_nirf_codes", None)
        x.pop("_nirf_list_from", None)
        x.pop("_nirf_skip", None)

    def nirf_sort(z):
        n = z["nirf"]
        if not n:
            return 0
        # band-only colleges sort at the band's top ("101-150" -> 101)
        return n["rank"] if n["rank"] is not None else int(n["latest_band"]["band"].split("-")[0])
    rows.sort(key=lambda z: (z["nirf"] is None, nirf_sort(z), z["display_name"]))

    print(f"\nbuilt {len(rows)} colleges")
    print(f"  with NIRF rank : {sum(1 for x in rows if x['nirf'])}")
    print(f"  with placement : {sum(1 for x in rows if x['placement'])}")
    print(f"  with NAAC grade: {sum(1 for x in rows if x['naac']['grade'])}")
    print(f"  with programs  : {sum(1 for x in rows if x['programs']['count'])}")
    print(f"  with state     : {sum(1 for x in rows if x['state'])}")

    if args.dry_run:
        print("\n[dry-run] sample row:")
        print(json.dumps(rows[0], indent=1)[:1800])
        return

    OUT.parent.mkdir(parents=True, exist_ok=True)
    # a missing value is null, never NaN (newer pandas hands back NaN for
    # BigQuery NULLs, and NaN is not JSON: the page would fail to parse it)
    def _nan_to_none(v):
        if isinstance(v, float) and v != v:
            return None
        if isinstance(v, dict):
            return {k: _nan_to_none(x) for k, x in v.items()}
        if isinstance(v, list):
            return [_nan_to_none(x) for x in v]
        return v
    rows = _nan_to_none(rows)
    # one spelling per state: the sources disagree ("Uttrakhand", "Orissa",
    # "Jammu & Kashmir", the pre-2020 Dadra / Daman UTs), and the Colleges
    # tab's state filter listed each spelling as its own state
    for r in rows:
        if r.get("state") in STATE_CANON:
            r["state"] = STATE_CANON[r["state"]]
        if r["college_id"] in WEBSITE_FIX:
            r["website"] = WEBSITE_FIX[r["college_id"]]
        if r.get("website") and _site_host(r["website"]) in DEAD_WEBSITES:
            r["website"] = None
    OUT.write_text(json.dumps(rows, indent=1, allow_nan=False))
    print(f"\nWrote {OUT}")


if __name__ == "__main__":
    main()
