"""
Build public/data/careers/careers.json from the career sheet
(data-sources/career_streams.csv, 171 careers; scripts/import_career_sheet.py
brings a new sheet in).

Each career carries the sheet's narrative fields plus a REAL exams join:
career name -> parent branch in the taxonomy (89/107 match by name; the
rest are pinned in CAREER_BRANCH below; non-academic careers like CA or
Japanese map to nothing and simply show no exam chips) -> the exams
whose cutoff tables offer that branch, via data-sources/exam_branch_mapping.csv.

branch_to_career.json is the reverse map (parent branch_id -> career slug)
so the colleges tab can link a branch chip to its career page.
merged_careers.json sends the page of a career merged into another
(import_career_sheet.MERGED) to the one that covers it.
"""
import json
from collections import defaultdict
import os
import re
import urllib.parse

import pandas as pd

from import_career_sheet import MERGED

SRC = "data-sources/career_streams.csv"
TAXONOMY = "data-sources/branch_taxonomy.csv"
EXAM_MAP = "data-sources/exam_branch_mapping.csv"
EXAMS_TAB = "public/data/exams/exams.json"
OUT_DIR = "public/data/careers"

# careers whose names don't normalise onto a taxonomy parent
# ICAR's agriculture-faculty degrees that have their own taxonomy branch
# but no career page yet: send them to Agriculture
BRANCH_CAREER_FALLBACK = {
    "AGRIBUSMGT": "agriculture",
    "COMMUNITYSCI": "agriculture",
    "NUTRITION": "agriculture",
}
CAREER_BRANCH = {
    "Artificial Intelligence and Data Science": "AIML",
    "Business Administration (BBA / MBA)": "MBA",
    "Public Administration (Civil Services)": "PUBADMIN",
    "Philosophy": "PHILO",
    "Computer Application (BCA/MCA)": "BCA",
    "Data Engineering": "AIML",
    "Law (LLB)": "LLB",
    "Medicine (MBBS)": "MBBS",
    "Dentistry": "DENTAL",
    # the Branch sheet folded these parents into another (Oct 2026)
    "Cyber Security": "CSIT",
    "Natural Science": "GENSCI",
    # the Oct 2026 sheet's 64 new careers (and Armed Forces), reviewed in
    # futures-data/branches/careers-oct2026/career_branch_mapping.csv
    "Acting and Performing Arts": "PERFARTS",
    "Actuarial Science": "ACTUARIAL",
    "Air Traffic Control": "AVIATION",
    "Airline Pilot": "AVIATION",
    "Anesthesiology": "MBBS",
    "Anthropology and Archaeology": "ANTHRO",
    "Aviation Engineering and Maintenance": "AVIATION",
    "Bioinformatics": "BIOTECH",
    "Biostatistics": "STATISTICS",
    "Blockchain and Emerging Tech": "CSIT",
    "Business Intelligence and Analytics": "AIML",
    "Cardiology": "MBBS",
    "Chiropractic Care": "PHYSIO",
    "Cinematography and Film Editing": "FILM",
    "Court Reporting and Legal Transcription": "LLB",
    "Culinary Arts (Chef)": "HOTELMGT",
    "Dermatology": "MBBS",
    "Dietetics and Nutrition": "NUTRITION",
    "Emergency Medical Services": "PARAMED",
    "Event Management": "MBA",
    "Fashion Designing": "DESIGN",
    "Fire and Safety Services": "SAFETYENG",
    "Genetic Counselling and Genetics": "LIFESCI",
    "Geographic Information Systems (GIS)": "GEOGRAPHY",
    "Geography": "GEOGRAPHY",
    "Gynaecology and Obstetrics": "MBBS",
    "Human Resources Management": "MBA",
    "Interior Design": "DESIGN",
    "Investment Banking and Fund Management": "FIN",
    "Jewellery Design and Gemology": "DESIGN",
    "Librarianship and Archival Science": "LIBSCI",
    "Logistics and Supply Chain Management": "MBA",
    "Marketing Management": "MBA",
    "Massage and Bodywork Therapy": "PHYSIO",
    "Merchant Navy (Nautical Officer)": "NAUTICALSCI",
    "Midwifery": "NURSING",
    "Neurology": "MBBS",
    "Nuclear Engineering": "NUCLEARENG",
    "Occupational Therapy": "PARAMED",
    "Ophthalmology and Optometry": "MBBS",
    "Orthopedics": "MBBS",
    "Paediatrics": "MBBS",
    "Photography": "FILM",
    "Podiatry": "PARAMED",
    "Prosthetics and Orthotics": "PARAMED",
    "Public Relations and Corporate Communications": "JOURNAL",
    "Public Sector and Policy Analysis": "POLISCI",
    "Real Estate": "MBA",
    "Renewable Energy (Solar/Wind)": "ENERGYENG",
    "Speech-Language Pathology": "AUDI",
    "Sports Coaching and Athletics": "PHYSED",
    # sports careers (Nov 2026): Sports Coaching and Athletics keeps the
    # PHYSED branch link (first in the sheet); the rest pin to the branch
    # whose degree leads there
    "Sports Science and Exercise Physiology": "PHYSED",
    "Physical Education Teaching": "PHYSED",
    "Professional Athlete (Sports Quota and Khelo India)": "PHYSED",
    "Sports Management": "MBA",
    "Sports Journalism and Broadcasting": "JOURNAL",
    "Sports Psychology": "PSYCH",
    "Sports Analytics and Performance Analysis": "STATISTICS",
    "Surveying": "CIVILENG",
    "Technical/Content Writing": "ENGLISH",
    "Translation and Interpretation": "ENGLISH",
    "Urban and Town Planning": "PLAN",
    "Video Game Design and Development": "DESIGN",
    "Web and UX/UI Design": "DESIGN",
    "Indian Army Officer": "DEFENCE",
    "Indian Army Jawan (Soldier / Agniveer)": "DEFENCE",
    "Indian Navy Officer": "DEFENCE",
    "Indian Navy Sailor (Agniveer SSR / MR)": "DEFENCE",
    "Indian Air Force Officer": "DEFENCE",
    "Indian Air Force Airman (Agniveer Vayu)": "DEFENCE",
    # JNU's B.A. (Hons.) Japanese and BHU's Japanese majors, on CUET (UG)
    # (Dec 2026; unmapped while no cutoff table carried them)
    "Japanese (Language & Translation)": "JAPANESE",
    # Dec 2026: careers open after any degree, on the management branch
    # like Marketing Management (their exams come from ROUTE_EXAMS)
    "Product Management": "MBA",
    "Management Consulting": "MBA",
    "Sales and Business Development": "MBA",
    # deliberately unmapped: CA
}

