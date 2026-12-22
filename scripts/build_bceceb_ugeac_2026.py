#!/usr/bin/env python3
"""
Build public/data/BCECEB/ugeac_data.json from BigQuery
external_data_sources.bceceb_fact_cutoffs (BCECEB's UGEAC opening / closing
rank PDFs; external_data_sources/bceceb/), latest year.

UGEAC fills B.Tech seats at Bihar's government engineering colleges on the
UGEAC rank: JEE Main results re-ranked among UGEAC's applicants. It is NOT
a JEE rank, and the predictor asks for it by name. Admission is for Bihar
residents only (UGEAC prospectus 5.5: no other-state quota).

Every rank card carries two ranks, and every cut-off is on one of them:
  - the common merit list (rank_list 'common'): the UR seats;
  - the student's category list (rank_list 'category'): the SC, ST, EBC,
    BC and EWS seats, each ranked among that category's candidates.
Women's seats (one-third of each course and category) are separate cells.

Left out: the fee-waiver seats (E-UR, E-SC ...: an income certificate, not
a general seat), RCG (reserved category girls), DQ (disabled quota) and SMQ
(servicemen's wards), each on a list of its own.

One row per (institute, course, category, seat gender): the loosest
closing over the year's regular rounds (round 1, and rounds 1+2 combined),
the best opening over them. UGEAC 2026 round 1 prints four cells twice:
the MAX closing is kept, as the source's README says.

Rows link to the Colleges tab by name: each institute's card is named as
here (the BCECEB cards in scripts/build_colleges_data.py), and the course
name is the card's programme name.

    GOOGLE_CLOUD_PROJECT=avantifellows python3 scripts/build_bceceb_ugeac_2026.py
"""
import json
import sys
from collections import Counter
from pathlib import Path

from google.cloud import bigquery

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "public/data/BCECEB/ugeac_data.json"
TABLE = "avantifellows.external_data_sources.bceceb_fact_cutoffs"
sys.path.insert(0, str(REPO / "scripts"))
from build_colleges_data import BCECEB_COURSES  # noqa: E402

CATEGORIES = {"UR", "EWS", "BC", "EBC", "SC", "ST"}

client = bigquery.Client(project="avantifellows", location="asia-south1")
df = client.query(f"""
    SELECT institute, district, course, category_raw AS category,
           IFNULL(seat_type, 'General') AS seat_type, rank_list,
           MIN(opening_rank) AS opening_rank, MAX(closing_rank) AS closing_rank,
           ARRAY_AGG(round ORDER BY closing_rank DESC, round_no DESC LIMIT 1)[OFFSET(0)] AS round,
           ANY_VALUE(year) AS year
    FROM `{TABLE}`
    WHERE counselling = 'UGEAC'
      AND year = (SELECT MAX(year) FROM `{TABLE}` WHERE counselling = 'UGEAC')
      AND round != 'Mop-up round'
      AND NOT tfw
      AND category_raw IN UNNEST(@cats)
    GROUP BY 1, 2, 3, 4, 5, 6
""", job_config=bigquery.QueryJobConfig(query_parameters=[
    bigquery.ArrayQueryParameter("cats", "STRING", sorted(CATEGORIES))])).to_dataframe()
year = int(df.year.max())

# the scale each seat is on: UR seats on the common list, the rest on the
# category's own list (the README's one exception, 2025's RCG rows, is not
# in the latest year)
assert (df[df.category == "UR"].rank_list == "common").all()
assert (df[df.category != "UR"].rank_list == "category").all()
assert set(df.seat_type) <= {"General", "Female"}, set(df.seat_type)
missing = set(df.course) - set(BCECEB_COURSES)
assert not missing, f"courses with no name in BCECEB_COURSES: {sorted(missing)}"
assert (df.opening_rank <= df.closing_rank).all()

ROUND = {"Round 1": "Round 1", "Rounds 1+2 (combined)": "Rounds 1 and 2"}
rows = []
for r in df.itertuples():
    common = r.rank_list == "common"
    rows.append({
        "Institute": r.institute,
        "District": r.district,
        "Academic Program Name": BCECEB_COURSES[r.course][0],
        "Category": r.category,
        "Seat Gender": "Female" if r.seat_type == "Female" else "Open",
        "Rank List": "Common" if common else "Category",
        # common-list seats first, then category-list seats: the two scales
        # never sort into one another
        "List Order": 0 if common else 1,
        "Round": ROUND[r.round],
        "Opening Rank": str(int(r.opening_rank)),
        "Closing Rank": str(int(r.closing_rank)),
        "Year": str(year),
    })
rows.sort(key=lambda x: (x["Institute"], x["Academic Program Name"], x["Category"], x["Seat Gender"]))

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(rows, indent=1) + "\n")
print(f"ugeac_data.json: {len(rows)} rows ({year}), {len({x['Institute'] for x in rows})} institutes, "
      f"{len({(x['Institute'], x['Academic Program Name']) for x in rows})} programmes")
for col in ("Category", "Seat Gender", "Rank List", "Round"):
    print(f"  {col}: {dict(Counter(x[col] for x in rows))}")
