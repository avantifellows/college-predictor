"""
Write scripts/gate_qualifying_marks.json: the GATE exam page's facts, from
BigQuery (avantifellows.external_data_sources.gate_fact_qualifying_marks,
the organisers' own Statistical and Performance Reports; pipeline
external_data_sources/gate). build_exams_data.py reads the file, so CI can
rebuild exams.json without BigQuery.

The latest GATE year: every paper's qualifying (pass) marks out of 100 for
GATE's three category groups, and the paper's registered / appeared /
qualified counts. A pass mark is not an admission cut-off: the M.Tech
cut-offs (CCMT, the IITs) are GATE SCORES, on the college pages.

  GOOGLE_CLOUD_PROJECT=avantifellows python3 scripts/build_gate_facts.py
"""
import json
import os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "gate_qualifying_marks.json")
T = "avantifellows.external_data_sources.gate_fact_qualifying_marks"


def main():
    from google.cloud import bigquery
    client = bigquery.Client(project="avantifellows", location="asia-south1")
    df = client.query(f"""
    SELECT * FROM `{T}`
    WHERE year = (SELECT MAX(year) FROM `{T}`)""").to_dataframe()
    year = int(df.year.iloc[0])
    cats = {"GEN": "gen", "OBC-NCL/EWS": "obc_ews", "SC/ST/PwD": "sc_st_pwd"}
    assert set(df.category) == set(cats), set(df.category)
    papers = []
    for code, g in df.groupby("paper_code"):
        assert len(g) == 3, code
        m = g.set_index("category").qualifying_marks
        r = g.iloc[0]
        # paper totals repeat on the three category rows (table gotcha 1)
        for col in ("registered", "appeared", "qualified"):
            assert g[col].nunique() == 1, (code, col)
        papers.append({
            "code": code, "name": r.paper_name,
            **{k: float(m[c]) for c, k in cats.items()},
            "normalised": r.marks_type == "normalised",
            "registered": int(r.registered), "appeared": int(r.appeared),
            "qualified": int(r.qualified),
        })
    papers.sort(key=lambda p: -p["registered"])
    srcs = df.source_url.unique()
    assert len(srcs) == 1, srcs
    out = {
        "year": year,
        "organiser": df.organising_institute.iloc[0],
        "source": srcs[0],
        "cutoff_page": df.cutoff_page_url.dropna().iloc[0] if df.cutoff_page_url.notna().any() else None,
        # paper attempts: a candidate who sat two papers counts twice
        "totals": {k: sum(p[k] for p in papers) for k in ("registered", "appeared", "qualified")},
        "papers": papers,
    }
    with open(OUT, "w") as fh:
        json.dump(out, fh, indent=1, ensure_ascii=False)
        fh.write("\n")
    print(f"GATE {year}: {len(papers)} papers -> {OUT}")


if __name__ == "__main__":
    main()
