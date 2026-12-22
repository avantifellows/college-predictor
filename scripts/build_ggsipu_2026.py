#!/usr/bin/env python3
"""
Build public/data/GGSIPU/ggsipu_data.json from BigQuery
external_data_sources.ipucet_fact_cutoffs (GGSIPU's B.Tech "Cut Off Report"
PDFs, CET code 131; external_data_sources/ipucet/), latest year.

GGSIPU fills B.Tech seats at its own university schools (USICT, USAR, USCT,
USBAS) and its affiliated colleges on the JEE Main CRL rank. Each round's
report is that round's own allotments, so the loosest closing over the
year's rounds is the rank a student needed to get the seat at all.

One row per (institute, programme as printed, GGSIPU category code). Shifts
are separate seats and keep their own rows. Quota: 'Delhi' (Delhi-region
seats), 'Outside Delhi', 'All India' (Jain / Sikh minority and
Kashmiri-migrant seats). Defence seats go by priority group before rank;
the printed priority notes are too uneven ('(P -VI)', '(01)', clipped
cells) to show, so the predictor's legend says so instead.

Only one institute has a Colleges-tab card today (Greater Noida Institute
of Technology, the same college UPTAC fills); its id is set below, checked
by hand (name, city and state). The rest come in a later PR.

    GOOGLE_CLOUD_PROJECT=avantifellows python3 scripts/build_ggsipu_2026.py
"""
import json
from collections import Counter
from pathlib import Path

from google.cloud import bigquery

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "public/data/GGSIPU/ggsipu_data.json"
TABLE = "avantifellows.external_data_sources.ipucet_fact_cutoffs"

# reviewed card links: institute_short -> Colleges-tab college_id
CARD = {
    "GNIOT": "uptac:greater noida institute technology gautam buddh nagar",
}
CATEGORY = {"GEN": "General", "EWS": "EWS", "OBC": "OBC", "SC": "SC", "ST": "ST"}
POOL = {
    None: "None",
    "PwD": "PwD",
    "Defence": "Defence ward",
    "Kashmiri migrant": "Kashmiri migrant",
    "Sikh minority": "Sikh minority",
    "Jain minority": "Jain minority",
}

client = bigquery.Client(project="avantifellows", location="asia-south1")
df = client.query(f"""
    SELECT *
    FROM `{TABLE}`
    WHERE year = (SELECT MAX(year) FROM `{TABLE}`)
      AND rank_basis = 'JEE Main CRL rank'
""").to_dataframe()
year = int(df.year.max())
for col in ("sub_category", "parent_category", "shift"):
    df[col] = df[col].astype(object).where(df[col].notna(), None)
assert set(df.sub_category) <= set(POOL), set(df.sub_category) - set(POOL)
assert set(df.parent_category) - {None} <= set(CATEGORY)
assert df[df.parent_category.isna()].quota.eq("All India").all()

key = ["institute", "programme_raw", "category_code"]
df = df.assign(best_opening=df.groupby(key).opening_rank.transform("min"))
df = df.sort_values(["closing_rank", "round"])
last = df.groupby(key).tail(1)


rows = []
for r in last.itertuples():
    row = {
        "Institute": f"{r.institute}, {r.institute_city}",
        "State": r.institute_state,
        "Academic Program Name": r.programme + (f" ({r.shift})" if r.shift else ""),
        "Branch": r.programme,
        "Institute Type": r.institute_type,
        "Quota": r.quota,
        "Category": CATEGORY.get(r.parent_category, "Any"),
        "Sub Category": POOL[r.sub_category],
        "Category Code": r.category_code,
        "Round": f"Round {int(r.round)}",
        "Opening Rank": str(int(r.best_opening)),
        "Closing Rank": str(int(r.closing_rank)),
        "Year": str(r.year),
    }
    if r.institute_short in CARD:
        row["College ID"] = CARD[r.institute_short]
    rows.append(row)
assert {x for x in CARD} <= set(df.institute_short), set(CARD) - set(df.institute_short)
rows.sort(key=lambda x: (x["Institute"], x["Academic Program Name"], x["Category Code"]))

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(rows, indent=1) + "\n")
print(f"ggsipu_data.json: {len(rows)} rows ({year}), {len({x['Institute'] for x in rows})} institutes")
for col in ("Quota", "Category", "Sub Category", "Round", "State"):
    print(f"{col}:", dict(Counter(x[col] for x in rows)))