# the IIMs' after-Class-12 management tests (Exams tab cards): the IPM
# tests and IIM Kozhikode's own BMS test
IPM_EXAMS = ["ipm-at-indore-ranchi", "ipm-at-rohtak", "jipmat",
             "iimk-bms-aptitude-test"]

BASLP_EXAMS = ["aiish-et", "cet", "net", "para-cet-124", "sru-ee-group-a", "up-cpet"]

# The armed forces admit through their own exams, which no cutoff table
# carries: each career lists its entries (Exams tab cards, by exam_id)
CAREER_EXAMS = {
    "Indian Army Officer": ["nda", "upsc-cds", "indian-army-tes",
                            "indian-army-tgc-ssc-tech",
                            "indian-army-ncc-special-entry-scheme"],
    "Indian Army Jawan (Soldier / Agniveer)": ["agniveer-army"],
    "Indian Navy Officer": ["nda", "upsc-cds",
                            "indian-navy-10-2-b-tech-cadet-entry-scheme",
                            "indian-navy-ssc-officer-entries"],
    "Indian Navy Sailor (Agniveer SSR / MR)": ["agniveer-navy-ssr-mr"],
    "Indian Air Force Officer": ["nda", "upsc-cds", "afcat"],
    "Indian Air Force Airman (Agniveer Vayu)": ["agniveer-vayu"],
    # undergraduate routes the cutoff tables don't carry
    # the IIMs' IPM tests too (the sheet's "IPMAT"); the IIMs themselves
    # reach the career's college list through their programmes' career_id
    "Business Administration (BBA / MBA)": ["cuet-ug", "ipm-at-indore-ranchi",
                                            "ipm-at-rohtak", "jipmat",
                                            "iimk-bms-aptitude-test", "nmims-npat"],
    # the careers an IIM's IPM / MBA leads to, through the same IPM tests.
    # An exam card shows five careers, in this order, so the four listed
    # first (after Business Administration) are the ones the IPM-AT and
    # JIPMAT cards name; the last three keep the chips on their own pages
    "Finance": IPM_EXAMS,
    "Marketing Management": IPM_EXAMS,
    "Human Resources Management": IPM_EXAMS,
    "Logistics and Supply Chain Management": IPM_EXAMS,
    "Investment Banking and Fund Management": IPM_EXAMS,
    "Business Intelligence and Analytics": IPM_EXAMS,
    "Public Sector and Policy Analysis": IPM_EXAMS,
    "Philosophy": ["cuet-ug"],
    # ICAI's own levels, after Class 12 (Inter also direct after a degree)
    "Chartered Accountancy (CA)": ["ca-foundation", "ca-inter"],
    # UPSC's own exam; every state PSC's names this career on its page
    "Public Administration (Civil Services)": ["upsc-cse"],
    # NIFT (its GAT), NID DAT, FDDI, NIIFT and SOFT: the Design branch's
    # cutoff rows are engineering counselling's B.Tech design / animation
    # seats, which do not lead to fashion
    "Fashion Designing": ["gat", "dat-prelims", "fddi-aist", "niift-caft",
                          "soft-et"],
    # the IHMs admit on NCHM JEE (the sheet's "NCHMCT JEE")
    "Hotel Management": ["nchm-jee"],
    "Culinary Arts (Chef)": ["nchm-jee"],
    # Dec 2026: careers and exam cards that had no link, each checked on
    # the exam body's own page (sources in the PR, avantifellows/college-predictor)
    # LKK (SPPU): B.A.+M.A. Theatre / Dance / Music; Whistling Woods: BFA
    # Acting, BFA Filmmaking (cinematography and editing tracks); NMIMS
    # School of Performing Arts: B.A. Music, by audition
    "Acting and Performing Arts": ["lkk-oee", "wwi-et"],
    "Music": ["nmims-audition", "lkk-oee"],
    # Bharati Vidyapeeth School of Photography: B.A. Photography &
    # Cinematography, B.A. Filmmaking (interview + portfolio)
    "Cinematography and Film Editing": ["wwi-et", "bv-opi-pa"],
    "Photography": ["bv-opi-pa"],
    # National Sports University, Imphal: B.Sc. Sports Coaching and B.P.E.S.
    "Sports Coaching and Athletics": ["nsuee"],
    "Physical Education Teaching": ["nsuee"],
    "Sports Science and Exercise Physiology": ["nsuee"],
    # IISM Mumbai: Bachelor of Sports Management
    "Sports Management": ["smat-ug"],
    # GGSIPU: B.A. (Journalism & Mass Communication), BCA
    "Journalism": ["bajmc-cet-126"],
    "Computer Application (BCA/MCA)": ["bca-cet-114"],
    # ISI's B.Stat (Hons)
    "Biostatistics": ["isi-at"],
    # B.ASLP (audiology and speech-language pathology): AIISH Mysuru's own
    # test; the national institutes' joint CET (NIEPMD's "CET" and
    # SVNIRTAR's "NET" cards), which also admits to BPT, BOT and BPO;
    # GGSIPU code 124 (BPO, BASLP, B.Sc. MLT); SRIHER Group A; UP CPET
    # (ABVMU, now CAHET)
    "Audiology": BASLP_EXAMS,
    "Speech-Language Pathology": BASLP_EXAMS,
    "Prosthetics and Orthotics": ["cet", "net", "para-cet-124"],
    "Physiotherapy": ["cet", "net"],
    "Occupational Therapy": ["cet", "net"],
    "Medical Lab Technology": ["para-cet-124"],
}

