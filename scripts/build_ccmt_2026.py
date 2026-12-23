#!/usr/bin/env python3
"""
Build public/data/CCMT/ccmt_data.json: the GATE -> M.Tech (CCMT) predictor's
rows, from BigQuery (avantifellows.external_data_sources.ccmt_fact_cutoffs,
CCMT's own round-wise max / min GATE scores; pipeline external_data_sources/ccmt).

CCMT allots M.Tech / M.Arch / M.Plan seats at the NITs, IIITs, IIEST and
other centrally funded institutes on the GATE SCORE (out of 1000, higher is
better), never a rank. One row per institute x programme x eligibility group
x category x PwD, for the latest year with all six rounds:

- Closing Score: the lowest GATE score allotted in that cell across the six
  rounds (the table's rule: special rounds list only new or upgraded seats,
  so the last round alone is not the closing score);
- Round 1 Score: Round 1's lowest, for a sense of how far it fell;
- Previous Year: the same cell's closing score the year before.

Groups are CCMT's eligibility groups (which GATE papers / degrees a
programme's seats are for). The OR-CR data doesn't say which papers each
group takes, so the predictor filters by branch (exam_branch_mapping) and
shows the group; the student checks the eligibility matrix.

  GOOGLE_CLOUD_PROJECT=avantifellows python3 scripts/build_ccmt_2026.py
"""
import csv
import json
import sys
from pathlib import Path

import pandas as pd

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "scripts"))
from build_colleges_data import CCMT_CARDS, _pg_branch, _pg_degree  # noqa: E402

OUT = REPO / "public/data/CCMT/ccmt_data.json"
T = "avantifellows.external_data_sources.ccmt_fact_cutoffs"
TYPE = {"NIT": "NIT", "IIIT": "IIIT", "IIEST": "IIEST", "other": "Other central institute"}


def main():
    from google.cloud import bigquery
    client = bigquery.Client(project="avantifellows", location="asia-south1")
    df = client.query(f"""
    WITH complete AS (SELECT year FROM `{T}` GROUP BY year HAVING MAX(round_order) = 6),
    latest AS (SELECT MAX(year) AS year FROM complete)
    SELECT year, institute_code, ANY_VALUE(institute_name) AS institute_name,
           ANY_VALUE(institute_type) AS institute_type, program_name, group_no, category, pwd,
           MIN(min_gate_score) AS closing,
           MIN(IF(round_order = 1, min_gate_score, NULL)) AS round1
    FROM `{T}`
    WHERE year IN (SELECT year FROM latest UNION ALL SELECT year - 1 FROM latest)
      AND institute_code IS NOT NULL
    GROUP BY year, institute_code, program_name, group_no, category, pwd""").to_dataframe()
    year = int(df.year.max())
    now, prev = df[df.year == year], df[df.year == year - 1]
    key = ["institute_code", "program_name", "group_no", "category", "pwd"]
    before = {tuple(r): int(c) for r, c in zip(prev[key].itertuples(index=False), prev.closing)}

    branch = {r["branch_raw"]: r["branch_name"].strip()
              for r in csv.DictReader(open(REPO / "data-sources/exam_branch_mapping.csv"))
              if r["exam"] == "CCMT"}
    nmiss = sorted(set(now.program_name) - set(branch))
    assert not nmiss, f"CCMT programmes with no exam_branch_mapping row: {nmiss}"
    groups = now.groupby(["institute_code", "program_name"]).group_no.nunique().to_dict()

    rows = []
    for r in now.sort_values(["institute_code", "program_name", "group_no", "category", "pwd"]).itertuples():
        k = (r.institute_code, r.program_name, r.group_no, r.category, r.pwd)
        rows.append({
            "Institute": r.institute_name,
            "College ID": CCMT_CARDS.get(r.institute_code),
            "Institute Type": TYPE[r.institute_type],
            "Academic Program Name": _pg_branch(r.program_name),
            "Degree": _pg_degree(r.program_name),
            "Branch": branch[r.program_name],
            "Group": int(r.group_no),
            "Groups": int(groups[(r.institute_code, r.program_name)]),
            "Category": r.category,
            "PwD": bool(r.pwd),
            "Closing Score": int(r.closing),
            "Round 1 Score": None if pd.isna(r.round1) else int(r.round1),
            "Previous Year": before.get(k),
            "Year": str(year),
        })
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(rows, indent=1, allow_nan=False))
    print(f"CCMT {year}: {len(rows)} rows, {now.institute_code.nunique()} institutes, "
          f"{len(groups)} programmes -> {OUT}")


if __name__ == "__main__":
    main()
