#!/usr/bin/env python3
"""
Put state NEET tracks from BigQuery external_data_sources.neet_fact_cutoffs
into the college predictor's public/data/NEETUG/NEETUG.json, each at the year
set in TRACKS (the latest the track has), replacing that state's older
state-file rows.

  - Aug 2026: Assam, Jammu & Kashmir, Himachal Pradesh (replacing the thin
    himachal_2025_r3_cutoffs rows), Manipur, Tripura, Mizoram, Chandigarh;
    2025, the year they have.
  - Dec 2026: the tracks rebuilt from the boards' round files (external
    data sources #200): Bihar, Madhya Pradesh, Jharkhand, Delhi (GGSIPU),
    Rajasthan, Haryana; 2026. They replace the 2025 single-round extracts
    (REPLACES). Closing rank = the highest rank admitted over the regular
    rounds (the table's own rule; `Round` names them).

Every row carries its `Year` and its rank's scale (`rank_space`). Jharkhand's
is JCECEB's state merit rank (CML), never a NEET All India Rank: the
predictor asks for that rank by name and compares those rows with it only
(examConfig.js neetUGConfig). Rows from other files carry Year 2025 (all of
them are 2025 files).

Kept: MBBS, BDS and B.Sc. Nursing (the predictor's programmes); categories
as published (Category Label expands the code); seat gender as published.
Left out: seats that need a certificate beyond the category (PwD,
ex-servicemen / freedom fighters, Sainik, defence and army wards, WPP,
ward quota, Delhi's Christian-minority seats), GGSIPU's Outside Delhi and
All India pools (a home-state row is shown to that state's students only),
and the track='All India' rows (MCC's AIQ file already covers them).
Management, NRI and minority seats stay, under their own Seat Type, which
the predictor hides unless asked.

    GOOGLE_CLOUD_PROJECT=avantifellows python3 scripts/add_fact_tracks_to_predictor.py
"""
import csv
import json
from collections import Counter
from pathlib import Path

from google.cloud import bigquery

REPO = Path(__file__).resolve().parent.parent
TABLE = "avantifellows.external_data_sources.neet_fact_cutoffs"
NEETUG = REPO / "public/data/NEETUG/NEETUG.json"
STATE_CATS = REPO / "public/data/NEETUG/neet_state_categories.json"
CROSSWALK = REPO / "data-sources/predictor_college_crosswalk.csv"
COLLEGES = REPO / "public/data/colleges/colleges.json"

# track -> year taken
TRACKS = {
    "Assam": 2025, "Jammu & Kashmir": 2025, "Himachal Pradesh": 2025,
    "Manipur": 2025, "Tripura": 2025, "Mizoram": 2025, "Chandigarh": 2025,
    "Bihar": 2026, "Madhya Pradesh": 2026, "Jharkhand": 2026, "Delhi": 2026,
    "Rajasthan": 2026, "Haryana": 2026,
}
# Aug 2026's rule for its seven tracks: the open-merit base pools only, and
# its own plain-language labels (the table has none for these tracks)
AUG_TRACKS = {"Assam", "Jammu & Kashmir", "Himachal Pradesh", "Manipur", "Tripura",
              "Mizoram", "Chandigarh"}
AUG_POOLS = {"", "plains", "hills"}
LABELS = {
    "UR": "Unreserved / General", "General": "General", "Gen": "General",
    "EWS": "EWS", "Gen-EWS": "EWS", "OBC": "OBC", "SC": "Scheduled Caste",
    "ST": "Scheduled Tribe", "OM": "Open Merit (J&K General)",
    "OBC/MOBC(NCL)": "OBC / MOBC (Non-Creamy Layer)",
    "ST(P)": "Scheduled Tribe (Plains)", "ST(H)": "Scheduled Tribe (Hills)",
}
# older state-file rows these tracks replace
REPLACES = {
    "himachal_2025_r3_cutoffs", "bihar_2025_r3_cutoffs", "mp_2025_cutoffs",
    "rajasthan_2025_r1_cutoffs", "haryana_2025_r1_cutoffs",
}
PROGRAMS = ["MBBS", "BDS", "BSc Nursing"]
# horizontal pools that need a certificate beyond the category
CERTIFICATE_POOLS = {
    "pwd", "ex-serviceman", "esm-ff", "freedom-fighter", "sainik", "defence",
    "army", "wpp", "ward-quota", "christian-minority",
}
# seat pools the predictor's seat-type filter knows by name
SEAT_TYPE = {
    "Government": "State Quota",  # Rajasthan: government colleges' state seats
    "General": "State Quota",     # Rajasthan: private colleges' state seats
    "Management": "Management Quota",
    "NRI": "NRI Quota",
    "Minority": "Minority Quota",
}
# a seat pool the track files under its state quota, named by its sub-pool
POOL_SEAT_TYPE = {"nri": "NRI Quota", "minority-muslim": "Minority Quota",
                  "minority-sikh": "Minority Quota", "management": "Management Quota"}