# a career's route through a broad exam whose card already names its main
# careers: the career lists the exam, the card's list is left as it is
# (CAREER_EXAMS would put the career first there)
ROUTE_EXAMS = {
    # no B.Tech in Nuclear Engineering in JoSAA: the way in is a core B.Tech
    # (Energy Engineering at four IITs, or mechanical / chemical /
    # electrical) and then BARC OCES or NPCIL
    "Nuclear Engineering": ["jee-main-paper-1", "jee-advanced"],
    # NFSU's B.Sc.-M.Sc. Forensic Science admits on CUET (UG) (2026-27)
    "Forensic Science": ["cuet-ug"],
    # Manipal's B.Sc. Audiology & Speech-Language Pathology weighs MET 50%
    "Audiology": ["met"],
    "Speech-Language Pathology": ["met"],
    # WB JENPAS (UG) 2026: B.EMT (Bachelor of Emergency Medical Technology)
    "Emergency Medical Services": ["wb-jenpas-ug"],
    # Dec 2026: careers that start after almost any degree. The after-Class-12
    # routes, B.Tech first where firms hire engineers straight from campus;
    # the MBA is a later option, so CAT is no chip
    "Product Management": ["jee-main-paper-1", "jee-advanced", "bitsat",
                           "ipm-at-indore-ranchi", "ipm-at-rohtak", "jipmat",
                           "cuet-ug", "uceed"],
    "Management Consulting": ["jee-main-paper-1", "jee-advanced",
                              "ipm-at-indore-ranchi", "ipm-at-rohtak", "jipmat",
                              "cuet-ug", "ca-foundation"],
    "Sales and Business Development": ["cuet-ug", "ipm-at-indore-ranchi",
                                       "ipm-at-rohtak", "jipmat", "nmims-npat"],
}

# careers whose own exams (CAREER_EXAMS) are the whole route: their branch's
# cutoff-table chips and colleges belong to a different degree
OWN_EXAMS_ONLY = {"Fashion Designing"}

# the Sports domain on the Careers menu
SPORTS_CAREERS = {
    "Physical Education Teaching",
    "Professional Athlete (Sports Quota and Khelo India)",
    "Sports Analytics and Performance Analysis",
    "Sports Coaching and Athletics",
    "Sports Journalism and Broadcasting",
    "Sports Management",
    "Sports Psychology",
    "Sports Science and Exercise Physiology",
}

RIASEC = ["R", "I", "A", "S", "E", "C"]


def riasec_of(code, scores):
    """The sheet's RIASEC code and 0-100 scores ("R:43.1 | I:15.6 | ..."),
    for the career quiz. None when the sheet has no scores."""
    if pd.isna(scores) or not str(scores).strip():
        return None
    vals = {}
    for part in str(scores).split("|"):
        k, v = part.split(":")
        vals[k.strip()] = float(v)
    assert set(vals) == set(RIASEC), f"bad RIASEC scores: {scores}"
    return {"code": str(code).strip() if pd.notna(code) else None,
            "scores": [vals[k] for k in RIASEC]}

# how each mapping source shows up as a chip: label + where it leads.
# Everything links into the Exams tab pre-searched, EXCEPT TNEA — Tamil
# Nadu admits on 12th marks with no entrance exam, so it has no exams-tab
# card; its chip goes straight to the predictor with TNEA preselected.
# queries must be SPECIFIC enough to hit only the intended cards — bare
# "JEE" also matches WBJEE, OJEE, SRMJEE and the hotel-management JEE
EXAM_LINKS = {
    "JoSAA": [("JEE Main", "/exams?q=JEE Main"),
              ("JEE Advanced", "/exams?q=JEE Advanced")],
    "KCET": [("KCET", "/exams?q=KCET")],
    "MHT-CET": [("MHT-CET", "/exams?q=MHT CET")],
    "TG-EAPCET": [("TG EAPCET", "/exams?q=TG-EAPCET")],
    "AP-EAPCET": [("AP EAPCET", "/exams?q=AP-EAPCET")],
    "GUJCET": [("GUJCET", "/exams?q=GUJCET")],
    "TNEA": [("TNEA counselling", "/predictor?exam=TNEA")],
    "WBJEE": [("WBJEE", "/exams?q=WBJEE")],
    "KEAM": [("KEAM", "/exams?q=KEAM")],
    "OJEE": [("OJEE", "/exams?q=OJEE")],
    # counselling on the JEE Main rank with no exam card of its own
    "JAC-Chandigarh": [("JAC Chandigarh", "/predictor?exam=JAC Chandigarh")],
    "CLAT": [("CLAT", "/exams?q=CLAT")],
    "AIIMS-Nursing": [("AIIMS-EE", "/exams?q=AIIMS-EE")],
    # ICAR counselling runs on CUET, whose card is all of CUET: straight to
    # the ICAR predictor instead
    "ICAR-UG": [("ICAR-UG (CUET)", "/predictor?exam=ICAR-UG")],
    "UPTAC": [("UPTAC", "/predictor?exam=UPTAC")],
    # DU / BHU admit on CUET papers: one chip, straight to the CUET predictor
    "DU-CUET": [("CUET (central universities)", "/predictor?exam=CUET")],
    "BHU-CUET": [("CUET (central universities)", "/predictor?exam=CUET")],
    "ALD-CUET": [("CUET (central universities)", "/predictor?exam=CUET")],
    "CUSB-CUET": [("CUET (central universities)", "/predictor?exam=CUET")],
    "JNU-CUET": [("CUET (central universities)", "/predictor?exam=CUET")],
    "JMI-CUET": [("CUET (central universities)", "/predictor?exam=CUET")],
    "BITSAT": [("BITSAT", "/predictor?exam=BITSAT")],
    "NEET": [("NEET-UG", "/exams?q=NEET")],
}


def norm(s):
    return re.sub(r"[^a-z0-9]+", " ", str(s).lower()).strip()


PARENT_STREAMS = {"Science (PCM)", "Science (PCB)", "Commerce", "Arts"}


def parent_stream(r, name):
    v = str(r.get("Parent Stream", "")).strip()
    assert v in PARENT_STREAMS, f"{name}: Parent Stream {v!r}"
    return v


def pay_tier(r, name):
    v = str(r.get("Pay Tier", "")).strip()
    assert v in {"High", "Mid", "Low"}, f"{name}: Pay Tier {v!r}"
    return v


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", str(s).lower()).strip("-")


