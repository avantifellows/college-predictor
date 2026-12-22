#!/usr/bin/env python3
"""
Build public/data/JACDELHI/jacdelhi_data.json from BigQuery
external_data_sources.jacdelhi_fact_cutoffs (JAC Delhi's round-wise cut-off
PDFs; external_data_sources/jacdelhi/), latest year.

JAC Delhi prints closing ranks only, on the JEE Main (Paper 1) CRL. Left out:
  - IIIT-Delhi: it admits on its own rank (JEE percentile plus bonus
    points); the JEE rank it prints is "for reference" and can move either
    way between rounds, so it can't sit in a JEE-rank list.
  - B.Arch (JEE Main Paper 2, another scale).
  - pooled rows: one cut-off for a whole sub-category across branches
    (DTU's Kashmiri-migrant line, some Defence years), not a branch's own.

One row per (institute, programme, campus, quota, category): the loosest
closing over the year's rounds (each round's PDF is that round's last
admitted rank), with the round it came from.

The four universities with a Colleges-tab card carry its id ("College ID"),
the same AISHE codes the old jac_data.json used. DSEU has no card yet.

    GOOGLE_CLOUD_PROJECT=avantifellows python3 scripts/build_jacdelhi_2026.py
"""
import json
from collections import Counter
from pathlib import Path

from google.cloud import bigquery

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "public/data/JACDELHI/jacdelhi_data.json"
TABLE = "avantifellows.external_data_sources.jacdelhi_fact_cutoffs"

# institute_short -> (name shown, Colleges-tab card id or None)
INSTITUTE = {
    "DTU": ("Delhi Technological University (DTU)", "U-0098"),
    "NSUT": ("Netaji Subhas University of Technology (NSUT)", "U-1056"),
    "IGDTUW": ("Indira Gandhi Delhi Technical University for Women (IGDTUW)", "U-0685"),
    "DSEU": ("Delhi Skill and Entrepreneurship University (DSEU)", None),
}
# a women's university: every seat is a girl's
WOMEN_ONLY_INSTITUTES = {"IGDTUW"}

CATEGORY = {"GEN": "General", "EWS": "EWS", "OBC": "OBC", "SC": "SC", "ST": "ST"}
# sub_category -> the "Any special quota?" answer that opens the pool
# (FEMALE is opened by gender instead)
POOL = {
    None: "None",
    "FEMALE": "Women's seats",
    "PWD": "PwD",
    "DEFENCE": "Defence ward",
    "KM": "Kashmiri migrant",
    "SINGLE-GIRL": "Single girl child",
}

client = bigquery.Client(project="avantifellows", location="asia-south1")
df = client.query(f"""
    SELECT *
    FROM `{TABLE}`
    WHERE year = (SELECT MAX(year) FROM `{TABLE}`)
      AND rank_basis = 'JEE Main Paper 1'
      AND NOT pooled
      AND institute_short != 'IIIT-Delhi'
      AND closing_rank IS NOT NULL
""").to_dataframe()
year = int(df.year.max())
assert set(df.institute_short) <= set(INSTITUTE), set(df.institute_short) - set(INSTITUTE)
df["sub_category"] = df.sub_category.astype(object).where(df.sub_category.notna(), None)
df["base_category"] = df.base_category.astype(object).where(df.base_category.notna(), None)
df["campus"] = df.campus.astype(object).where(df.campus.notna(), None)
assert set(df.sub_category) <= set(POOL), set(df.sub_category) - set(POOL)
assert set(df.base_category) - {None} <= set(CATEGORY)
# KM / single-girl seats carry no base category: open to any category
assert df[df.base_category.isna()].sub_category.isin(["KM", "SINGLE-GIRL"]).all()

key = ["institute_short", "programme", "campus", "quota", "category"]
df = df.sort_values(["closing_rank", "round_order"])
last = df.groupby(key, dropna=False).tail(1)


def programme_name(r):
    name = r.programme
    if r.institute_short == "NSUT" and r.campus and r.campus != "Main Campus":
        name += f" ({r.campus})"
    elif r.institute_short == "DSEU" and r.campus:
        name += f" ({r.campus})"
    return name


rows = []
for r in last.itertuples():
    inst, college_id = INSTITUTE[r.institute_short]
    row = {
        "Institute": inst,
        "State": "Delhi",
        "Academic Program Name": programme_name(r),
        "Branch": r.programme,
        "Quota": r.quota,
        "Category": CATEGORY.get(r.base_category, "Any"),
        "Sub Category": POOL[r.sub_category],
        "Women Only": r.institute_short in WOMEN_ONLY_INSTITUTES
        or r.sub_category in ("FEMALE", "SINGLE-GIRL"),
        "Defence Priority": r.defence_priority if isinstance(r.defence_priority, str) else None,
        "Round": r.round,
        "Closing Rank": str(int(r.closing_rank)),
        "Year": str(r.year),
    }
    if college_id:
        row["College ID"] = college_id
    rows.append(row)
rows.sort(key=lambda x: (x["Institute"], x["Academic Program Name"], x["Quota"],
                         x["Category"], x["Sub Category"]))

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(rows, indent=1) + "\n")
print(f"jacdelhi_data.json: {len(rows)} rows ({year})")
for col in ("Institute", "Quota", "Category", "Sub Category", "Round"):
    print(f"{col}:", dict(Counter(x[col] for x in rows)))