client = bigquery.Client(project="avantifellows", location="asia-south1")
df = client.query(f"""
    SELECT * FROM `{TABLE}`
    WHERE program IN UNNEST(@programs) AND closing_rank IS NOT NULL
      AND STRUCT(track, exam_year) IN UNNEST(@tracks)
""", job_config=bigquery.QueryJobConfig(query_parameters=[
    bigquery.ArrayQueryParameter("programs", "STRING", PROGRAMS),
    bigquery.ArrayQueryParameter("tracks", "STRUCT", [
        bigquery.StructQueryParameter(None, bigquery.ScalarQueryParameter("track", "STRING", t),
                                      bigquery.ScalarQueryParameter("exam_year", "INT64", y))
        for t, y in TRACKS.items()]),
])).to_dataframe()
df = df.astype(object).where(df.notna(), None)
missing = set(TRACKS) - set(df.track)
assert not missing, f"tracks with no rows: {missing}"


def pools(sub_pool):
    return {p.strip() for p in (sub_pool or "").split(",") if p.strip()}


aug = df.track.isin(AUG_TRACKS)
open_pool = df.sub_pool.map(lambda s: not (pools(s) & CERTIFICATE_POOLS)).astype(bool)
df = df[(aug & df.sub_pool.fillna("").isin(AUG_POOLS)) | (~aug & open_pool)]
df = df[~df.seat_type.isin(["GGSIPU Outside Delhi Region", "GGSIPU All India"])]
df = df[df.category_raw.notna()]

rows = []
for r in df.itertuples():
    seat = next((POOL_SEAT_TYPE[p] for p in pools(r.sub_pool) if p in POOL_SEAT_TYPE),
                SEAT_TYPE.get(r.seat_type, r.seat_type))
    rows.append({
        "Institute": r.institute, "Address": r.address or "", "State": r.track,
        "Seat Type": seat,
        "College Type": {"Govt": "Govt", "Govt-Aided": "Govt", "Private": "Private"}.get(
            r.college_type, r.college_type or ""),
        "Academic Program Name": r.program,
        "Category": r.category_raw,
        "Category Label": (LABELS.get(r.category_raw, r.category_raw) if r.track in AUG_TRACKS
                           else r.category_label or r.category_raw),
        "Gender": r.seat_gender or "Gender-Neutral",
        "Closing Rank": str(int(r.closing_rank)),
        "Round": r.round, "rank_space": r.rank_space, "Source": r.source,
        "Year": str(int(r.exam_year)),
    })
assert {x["Gender"] for x in rows} <= {"Gender-Neutral", "Female-only"}

# College Type where the board's file has none (Jharkhand, some Bihar and Delhi
# colleges): the ownership on the college's card, through the reviewed
# predictor crosswalk (so run this after build_predictor_college_crosswalk.js
# when names change). The "Government seats only" filter reads it; a blank
# type would let a private college through.
with open(CROSSWALK) as f:
    card_of = {r["predictor_name"]: r["college_id"] for r in csv.DictReader(f)
               if r["exam"] == "NEETUG" and r["method"] != "none" and r["college_id"]}
owner = {c["college_id"]: c.get("ownership") for c in json.load(open(COLLEGES))}
TYPE_OF_OWNER = {"Public": "Govt", "Private": "Private"}
for x in rows:
    if not x["College Type"] and x["State"] not in AUG_TRACKS:
        x["College Type"] = TYPE_OF_OWNER.get(owner.get(card_of.get(x["Institute"])), "")
rows.sort(key=lambda x: (x["State"], x["Institute"], x["Academic Program Name"],
                         x["Seat Type"], x["Category"], x["Gender"]))

D = json.load(open(NEETUG))
before = len(D)
new_sources = {r["Source"] for r in rows} | REPLACES
D = [r for r in D if r.get("Source") not in new_sources]      # idempotent + replacements
# every other file is a 2025 one
for r in D:
    assert "2025" in r["Source"], r["Source"]
    r["Year"] = "2025"
D.extend(rows)
json.dump(D, open(NEETUG, "w"), indent=1)

# per-state category codes for the home-state category dropdown: the code
# and, where it says more, its expansion
sc = json.load(open(STATE_CATS))
for t in TRACKS:
    labels = {}
    for r in rows:
        if r["State"] == t:
            labels.setdefault(r["Category"], r["Category Label"])
    sc[t] = [{"value": c, "label": c if labels[c] == c else f"{c} — {labels[c]}"}
             for c in sorted(labels)]
json.dump(sc, open(STATE_CATS, "w"), indent=1)

print(f"NEETUG.json: {before} -> {len(D)} rows")
for t, y in TRACKS.items():
    mine = [r for r in rows if r["State"] == t]
    print(f"  {t:18} {y} +{len(mine):4}  {dict(Counter(r['Seat Type'] for r in mine))}"
          f"  {sorted({r['rank_space'] for r in mine})}")