def split_list(text, sep=","):
    """Split a sheet cell into items on `sep` (and ';' / newlines), but never
    inside brackets: "Narayana Murthy (Infosys co-founder, is a CA)" is ONE
    person, and "ICAI (offices in Delhi, Mumbai, Chennai)" is one college.
    Numbered prefixes ("1. IIT Bombay") are dropped."""
    if text is None or (isinstance(text, float) and text != text):
        return []
    # the sheet pre-numbers some cells one item per line, and that numbering
    # was itself split blind to brackets ("1. ICAI (…exams\n2. with offices
    # in Delhi\n3. Mumbai…)") — turn those line breaks back into plain commas
    # so the bracket-aware pass below re-joins what belongs together
    text = re.sub(r"\s*\n\s*\d+[.)]\s*", ", ", str(text))
    text = re.sub(r"^\s*\d+[.)]\s*", "", text)
    out, buf, depth = [], [], 0
    for ch in str(text):
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth = max(0, depth - 1)
        if depth == 0 and (ch == sep or ch in ";\n"):
            out.append("".join(buf))
            buf = []
        else:
            buf.append(ch)
    out.append("".join(buf))
    items = []
    for t in out:
        t = re.sub(r"^\s*\d+[.)]\s*", "", t).strip().strip("•-–").strip()
        # "…, and independent CA practice" -> the item, not the conjunction
        t = re.sub(r"^(and|plus|or|as well as)\s+", "", t, flags=re.I).strip()
        if t:
            items.append(t)
    return items


# a bare mention that means the national exam, not a same-named local one
MENTION_PREFERS = {"cuet": "cuet-ug"}
# names too broad to pick one card by: UPSC runs the Civil Services, CDS,
# NDA and more, so "UPSC" alone would land on whichever card comes first;
# "IIM" names the institutes, not one test ("the IIM integrated programmes"
# would otherwise open IIM Bangalore's own test)
AMBIGUOUS_MENTIONS = {"upsc", "iim"}
# exams taken after a degree that the sheet names as a LATER step ("GATE
# for higher studies"): a chip can't say "after B.Tech", and beside the
# JEE chips it would read as another way in after Class 12
LATER_MENTIONS = {"gate"}
# the sheet's name for an exam whose card spells it differently: read as
# "NCHMCT" + "JEE", the hotel-management exam became a JEE Advanced chip
MENTION_REWRITES = {"NCHMCT JEE": "NCHM-JEE"}


def exam_mentions(text, exam_cards):
    """Exams NAMED in the sheet's Entry Exams prose, validated against the
    exams tab so a chip can never dead-end. Catches the routes our cutoff
    tables don't cover (Ayurveda -> NEET, Law -> CLAT/CUET): the sheet
    names them even when we hold no cutoff data for that branch."""
    out = []
    if pd.isna(text):
        return out
    text = str(text)
    for old, new in MENTION_REWRITES.items():
        text = text.replace(old, new)
    # first-appearance order: a set's order changes run to run (hash
    # randomisation), which reshuffled chips on every rebuild
    # "CUET (UG)" is one name: read without its "(UG)" it also matched
    # Christ University's CUET card
    tokens = dict.fromkeys(
        re.findall(r"\b[A-Z][A-Z-]{2,}[A-Za-z]*\b(?:\s*\(UG\))?", str(text)))
    for tok in tokens:
        k = norm(tok)
        if k in AMBIGUOUS_MENTIONS or k in LATER_MENTIONS:
            continue
        preferred = [c for c in exam_cards if c["exam_id"] == MENTION_PREFERS.get(k)]
        for card in preferred + exam_cards:
            hay = [card["acronym"]] + (card.get("aliases") or [])
            if any(norm(h).startswith(k) or k == norm(h) for h in hay):
                # search by the matched card's ACRONYM, not the raw token —
                # "JEE" as a query also matches WBJEE/OJEE/SRMJEE
                out.append({"label": card["acronym"],
                            "href": f"/exams?q={card['acronym']}"})
                break
    return out


# ── college options across every exam we hold cutoffs for ───────────────
# The survey finding this serves: students underestimate cutoffs by ~25%
# and tunnel on one exam. So each career shows a FEW real colleges per
# exam route with the MOST COMPETITIVE closing number we hold (min rank /
# max marks across categories ≈ the General cutoff) — a sense of where
# this leads and how hard the door really is, not a ranking product.

def _num(v):
    try:
        return float(str(v).replace(",", ""))
    except (TypeError, ValueError):
        return None

