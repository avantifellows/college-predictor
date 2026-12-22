#!/usr/bin/env python3
"""
Build public/data/MPDTE/mpdte_data.json from BigQuery
external_data_sources.mpdte_fact_cutoffs (DTE Madhya Pradesh's B.E./B.Tech
"Cut-Off List" PDFs; external_data_sources/mpdte/), latest year.

DTE fills B.Tech seats on the JEE Main CRL rank in three rounds: RF (first
round), FU (first round upgrade) and SR (second round). Left out: TR (the
leftover seats filled on Class 12 marks, DTE's own merit list) and SL
(already-admitted students changing branch, not an admission round); the
J&K migrant / J&K resident / NTPC seats (special lists, not open to a
student applying in general).

Who can take a seat (DTE's rule book, section 7.1):
  - MP domicile seats and every seat in a private college's general pool:
    Madhya Pradesh students ("Open To" = "MP");
  - except the general pool's open UR/X/OP seats, which any state's student
    can take ("Open To" = "Any");
  - the 5% All India seats at government, aided and university institutes:
    students from outside Madhya Pradesh ("Open To" = "Outside MP").
Rows printed '(After Conversion)' are seats converted to UR/X/OP during the
round: they count as UR/X/OP seats.

One row per (institute, branch, fee-waiver seat, quota, category, class,
seat gender): the loosest closing over the three rounds, with the round it
came from, and the best opening over them.

Six colleges have a Colleges-tab card today (checked by hand: name, city,
state); their ids are set below. The rest come in a later PR.

    GOOGLE_CLOUD_PROJECT=avantifellows python3 scripts/build_mpdte_2026.py
"""
import json
from collections import Counter
from pathlib import Path

from google.cloud import bigquery

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "public/data/MPDTE/mpdte_data.json"
COLLEGES = REPO / "public/data/colleges/colleges.json"
TABLE = "avantifellows.external_data_sources.mpdte_fact_cutoffs"

CARD = {
    "Lakshmi Narain College of Technology, Bhopal": "C-36022",
    "Rewa Engineering College, Rewa (REC)": "C-36223",
    "Rustamji Institute of Technology, Tekanpur, Gwalior": "C-36033",
    "Samrat Ashok Technological Institute, Vidisha": "C-35965",
    "Shri G.S. Institute of Technology & Science, Indore (M.P.)": "C-36143",
    "UJJAIN ENGINEERING COLLEGE (FORMERLY GOVT. ENGG. COLLEGE ESTB. IN 1966)": "C-36192",
}
QUOTA = {
    "MP domicile": "MP students",
    "General pool (private)": "Private college, general pool",
    "All India": "All India seats",
}
CATEGORY = {"GEN", "OBC", "SC", "ST", "EWS", "TFW"}
SUB = {None: "None", "Sainik (defence)": "Defence (Sainik)",
       "Freedom fighter dependant": "Freedom fighter dependant",
       "Divyangjan": "Divyangjan (PwD)", "NCC": "NCC", "Technical stream": "Technical stream"}

client = bigquery.Client(project="avantifellows", location="asia-south1")
df = client.query(f"""
    SELECT *
    FROM `{TABLE}`
    WHERE year = (SELECT MAX(year) FROM `{TABLE}`)
      AND round_code IN ('RF', 'FU', 'SR')
      AND rank_basis = 'JEE Main CRL rank'
      AND quota != 'Special (J&K / NTPC)'
      AND parent_category IN UNNEST(@cats)
""", job_config=bigquery.QueryJobConfig(query_parameters=[
    bigquery.ArrayQueryParameter("cats", "STRING", sorted(CATEGORY))])).to_dataframe()
year = int(df.year.max())
df["sub_category"] = df.sub_category.astype(object).where(df.sub_category.notna(), None)
assert set(df.sub_category) <= set(SUB), set(df.sub_category) - set(SUB)
assert set(df.quota) <= set(QUOTA), set(df.quota) - set(QUOTA)
assert (df.closing_rank % 1 == 0).all() and (df.opening_rank % 1 == 0).all()
# the All India seats are open UR seats only
assert (df[df.quota == "All India"].category_raw == "UR/X/OP").all()
assert set(CARD) <= set(df.institute), set(CARD) - set(df.institute)
cards = {c["college_id"] for c in json.load(open(COLLEGES))}
assert set(CARD.values()) <= cards, set(CARD.values()) - cards

df["seat_code"] = df.category_raw.str.replace(" (After Conversion)", "", regex=False)
df["branch_name"] = df.branch.astype(object).where(df.branch.notna(), df.branch_code)
key = ["institute", "branch_code", "tfw", "quota", "seat_code"]
df = df.assign(best_opening=df.groupby(key).opening_rank.transform("min"))
df = df.sort_values(["closing_rank", "round_order"])
last = df.groupby(key).tail(1)


def open_to(r):
    if r.quota == "All India":
        return "Outside MP"
    if r.quota == "General pool (private)" and r.seat_code == "UR/X/OP":
        return "Any"
    return "MP"


rows = []
for r in last.itertuples():
    row = {
        "Institute": r.institute,
        "State": "Madhya Pradesh",
        "Academic Program Name": r.branch_name + (" (fee waiver)" if r.tfw else ""),
        "Branch": r.branch_name,
        "Institute Type": r.institute_type,
        "Quota": QUOTA[r.quota],
        "Open To": open_to(r),
        "Category": r.parent_category,
        "Sub Category": SUB[r.sub_category],
        "Seat Gender": r.seat_gender,
        "Seat Code": r.seat_code,
        "Round": r.round,
        "Opening Rank": str(int(r.best_opening)),
        "Closing Rank": str(int(r.closing_rank)),
        "Year": str(r.year),
    }
    if r.institute in CARD:
        row["College ID"] = CARD[r.institute]
    rows.append(row)
rows.sort(key=lambda x: (x["Institute"], x["Academic Program Name"], x["Quota"], x["Seat Code"]))

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(rows, indent=1) + "\n")
print(f"mpdte_data.json: {len(rows)} rows ({year}), {len({x['Institute'] for x in rows})} institutes")
for col in ("Quota", "Open To", "Category", "Sub Category", "Seat Gender", "Round"):
    print(f"{col}:", dict(Counter(x[col] for x in rows)))
