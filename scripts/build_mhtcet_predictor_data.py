"""
Build public/data/MHTCET/mhtcet_data.json for the college predictor.

Source: external_data_sources/mhtcet/clean/mhtcet_fact_cutoffs.parquet — the
validated table that is loaded as-is into BigQuery
(avantifellows.external_data_sources.mhtcet_fact_cutoffs). Reading the clean
table, not the parsers' raw CSVs, keeps the app and the warehouse on the same
rows: build_clean.py's grain and anchor checks have already passed on it.
One source of truth, two consumers.

    python3 scripts/build_mhtcet_predictor_data.py \
        --src /path/to/external_data_sources/mhtcet/clean/mhtcet_fact_cutoffs.parquet

(or download it: gs://avantifellows-external-data/mhtcet/clean/mhtcet_fact_cutoffs.parquet)

What this replaces: the previous mhtcet_data.json was the 2024 cycle,
engineering-only, with no year column. This build is 2025-26 and adds the
pharmacy / architecture / B.Design streams.

Schema is deliberately kept close to what the predictor already reads, so
examConfig.js keeps working:

    Institute, Academic Program Name, Category, Gender, Defense, PWD,
    State, Category_Key, Closing Rank

with three additions:

    Stream        so the UI can scope to one CAP (rank spaces differ!)
    Quota         the domicile pool, previously collapsed into State
    Year          the old file had no year at all

RANK SPACES ARE NOT COMPARABLE ACROSS STREAMS. Engineering and pharmacy are
MHT-CET state merit ranks. Architecture is a B.Arch CAP merit number
(NATA/2 + Class XII %, max 200). B.Design is a MAH-B.Design CET rank. The
Stream column exists so the UI can filter to exactly one of them.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd

REPO = Path(__file__).resolve().parent.parent

# A letter after the 10-digit choice code marks a separate list of the course
# (legend on the CET Cell cutoff pages: "L - Regional Language, F - Female,
# T - TFWS, U - UnAided, K - Konkan"). Each is its own course with its own
# cutoffs, so it gets its own name here; without it the same Institute +
# Program would show twice with different ranks.
# Title case to match names the CET Cell already prints that way, e.g.
# "Computer Engineering (Regional Language)".
CHOICE_CODE_SUFFIX = {
    "F": "Female Only",
    "U": "Un-Aided",
    "K": "Konkan",
    "L": "Regional Language",
}

# Streams whose bracketed cutoff figure is the MHT-CET percentile. B.Design's
# is a MAH-B.Design CET / UCEED score and architecture's a merit score out of
# 200 — not percentiles, so they get no "Closing Percentile".
PERCENTILE_STREAMS = {"engineering", "pharmacy"}

# All India seats (quota "All India" / "Minority → All India" / "Maharashtra
# State → All India") are the only seats a student from outside Maharashtra
# can take. They are ranked on the CET Cell's All India merit list, which is
# tiered by exam: engineering puts every JEE Main candidate (and NEET, for the
# few courses that take it, on one percentile order) ahead of every MHT-CET
# candidate; pharmacy puts NEET ahead of MHT-CET. The bracketed figure is the
# percentile of whichever exam the last admitted candidate was ranked on, so
# those rows carry "Score Exam" and the percentile filter in examConfig.js
# applies the tier rule. State-quota rows don't carry the field: theirs is
# always the MHT-CET percentile.
SCORE_EXAM = {
    "JEE Main percentile (NTA score)": "JEE Main",
    "MHT-CET merit percentile": "MHT-CET",
    "NEET-UG percentile": "NEET",
    # 7 engineering CAP IV buckets closed past the end of the percentile list
    # (the figure printed there is off the percentile scale, so the table ships
    # none): the bottom of the MHT-CET tier, reachable from either exam above.
    "none (printed figure is off the percentile scale)": "MHT-CET",
}
ALL_INDIA_RANK_BASIS = "CET Cell All India Merit No."


def choice_code_letters(branch_code: str) -> str:
    code = str(branch_code)
    return code[10:] if len(code) > 10 else ""


def program_name(branch_name: str, branch_code: str) -> str:
    """'Computer Engineering' or 'Computer Engineering (Female Only)'.

    The tag goes at the END: pages/compare.js matches a branch by name prefix.
    A tag the printed name already carries is not added twice.
    """
    name = str(branch_name).strip()
    tags = [CHOICE_CODE_SUFFIX[ch] for ch in choice_code_letters(branch_code)
            if ch in CHOICE_CODE_SUFFIX
            and CHOICE_CODE_SUFFIX[ch].lower() not in name.lower()]
    return f"{name} ({', '.join(tags)})" if tags else name


OUT_PATH = REPO / "public" / "data" / "MHTCET" / "mhtcet_data.json"

# Stream (as in the clean table) -> label shown in the UI
STREAMS = {
    "engineering": "Engineering",
    "pharmacy": "Pharmacy",
    "architecture": "Architecture",
    "bdesign": "B.Design",
}

# Canonical category -> the predictor's existing dropdown value. The predictor
# groups Maharashtra's VJ / NT1-3 / SEBC into coarser buckets than our
# canonical 5-cat rollup does, so derive from category_raw instead and keep the
# dropdown vocabulary the UI already ships.
def predictor_category(category_raw: str, sub_pool: str) -> str | None:
    c = str(category_raw).upper()
    if c == "TFWS":
        return "TFWS"
    if c == "ORPHAN":
        return "Orphan"
    if c in ("MI", "MINO", "MIH", "MIO", "MIS"):
        return "Religious Minority"
    if c == "EWS":
        return "EWS"
    # All India seats are a quota, not a social category — every candidate
    # competes for them regardless of category, so map to Open.
    if c in ("AI", "AIS", "AIH", "AIO"):
        return "Open"

    # Strip the horizontal prefix (DEF/DEFR/PWD/PWDR) — it is surfaced through
    # the separate Defense / PWD flags, exactly as the old file did.
    body = c
    for pref in ("DEFR", "PWDR", "DEF", "PWD"):
        if body.startswith(pref):
            body = body[len(pref):]
            break
    else:
        # Not a flagged seat: drop the G/L gender prefix instead.
        if body[:1] in ("G", "L"):
            body = body[1:]

    # Drop the trailing H/O/S domicile marker.
    if body[-1:] in ("H", "O", "S"):
        body = body[:-1]

    return {
        "OPEN": "Open",
        "OBC": "OBC",
        "SC": "SC",
        "ST": "ST",
        "VJ": "VJ",
        # Engineering/pharmacy write Nomadic Tribe as NT1/NT2/NT3; the
        # architecture CAP writes the same three groups as NT-A/NT-B/NT-C
        # (confirmed in the source PDF: the candidate's Category column reads
        # "NT-C" against SeatType GNTCH). Both fold into the predictor's
        # single NT bucket.
        "NT1": "NT", "NT2": "NT", "NT3": "NT", "NTD": "NT",
        "NTA": "NT", "NTB": "NT", "NTC": "NT",
        # SEBC (Socially & Educationally Backward Class) is a SEPARATE
        # reservation from OBC under Maharashtra law, not a synonym. Folding it
        # into OBC made the same college+program appear up to 4x all labelled
        # "OBC", and SEBC closes ~1,000 ranks looser (median across 528 shared
        # college x program cells, looser in ~64%) — so a student was shown a
        # seat they may not be eligible for under a label saying they are.
        "SEBC": "SEBC",
        "SBC": "SBC",
        "EWS": "EWS",
        "MI": "Religious Minority", "MIN": "Religious Minority",
    }.get(body)


def candidate_region(quota: str) -> str:
    """Which candidate this seat is open to, from the CANDIDATE half of the label.

    "Any"                        State Level — any Maharashtra candidate
    "Home University"            only candidates OF THE COLLEGE'S OWN university
    "Other than Home University" only candidates from a DIFFERENT university
    "All India"                  All India seats: candidates from outside Maharashtra

    Note the first two are not answerable by a yes/no question: whether a
    "Home University" seat is yours depends on which university the college
    belongs to, which varies row by row. The UI therefore asks the student to
    pick their own university and compares it against each row's
    Home University.
    """
    q = str(quota).strip()
    # All India seats (B.Arch: "All India", "Minority → All India",
    # "Maharashtra State → All India") are filled off the All India merit
    # list, a different number space from the Maharashtra list a state
    # candidate's merit number is on. Kept apart so the form shows them only
    # to candidates from outside Maharashtra (see mhtCetConfig.getFilters).
    if q.split("→")[-1].strip() == "All India":
        return "All India"
    if q.startswith("State Level"):
        return "Any"
    if q.endswith("Home") and "Other" not in q.split("→")[-1]:
        return "Home University"
    if q.endswith("Other"):
        return "Other than Home University"
    return "Any"


def build(src: Path) -> list[dict]:
    records: list[dict] = []
    clean = pd.read_parquet(src)
    unknown = set(clean["stream"]) - set(STREAMS)
    if unknown:
        raise SystemExit(f"Streams not mapped to a UI label: {sorted(unknown)}")
    for stream, label in STREAMS.items():
        df = clean[clean["stream"] == stream]
        if df.empty:
            raise SystemExit(f"No {stream} rows in {src}")

        df = df.assign(sub_pool=df["sub_pool"].fillna("").astype(str))
        n_before = len(df)

        for r in df.itertuples(index=False):
            region = candidate_region(r.quota)
            # An All India seat carries no reservation: any out-of-state
            # candidate competes for it, whatever their category. A converted
            # "Maharashtra State → All India" seat keeps the state pool's code
            # (GSCH …) in Category_Key, and a left-over minority seat "MI",
            # but neither restricts who takes it.
            cat = ("Open" if region == "All India"
                   else predictor_category(r.category_raw, r.sub_pool))
            if cat is None:
                continue
            flag = "" if region == "All India" else str(r.sub_pool)
            female_course = "F" in choice_code_letters(r.branch_code)
            all_india_list = getattr(r, "rank_basis", "") == ALL_INDIA_RANK_BASIS
            record = {
                "Institute": str(r.college_name).strip(),
                "Academic Program Name": program_name(r.branch_name, r.branch_code),
                "Category": cat,
                # G = General is gender-NEUTRAL (open to all, women included);
                # L = Ladies is female-reserved. Maharashtra's 30% female quota
                # is horizontal, so a female candidate is eligible for both.
                # Every seat of a female-only course (choice code ending F) is
                # female-only, its G seats included.
                "Gender": ("Female-Only" if r.gender == "Girls" or female_course
                           else "Gender-Neutral"),
                "Defense": "Yes" if flag.startswith("DEF") else "No",
                "PWD": "Yes" if flag.startswith("PWD") else "No",
                # Which candidate can take this seat. The CET Cell's section
                # headings read SEAT-type -> CANDIDATE-type:
                #
                #   "Home University Seats Allotted to Home University Candidates"
                #   "Home University Seats Allotted to Other Than Home University Candidates"
                #   "Other Than Home University Seats Allotted to Home University Candidates"
                #   "Other Than Home University Seats Allotted to Other Than Home ... Candidates"
                #
                # so eligibility is decided by the SECOND half of the label, not
                # the first. "Home -> Other" is a home-university SEAT given to
                # an out-of-region candidate. Keying off the first half (as this
                # did) showed Maharashtra students 2,173 rows they cannot take,
                # hid 2,568 they can, and dropped all 18,081 State Level rows
                # from out-of-region students -- 11,145 seats shown instead of
                # 28,831. State Level is open to everyone.
                "State": region,
                "Quota": str(r.quota),
                # Which university the "Home"/"Other" in Quota is keyed to.
                # Empty where the CET Cell doesn't publish it (all of B.Design,
                # ~49% of pharmacy print a bare "Status: Un-Aided").
                "Home University": (
                    "" if pd.isna(getattr(r, "home_university", None))
                    else str(r.home_university).strip()
                ),
                "Category_Key": str(r.category_raw),
                "Closing Rank": str(int(r.closing_rank)),
                # The MHT-CET percentile the CET Cell printed with the closing
                # rank — what a student knows from their result card weeks
                # before a merit rank exists. Engineering and pharmacy only;
                # null where the PDF printed none (a few TFWS cells).
                "Closing Percentile": (
                    float(r.closing_score)
                    if stream in PERCENTILE_STREAMS and pd.notna(r.closing_score)
                    else None
                ),
                "Stream": label,
                "Year": 2025,
                # Which CAP round actually set this closing rank. The cutoff is
                # MAX(rank) across all rounds, so a cell last touched in R1
                # filled early and one touched in R4 stayed open to the end.
                # Amogh's feedback: nothing on screen said WHICH cycle or round
                # this was, and the previous file had no year column at all.
                "Round": str(getattr(r, "last_round_with_max", "") or ""),
            }
            if all_india_list and stream in PERCENTILE_STREAMS:
                if r.score_basis not in SCORE_EXAM:
                    raise SystemExit(f"Unmapped All India score_basis: {r.score_basis!r}")
                record["Score Exam"] = SCORE_EXAM[r.score_basis]
            records.append(record)
        kept = len([x for x in records if x["Stream"] == label])
        print(f"  {label:14s} {kept:>6,} rows  (from {n_before:,}; "
              f"{n_before - kept:,} dropped as unmapped category)")
    return records


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--src", required=True, type=Path,
                    help="external_data_sources/mhtcet/clean/mhtcet_fact_cutoffs.parquet")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    print("Building MHT-CET predictor data (2025-26)")
    records = build(args.src)

    print(f"\nTOTAL {len(records):,} rows")
    for key in ("Stream", "Category", "Gender", "State", "PWD", "Defense"):
        counts = pd.Series([r[key] for r in records]).value_counts()
        print(f"\n  {key}:")
        print("    " + counts.to_string().replace("\n", "\n    "))

    if args.dry_run:
        print("\n[dry-run] nothing written")
        return

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUT_PATH.open("w", encoding="utf-8") as fh:
        json.dump(records, fh, ensure_ascii=False, separators=(",", ":"))
    size_mb = OUT_PATH.stat().st_size / 1024 / 1024
    print(f"\nWritten: {OUT_PATH}  ({size_mb:.1f} MB)")


if __name__ == "__main__":
    main()