# per exam: (data file, programme field, row filter, metric field,
#            higher_is_harder, display suffix)
OPTION_SOURCES = {
    "JoSAA": ("public/data/JEE/OPEN.json", "Academic Program Name",
              lambda r: r.get("Gender") == "Gender-Neutral",
              "Closing Rank", False, ""),
    "KCET": ("public/data/KCET/kcet_data.json", "Academic Program Name",
             lambda r: r.get("Language") == "Any" and r.get("Rural/Urban") == "All"
             and r.get("Pool") == "General",
             "Closing Rank", False, ""),
    # "JEE(Main) Seats" rows are JEE Main ranks, not WBJEE ranks
    "WBJEE": ("public/data/WBJEE/wbjee_data.json", "Academic Program Name",
              lambda r: r.get("Seat Type") == "WBJEE Seats", "Closing Rank", False, ""),
    "MHT-CET": ("public/data/MHTCET/mhtcet_data.json", "Academic Program Name",
                lambda r: str(r.get("PWD")) in ("", "None", "False", "No")
                and str(r.get("Defense")) in ("", "None", "False", "No"),
                "Closing Rank", False, ""),
    "OJEE": ("public/data/OJEE/ojee_data.json", "Academic Program Name",
             lambda r: True, "Closing Rank", False, " (JEE Main rank)"),
    "NEET": ("public/data/NEETUG/NEETUG.json", "Academic Program Name",
             lambda r: r.get("Seat Type") == "All India"
             and r.get("Gender") in (None, "", "Gender-Neutral"),
             "Closing Rank", False, " (AIQ)"),
    "CLAT": ("public/data/CLAT/clat_data.json", "Academic Program Name",
             lambda r: not r.get("Women Row") and not r.get("PwD Row")
             and not r.get("Domicile State"),
             "Closing Rank", False, ""),
    "TNEA": ("public/data/TNEA/tnea_data.json", "Branch",
             lambda r: True, "Cutoff Marks", True, "/200 marks"),
    "AIIMS-Nursing": ("public/data/AIIMSNURSING/aiimsnursing_data.json", "Academic Program Name",
                      lambda r: r.get("Seat Category") == "UR",
                      "Closing Rank", False, " (AIIMS nursing rank)"),
    "ICAR-UG": ("public/data/ICARUG/icarug_data.json", "Course Raw",
                lambda r: r.get("Category") == "UR",
                "Cutoff Marks", True, " CUET marks (of 750)"),
    "UPTAC": ("public/data/UPTAC/uptac_data.json", "Branch",
              lambda r: r.get("Category") == "GEN" and r.get("Sub Category") == "None"
              and r.get("Domicile") == "UP" and r.get("Seat Gender") != "WOMEN",
              "Closing Rank", False, " (JEE Main rank)"),
    "HBTU": ("public/data/HBTU/hbtu_data.json", "Branch",
             lambda r: r.get("Category") == "GEN" and r.get("Sub Category") == "None"
             and r.get("Quota") == "Home State",
             "Closing Rank", False, " (JEE Main rank)"),
    # DU / BHU on CUET: each course's own scale, so the suffix is per row
    "DU-CUET": ("public/data/CUET/cuet_data.json", "Academic Program Name",
                lambda r: r.get("University") == "Delhi University"
                and r.get("Category") == "UR",
                "Cutoff Score", True, lambda r: f" / {r['Out Of']} CUET"),
    "BHU-CUET": ("public/data/CUET/cuet_data.json", "Academic Program Name",
                 lambda r: r.get("University") == "BHU" and r.get("Category") == "UR"
                 and r.get("Seat") == "Regular",
                 "Cutoff Score", True, lambda r: f" / {r['Out Of']} CUET"),
    "ALD-CUET": ("public/data/CUET/cuet_data.json", "Academic Program Name",
                 lambda r: r.get("University") == "University of Allahabad"
                 and r.get("Category") == "UR" and not r.get("Cutoff Note"),
                 "Cutoff Score", True, lambda r: f" / {r['Out Of']} CUET"),
    "CUSB-CUET": ("public/data/CUET/cuet_data.json", "Academic Program Name",
                  lambda r: r.get("University") == "Central University of South Bihar"
                  and r.get("Category") == "UR" and not r.get("Cutoff Note"),
                  "Cutoff Score", True, lambda r: f" / {r['Out Of']} CUET"),
    "JNU-CUET": ("public/data/CUET/cuet_data.json", "Academic Program Name",
                 lambda r: r.get("University") == "JNU" and r.get("Category") == "UR",
                 "Cutoff Score", True, lambda r: f" / {r['Out Of']} (JNU merit)"),
    "JMI-CUET": ("public/data/CUET/cuet_data.json", "Academic Program Name",
                 lambda r: r.get("University") == "Jamia Millia Islamia" and r.get("Category") == "UR",
                 "Cutoff Score", True, lambda r: f" / {r['Out Of']} CUET"),
    "BITSAT": ("public/data/BITSAT/bitsat_data.json", "Academic Program Name",
               lambda r: True, "Cutoff Score", True, lambda r: f" / {r['Out Of']} BITSAT"),
    # last: five colleges in one city only fill spare slots
    "JAC-Chandigarh": ("public/data/JACCHD/jacchd_data.json", "Academic Program Name",
                       lambda r: r.get("Category") == "General",
                       "Closing Rank", False, " (JEE Main rank)"),
}

EXAM_LABEL = {"JAC-Chandigarh": "JAC Chandigarh", "AIIMS-Nursing": "AIIMS-EE",
              "ICAR-UG": "ICAR-UG (CUET)", "DU-CUET": "CUET (DU)",
              "BHU-CUET": "CUET (BHU)", "ALD-CUET": "CUET (Allahabad)",
              "CUSB-CUET": "CUET (CUSB)", "JNU-CUET": "CUET (JNU)",
              "JMI-CUET": "CUET (Jamia)"}

_option_cache = {}


def _load_options_file(path):
    if path not in _option_cache:
        with open(path) as fh:
            _option_cache[path] = json.load(fh)
    return _option_cache[path]


def college_options(branch_id, em, tab_link, per_exam=1, total=6):
    """A few real (college, branch, exam, closing number) rows per exam
    route for this career's branch. JoSAA splits into JEE Advanced (IITs)
    vs JEE Main; each row keeps its own rank basis — never compare the
    numbers across exams."""
    if branch_id is None:
        return []
    out = []
    for exam, (path, prog_field, keep, metric, higher, suffix) in OPTION_SOURCES.items():
        raws = set(em[(em.exam == exam) & (em.branch_id == branch_id)].branch_raw)
        if not raws or not os.path.exists(path):
            continue
        best = {}  # college -> (value, row): one line per college per exam
        for r in _load_options_file(path):
            if r.get(prog_field) not in raws or not keep(r):
                continue
            v = _num(r.get(metric))
            if v is None or v <= 0:
                continue
            # KCET prints its college code into the name ("E005  R. V. ...")
            key = re.sub(r"^[A-Z]\d+\s+", "", str(r.get("Institute") or "")).strip()
            if key not in best or (v > best[key][0]) == higher:
                best[key] = (v, r)
        # which college represents this route: the best NIRF-ranked one we
        # can link, then the toughest cutoff. Toughest-number-only surfaced
        # colleges students had never heard of ("random colleges"),
        # and OJEE's JEE-Main ranks in the lakhs read as noise.
        # only a NIRF list that matches the branch counts: a Pharmacy #56
        # must not outrank an Engineering #75 for aerospace engineering
        lists = NIRF_LISTS_BY_BRANCH.get(branch_id, {"Engineering"})
        def nirf_of(college):
            q = tab_link(college)
            cat, rank = NIRF_BY_DISPLAY.get(q, (None, None)) if q else (None, None)
            return rank if cat in lists else 10**6
        rows = [kv for kv in best.items() if higher or kv[1][0] <= 300000]
        rows.sort(key=lambda kv: (nirf_of(kv[0]),
                                  -kv[1][0] if higher else kv[1][0]))
        for college, (v, r) in rows[:per_exam]:
            prog = r.get(prog_field)
            if exam == "JoSAA":
                ct = str(r.get("College Type") or "")
                label = ("JEE Advanced" if ("IIT" in ct and "IIIT" not in ct)
                         else "JEE Main")
            else:
                label = EXAM_LABEL.get(exam, exam)
            sfx = suffix(r) if callable(suffix) else suffix
            display = (f"{v:g}{sfx}" if higher
                       else f"{int(v):,}{sfx}")
            out.append({"college": college,
                        "branch": re.split(r" \((?!Hon)", str(prog))[0],
                        "exam": label, "closing": display,
                        "q": tab_link(college)})
    return out[:total]


COLLEGES_TAB = "public/data/colleges/colleges.json"
NIRF_LISTS_BY_BRANCH = {
    "ARCH": {"Architecture"}, "PLAN": {"Architecture"},
    "PHARMA": {"Pharmacy"}, "MBBS": {"Medical"}, "DENTAL": {"Medical", "Dental"},
    "LLB": {"Law"}, "NURSING": {"Medical"},
    "AGRI": {"Agriculture"}, "HORTI": {"Agriculture"}, "FOREST": {"Agriculture"},
    "FISH": {"Agriculture"}, "SERI": {"Agriculture"},
    "AGRIENG": {"Engineering", "Agriculture"}, "DAIRYENG": {"Engineering", "Agriculture"},
    "FOODENG": {"Engineering", "Agriculture"},
}
# arts, science and commerce degrees (DU / BHU on CUET): colleges are
# ranked on NIRF's College and University lists, not Engineering
for _b in ("ARTS ECON ENGLISH HIST POLISCI PSYCH SOCIALWORK JOURNAL MUSIC TEACH "
           "JAPANESE COMMERCE FIN MATH PHYSICS CHEM BOT ZOO LIFESCI BIOCHEM "
           "COMMUNITYSCI GENSCI GEO GEOGRAPHY STATISTICS ANTHRO").split():
    NIRF_LISTS_BY_BRANCH.setdefault(_b, {"College", "University"})
# a band-only college ranks at its band's top ("101-150" -> 101)
NIRF_BY_DISPLAY = {c["display_name"]: (c["nirf"]["category"],
                                       c["nirf"]["rank"] if c["nirf"]["rank"] is not None
                                       else int(c["nirf"]["latest_band"]["band"].split("-")[0]))
                   for c in json.load(open(COLLEGES_TAB)) if c.get("nirf")}
ACRONYMS = {
    "iit": "indian institute of technology",
    "nit": "national institute of technology",
    "iiit": "indian institute of information technology",
    "iiest": "indian institute of engineering science and technology",
    "spa": "school of planning and architecture",
    "ict": "institute of chemical technology",
    "aiims": "all india institute of medical sciences",
    "iim": "indian institute of management",
}


SUBUNIT = re.compile(r"^(Faculty of Agricultural|Institute of Agricultural Sciences|Palli Siksha|Faculty of Dent)", re.I)


def college_linker():
    """Match a sheet name like 'IIT Delhi' to the Colleges tab's display
    name so the link's ?q= is guaranteed to find it. Conservative: only a
    unique all-tokens match links; names not on the tab (BITS, Jadavpur)
    stay plain text."""
    displays = [c["display_name"] for c in json.load(open(COLLEGES_TAB))]
    dtokens = [(d, set(norm(d).split())) for d in displays]

    exact = {norm(d): d for d in displays}

    def link(name):
        # the tab's own name links as is ("BITS Pilani, Pilani Campus" is a
        # token subset of all three BITS campuses)
        if norm(str(name)) in exact:
            return exact[norm(str(name))]
        base = re.sub(r"\(.*?\)", " ", str(name))  # drop parentheticals
        toks = [ACRONYMS.get(t, t) for t in norm(base).split()]
        toks = set(" ".join(toks).split())
        toks.discard("s")  # possessive left by norm: "King George's"
        if not toks:
            return None
        # a faculty / institute card (ICAR's "Faculty of Agricultural
        # Sciences, Aligarh Muslim University") is not its whole university:
        # "Aligarh Muslim University" on an EEE page must not land there
        hits = [d for d, dt in dtokens if toks <= dt
                and not (SUBUNIT.match(d) and not toks & {"faculty", "institute", "palli"})]
        # the same college listed twice (the dental council's "Armed Forces
        # Medical College, Pune-1" beside the tab's own card): the card
        # whose name is exactly the sheet's wins
        if len(hits) > 1:
            hits = [d for d, dt in dtokens if d in hits and dt == toks] or hits
        return hits[0] if len(hits) == 1 else None

    return link


def split_people(text):
    """Notable People cells list one person per "|" (or per ";" when each
    entry reads "Name: what they did"); the description itself may hold
    commas ("Kalam: former President, rocket scientist"), so those cells
    must not split on commas. Plain name lists still do."""
    if text is None or (isinstance(text, float) and text != text):
        return []
    text = str(text)
    if "|" in text:
        return [t.strip() for t in text.split("|") if t.strip()]
    if ":" in text:
        # ";" ends a person, and so does a comma straight before the next
        # "Name:" (no comma between it and its colon)
        parts = re.split(r";|\n|,\s*(?=[^,:;\n]{2,60}:)", text)
        return [t.strip() for t in parts if t.strip()]
    return split_list(text)


def plain_text(x):
    """utils/search.js plainText: lower case, apostrophes dropped, & -> and,
    other punctuation to spaces."""
    x = re.sub(r"['’`]", "", str(x or "").lower()).replace("&", " and ")
    return re.sub(r"[^a-z0-9]+", " ", x).strip()


def leads_here(ids, cid, exam_cards):
    """A career's chip exams, then every exam whose own page says it leads
    here (its "careers"), so the two directions agree."""
    return ids + [c["exam_id"] for c in exam_cards if c["exam_id"] not in ids
                  and any(k["slug"] == cid for k in c.get("careers") or [])]


def exam_ids_for(chips, exam_cards):
    """The exam cards a career's chips point at, for the Exams tab's
    ?career= filter. A chip names an exam by page (/exams/<id>), by search
    (/exams?q=JEE Main) or by predictor (/predictor?exam=TNEA); a search
    resolves the way the tab's own search does (every word present, short
    words at a word start), preferring an exact acronym / alias, and among
    several hits the paper the predictor uses (JEE Main -> Paper 1)."""
    ids = []

    def matches(card, q):
        hay = " " + plain_text(" ".join([card["name"], card["acronym"], card["scope"],
                                         card.get("scope_state") or "",
                                         *(card.get("aliases") or [])])) + " "
        return all((" " + t) in hay if len(t) <= 4 else t in hay
                   for t in plain_text(q).split())

    def exact(card, q):
        return plain_text(card["acronym"]) == plain_text(q) or any(
            plain_text(a) == plain_text(q) for a in card.get("aliases") or [])

    for chip in chips or []:
        href, label = chip["href"], chip["label"]
        page = re.match(r"^/exams/([^?#]+)", href)
        if page:
            hits = [c for c in exam_cards if c["exam_id"] == page.group(1)]
        else:
            m = re.search(r"[?&](?:q|exam)=([^&#]+)", href)
            q = urllib.parse.unquote(m.group(1)) if m else label
            hits = ([c for c in exam_cards if c.get("predictor_exam") == q]
                    if href.startswith("/predictor") else [])
            if not hits:
                hits = [c for c in exam_cards if exact(c, q) or exact(c, label)]
            if not hits:
                hits = [c for c in exam_cards if matches(c, q)]
                linked = [c for c in hits if c.get("predictor_exam")]
                if len(hits) > 1 and linked:
                    hits = linked
        for c in hits:
            if c["exam_id"] not in ids:
                ids.append(c["exam_id"])
    return ids


def specializations(text):
    out = []
    if pd.isna(text):
        return out
    for part in str(text).split("|"):
        name, _, blurb = part.partition(":")
        if name.strip():
            out.append({"name": name.strip(), "blurb": blurb.strip()})
    return out


def main():
    d = pd.read_csv(SRC)
    tax = pd.read_csv(TAXONOMY)
    parents = tax[tax.primary_branch_id.isna()]
    pmap = {norm(n): i for i, n in parents[["branch_id", "branch_name"]].values}

    tax = pd.read_csv(TAXONOMY)
    tax_vertical = {
        r.branch_id: (str(r.vertical).strip() if pd.notna(r.vertical) and str(r.vertical).strip() else None)
        for r in tax.itertuples()
    }
    em = pd.read_csv(EXAM_MAP)
    exams_by_branch = em.groupby("branch_id")["exam"].agg(lambda s: sorted(set(s)))
    exam_cards = json.load(open(EXAMS_TAB))
    tab_link = college_linker()

    cards, branch_to_career = [], {}
    for _, r in d.iterrows():
        name = str(r["Career Name"]).strip()
        cid = slug(name)
        branch_id = CAREER_BRANCH.get(name) or pmap.get(norm(name))
        exams = []
        cards_by_id = {e["exam_id"]: e for e in exam_cards}
        for eid in CAREER_EXAMS.get(name, []) + ROUTE_EXAMS.get(name, []):
            card = cards_by_id[eid]  # KeyError = an exam the tab lacks
            exams.append({"label": card["acronym"], "href": f"/exams/{eid}"})
        if (branch_id is not None and branch_id in exams_by_branch.index
                and name not in OWN_EXAMS_ONLY):
            for ex in exams_by_branch[branch_id]:
                for label, href in EXAM_LINKS.get(ex, []):
                    # a chip into the predictor must land on rows: JAC
                    # Chandigarh's B.Arch is a Paper 2 rank, kept out of
                    # its predictor, so Architecture gets no JAC chip
                    if href.startswith("/predictor") and ex in OPTION_SOURCES:
                        path, field = OPTION_SOURCES[ex][:2]
                        raws = set(em[(em.exam == ex) & (em.branch_id == branch_id)].branch_raw)
                        if not any(x.get(field) in raws for x in _load_options_file(path)):
                            continue
                    # every CUET university leads to the one CUET chip
                    if not any(e["label"] == label for e in exams):
                        exams.append({"label": label, "href": href})
        # exams the sheet names that our cutoff tables don't carry
        for m in exam_mentions(r["Entry Exams"], exam_cards):
            if not any(e["label"] == m["label"] for e in exams):
                exams.append(m)
        # still nothing? offer the ALL-INDIA exams whose streams include
        # this field (Arts -> CUET (UG)) — national routes only, so a
        # humanities career doesn't drown in university-specific tests
        if not exams:
            for card in exam_cards:
                if card["scope_type"] == "All India" and name in card["streams"]:
                    exams.append({"label": card["acronym"],
                                  "href": f"/exams?q={card['acronym']}"})
                if len(exams) >= 3:
                    break
        # exact-name careers own the reverse link (branch chip -> career);
        # a PINNED rename (Dentistry -> DENTAL) keeps its link too, but never
        # steals a branch an exact-name career already claimed
        if branch_id and norm(name) in pmap:
            branch_to_career[branch_id] = cid
        elif branch_id and CAREER_BRANCH.get(name) == branch_id:
            branch_to_career.setdefault(branch_id, cid)
        # the sheet's derived eligibility: which 11th-12th stream can reach this
        # career. Controlled values; "All" means any stream qualifies.
        streams_raw = (str(r["Eligible Streams (After Class 12)"]).strip()
                       if pd.notna(r["Eligible Streams (After Class 12)"]) else "")
        eligible = sorted({t.strip() for t in streams_raw.split(",") if t.strip()})
        # career domain = the branch taxonomy's vertical (Engineering, Medical
        # Allied…); careers with no branch fall back to their exams / name
        vertical = tax_vertical.get(branch_id) if branch_id else None
        if not vertical:
            joined = " ".join(e["label"] for e in exams).lower() + " " + name.lower()
            if "neet" in joined or re.search(r"medic|nurs|pharm|dent|ayur|homeo|physio|radiol|audiol|lab tech|paramed|veterin|naturopath", joined):
                vertical = "Medical Allied"
            elif "clat" in joined or "law" in joined:
                vertical = "Law"
            elif re.search(r"engineer|technolog|josaa|jee|cet|eapcet|tnea|wbjee|keam|ojee", joined):
                vertical = "Engineering"
            elif re.search(r"commerce|account|finance|business|admin|economics|management", joined):
                vertical = "Commerce & Management"
            elif re.search(r"physics|chemistry|math|biolog|botany|zoolog|geolog|science|forensic", joined):
                vertical = "Science"
            elif re.search(r"arts|english|history|political|psycholog|journal|music|japanese|social|teaching", joined):
                vertical = "Arts & Humanities"
            else:
                vertical = "Other"
        # ~9 filterable domains: the taxonomy's finer verticals fold in
        DOMAIN_FOLD = {
            "Medical Allied": "Medicine & Health", "Medicine": "Medicine & Health",
            "Ayurveda": "Medicine & Health", "Homeopathy": "Medicine & Health",
            "Naturopathy": "Medicine & Health",
            "Commerce": "Commerce & Management", "Management": "Commerce & Management",
            "Humanities": "Arts & Humanities", "Education": "Arts & Humanities",
            "Architecture": "Architecture & Design", "Design": "Architecture & Design",
            # the Branch sheet's "Defence" vertical is "Armed Forces" on the site
            "Defence": "Armed Forces",
        }
        vertical = DOMAIN_FOLD.get(vertical, vertical)
        # sport is its own domain, whatever branch the career sits on
        # (Sports Management on MBA, Sports Psychology on Psychology)
        if name in SPORTS_CAREERS:
            vertical = "Sports"
        # the armed forces are their own domain on the Careers menu;
        # everything without one is "Others"
        if vertical == "Other":
            vertical = "Others"
        cards.append({
            "career_id": cid,
            "name": name,
            "branch_id": branch_id,
            "domain": vertical,
            "eligible_streams": eligible or None,
            # the one class-12 stream a career belongs to (sheet's "Parent
            # Stream"), unlike eligible_streams, which lists every way in
            "parent_stream": parent_stream(r, name),
            # the sheet's "Pay Tier" (High / Mid / Low), a rough guide shown
            # as rupee symbols in the Career Quiz results
            "pay_tier": pay_tier(r, name),
            "day_in_life": str(r["A Day in the Life"]).strip() if pd.notna(r["A Day in the Life"]) else None,
            "impact": str(r["Real-World Impact"]).strip() if pd.notna(r["Real-World Impact"]) else None,
            "entry_exams_text": str(r["Entry Exams"]).strip() if pd.notna(r["Entry Exams"]) else None,
            "exams": exams or None,
            # the exam cards those chips name, plus every exam whose own
            # page says it leads here: the Exams tab's ?career= list, so an
            # exam's "Leads to" and the career's exam list agree
            "exam_ids": leads_here(exam_ids_for(exams, exam_cards), cid,
                                   exam_cards) or None,
            # each college carries the tab's display name as q when it
            # exists there, so 'IIT Delhi' becomes a working link
            "top_colleges": [{"name": n, "q": tab_link(n)}
                             for n in split_list(r["Top Colleges"])],
            "pay": {
                "start": str(r["Starting Pay (0-5 yrs, LPA)"]).strip() if pd.notna(r["Starting Pay (0-5 yrs, LPA)"]) else None,
                "mid": str(r["Mid-Career Pay (5-15 yrs, LPA)"]).strip() if pd.notna(r["Mid-Career Pay (5-15 yrs, LPA)"]) else None,
                "senior": str(r["Senior-Level Pay (15+ yrs, LPA)"]).strip() if pd.notna(r["Senior-Level Pay (15+ yrs, LPA)"]) else None,
            },
            "recruiters": split_list(r["Top Recruiters"]),
            "stability": str(r["Stability Outlook"]).strip() if pd.notna(r["Stability Outlook"]) else None,
            "automation_risk": str(r["Automation Risk"]).strip() if pd.notna(r["Automation Risk"]) else None,
            "where_work": str(r["Where You Can Work"]).strip() if pd.notna(r["Where You Can Work"]) else None,
            "college_options": ([] if name in OWN_EXAMS_ONLY
                                else college_options(branch_id, em, tab_link)),
            "notable_people": split_people(r["Notable People"]),
            "sources": str(r["Sources"]).strip() if pd.notna(r["Sources"]) else None,
            "specializations": specializations(r["Common Specializations (Optional)"]),
            "riasec": riasec_of(r.get("RIASEC Code"), r.get("RIASEC Scores (0-100)")),
        })

    # the list reads A-Z whatever order the sheet's rows are in (renamed
    # careers keep their old row; new ones are appended)
    cards.sort(key=lambda c: c["name"].lower())
    lost = SPORTS_CAREERS - {c["name"] for c in cards}
    assert not lost, f"SPORTS_CAREERS names careers that are gone: {lost}"
    ids = [c["career_id"] for c in cards]
    dupes = {i for i in ids if ids.count(i) > 1}
    assert not dupes, f"duplicate career ids: {dupes}"

    # "See colleges that lead here": the Colleges tab lists colleges whose
    # programmes map to the career, plus the colleges its cutoff table and
    # sheet name (college_ids, so careers with no programme mapping, like
    # Dentistry or the MBBS specialties, still have a list)
    tab = json.load(open(COLLEGES_TAB))
    id_of = {c["display_name"]: c["college_id"] for c in tab}
    offering = defaultdict(set)
    for col in tab:
        for prog in (col.get("programs") or {}).get("list") or []:
            if prog.get("career_id"):
                offering[prog["career_id"]].add(col["college_id"])
    # the IPM-linked management careers list the IIMs too: an IIM programme
    # carries one career_id (Business Administration), so these careers
    # name the IIM cards themselves
    iim_ids = {col["college_id"] for col in tab if col["college_id"].startswith("iim:")}
    ipm_careers = {nm for nm, ids in CAREER_EXAMS.items()
                   if ids is IPM_EXAMS}
    for c in cards:
        named = {id_of[x["q"]] for x in (c["college_options"] or []) + (c["top_colleges"] or [])
                 if x.get("q") in id_of}
        if c["name"] in ipm_careers:
            named |= iim_ids
        c["college_ids"] = sorted(named) or None
        c["has_colleges"] = bool(named or offering[c["career_id"]])
        # only college_ids reaches the page; the per-college cutoff rows
        # and sheet names were for the career page's old Cutoffs section
        del c["college_options"], c["top_colleges"]

    os.makedirs(OUT_DIR, exist_ok=True)
    json.dump(cards, open(f"{OUT_DIR}/careers.json", "w"), indent=1)
    # branches with no career page of their own link to the nearest one
    # (never overriding a branch that has its own)
    for bid, cid in BRANCH_CAREER_FALLBACK.items():
        branch_to_career.setdefault(bid, cid)
    json.dump(branch_to_career, open(f"{OUT_DIR}/branch_to_career.json", "w"), indent=1)
    merged = {slug(o): slug(n) for o, n in MERGED.items()}
    assert set(merged.values()) <= set(ids), "a merged career points at no page"
    json.dump(merged, open(f"{OUT_DIR}/merged_careers.json", "w"), indent=1)
    with_exams = sum(1 for c in cards if c["exams"])
    print(f"{len(cards)} careers -> {OUT_DIR}/careers.json "
          f"({with_exams} with exam chips, {len(branch_to_career)} branch links)")


if __name__ == "__main__":
    main()
