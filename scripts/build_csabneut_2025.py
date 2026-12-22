#!/usr/bin/env python3
"""
Build public/data/CSABNEUT/csabneut_data.json (and the per-state category
list the form uses, csabneut_categories.json) from BigQuery
external_data_sources.csabneut_fact_cutoffs (CSAB-NEUT's OR-CR report;
external_data_sources/csabneut/), latest year.

CSAB-NEUT fills the Government of India's reserved B.E./B.Tech seats for
residents of the 8 North-Eastern states and 5 UTs, in state government and
aided colleges across India plus NERIST. Every seat belongs to one home
state or UT, and each state prints its own categories (Arunachal
'Category-1' / 'Category-2', Mizoram 'ST - Permanent Resident of Mizoram'
...): they are kept as printed, never mapped to GEN / OBC.

Kept: JEE Main Paper 1 CRL rows only (rank_basis). Left out: B.Arch (Paper
2) and, in 2024, three UTs' own merit-list positions (not JEE ranks); the
one NERIST 'UR (PwD)' row (the form has no PwD question for a single seat).
NIC printed ranks of 1,000,000 and more in scientific notation, so those
are rounded (true rank within +-5): "Rank Approx" flags them.

One row per (institute, programme, home state, category, seat gender): the
loosest closing over the year's rounds, with the round it came from.

Card links (College ID) are hand-checked: same college by name, city and
state. A college with no clear card has none.

    GOOGLE_CLOUD_PROJECT=avantifellows python3 scripts/build_csabneut_2025.py
"""
import json
from collections import Counter
from pathlib import Path

from google.cloud import bigquery

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "public/data/CSABNEUT/csabneut_data.json"
CATS_OUT = REPO / "public/data/CSABNEUT/csabneut_categories.json"
COLLEGES = REPO / "public/data/colleges/colleges.json"
TABLE = "avantifellows.external_data_sources.csabneut_fact_cutoffs"

NERIST_POOL = "North East (any NE state, NERIST pool)"
# the report writes '&' ('Andaman & Nicobar Islands'); the form and a
# student's profile write 'and'
HOME = lambda s: s if s == NERIST_POOL else s.replace(" & ", " and ")
# seats any student of that home state can take, whatever their category
OPEN = {"UR", "Open", "UR (PRC)"}
# printing slips only; the categories stay each state's own
TIDY = {"ST( (Plains)": "ST (Plains)", "ST(Hills)": "ST (Hills)"}
# a seat printed for two categories together: open to students of either,
# and not a category a student picks
SHARED = {("Andaman & Nicobar Islands", "Cat - III (A+B)"): ["Category-3 A", "Category-3 B"]}

# institute as printed -> (state the college is in, Colleges-tab card id).
# Checked by hand against colleges.json, Dec 2026. None = no clear card.
INSTITUTE = {
    'AMRUTVAHINI COLLEGE OF ENGG., AMRUTNAGAR, SANGAMNER, DIST. AHMEDNAGAR': ('Maharashtra', 'mhtcet:05162'),
    'AU College of Engineering, Andhra University, Vishakhapatnam, Andhra Pradesh': ('Andhra Pradesh', 'ap-eapcet:AUCE'),
    'Ahmedabad Institute of Technology, Ahmedabad (Gujarat)': ('Gujarat', 'gujcet:ahmedabad institute tech ahmedabad'),
    'Alagappa Chettiar College of Engg. And Technology, Karaikudi, Sivagangai, Tamilnadu': ('Tamil Nadu', 'tnea:5901'),
    "Anjuman-I-Islam's M.H. Saboo Siddik College of Engg. Byculla, Mumbai, Maharashtra": ('Maharashtra', 'mhtcet:03183'),
    'Assam Engg, College, Guwahati, Assam': ('Assam', None),
    'Aurangabad College of Engineering, Aurangabad': ('Maharashtra', 'mhtcet:02250'),
    'BANGALORE INSTITUTE OF TECHNOLOGY, BANGALORE': ('Karnataka', 'kcet:bangalore institute technology k r road bangalore k r road v'),
    "BANSILAL RAMNATH AGARWAL CHARITABLE TRUST'S VISHWAKARMA INSTT. OF TECH., BIBWEWADI, PUNE": ('Maharashtra', 'mhtcet:06273'),
    'BMS College Of Engg, Bangalore, Karnataka': ('Karnataka', 'kcet:b m s college engineering basavanagudi bangalore post box no'),
    'Basaveswar Engineering College, Bagalkote, Karnataka': ('Karnataka', 'kcet:b v v sanghas basaveshwara engineering college bagalkote nij'),
    'Bharti Vidyapeeth College of Engg., Dhankwadi, Pune, Maharashtra': ('Maharashtra', 'C-35417'),
    # the grant-in-aid card: CSAB-NEUT seats are in government and aided colleges
    'Birla Vishwakarma Mahavidyalaya, Vallabh Vidyanagar (Gujarat)': ('Gujarat', 'gujcet:birla vishvakarma maha vidhyalaya v v nagar'),
    'COEP Technological University, Pune': ('Maharashtra', 'mhtcet:16006'),
    'Chaitanya Bharati Institute of Technology, Gandipet, Hyderabad, Telangana': ('Telangana', 'tg-eapcet:CBIT'),
    'Cochin University of Science and Technology, Cochin, Kerala': ('Kerala', 'U-0253'),
    'Coimbatore Institute of Technology, Coimbatore, Tamil Nadu': ('Tamil Nadu', 'tnea:2007'),
    'College of Engineering Trivandrum, Tiruvanthapuram, Kerala': ('Kerala', 'keam:TVE'),
    'D. Y. Patil Institute of Technology, Pimpri, Pune': ('Maharashtra', 'mhtcet:06207'),
    'D.Y.Patil College of Engg. & Tech. Kasaba-Bavada, Kolhapur, Maharashtra': ('Maharashtra', 'mhtcet:06250'),
    "DATTAJIRO KADAM TECH. EDU. SOC'S TEXTILE & ENGG. INST. KOLHAPUR": ('Maharashtra', 'mhtcet:06222'),
    'DR. AMBEDKAR INST. OF TECH., BANGALORE': ('Karnataka', 'kcet:dr ambedkar institute technology bangalore outer ring road n'),
    'DR. BABASAHEB AMBEDKAR TECHNOLOGICAL UNIV., LONERE, RAIGAD': ('Maharashtra', 'mhtcet:03033'),
    'Dayanand Sagar College of Engineering, Bangalore, Karnataka': ('Karnataka', 'kcet:dayananda sagar college engineering bangalore shavige malles'),
    # the card is Deogiri Institute of Engineering and Management Studies: not clearly the same
    'Deogiri Tech. Campus for Engg. & Management Studies, Aurangabad, Maharashtra': ('Maharashtra', None),
    'Dr. J.J. Magdum College of Engg. Jaysingpur, Kolhapur': ('Maharashtra', 'mhtcet:06277'),
    'Dr. Vishwanath Karad MIT World Peace University, Pune, Maharashtra': ('Maharashtra', 'U-0938'),
    'Fr. Conceico Roadrigues Inst. Of Tech. Navi Membai': ('Maharashtra', 'mhtcet:03197'),
    'GOVT. COLLEGE OF ENGG., TIRUNELLVELI': ('Tamil Nadu', 'tnea:4974'),
    'GOVT. ENGG. COLLEGE, MODASA': ('Gujarat', 'gujcet:government engineering college modasa'),
    'Goa College of Engineering, Ponda, North Goa': ('Goa', None),
    'Government College of Engg., Salem, Tamil Nadu': ('Tamil Nadu', 'tnea:2615'),
    'Government College of Engineering and Leather Technology,Salt Lake, Kolkata-700106': ('West Bengal', 'wbjee:goverment college engineering leather technology kolkata'),
    'Government Engg. College, Bhuj': ('Gujarat', 'gujcet:government engineering college bhuj'),
    'Government Engineering College, Barton Hill, Thiruvanthapuram, Kerala': ('Kerala', 'keam:TRV'),
    'Government Engineering College, Chandrapur, Maharashtra': ('Maharashtra', 'mhtcet:04004'),
    'Govt Engineering College, Thrissur, Kerala': ('Kerala', 'keam:TCR'),
    # Aurangabad is now Chhatrapati Sambhajinagar
    'Govt. College of Engg. Aurangabad': ('Maharashtra', 'mhtcet:02008'),
    'Govt. College of Engg., Amravati': ('Maharashtra', 'mhtcet:01002'),
    'Govt. College of Engg., Dharmapuri, Tamil Nadu': ('Tamil Nadu', 'tnea:2369'),
    # the only nearby card is GCE Karad (Satara district): not clearly the same
    'Govt. College of Engg., Satara': ('Maharashtra', None),
    'Govt. College of Technology, Coimbatore, Tamil Nadu': ('Tamil Nadu', 'tnea:2005'),
    'Govt. Engg College, Bhuj, Kutchchh, Gujarat': ('Gujarat', 'gujcet:government engineering college bhuj'),
    'Govt. Engineering College, Bilaspur, Chattishgarh': ('Chhattisgarh', 'C-16635'),
    'Govt.College of Engineering, Kannur, Kerala': ('Kerala', 'keam:KNR'),
    # G. S. Mandal's MIT Aurangabad (the MHT CET list spells it "Maharashtra")
    "Gramaudyogik Shikshan Mandal's Marathwada Institute of Technology, Aurangabad, Maharashtra": ('Maharashtra', 'mhtcet:02113'),
    'Harcourt Butler Technical University, Kanpur, Uttar Pradesh': ('Uttar Pradesh', 'hbtu:harcourt butler technical university kanpur'),
    'INDIRA GANDHI INSTITUTE OF TECHNOLOGY, SARANG': ('Odisha', 'ojee:indira gandhi institute technology sarang'),
    'Indian Institute of Engineering Science and Technology, Shibpur, West Bengal': ('West Bengal', 'U-0584'),
    'Institute of Engineering & Technology, Lucknow, Uttar Pradesh': ('Uttar Pradesh', 'uptac:institute engineering technology lucknow'),
    'JAWAHARLAL NEHRU TECH. UNIVERSITY, HYDERABAD': ('Telangana', 'U-0017'),
    'JORHAT ENGG. COLLEGE, JORHAT, ASSAM': ('Assam', None),
    'Jabalpur Engineering College, Jabalpur, Madhya Pradesh': ('Madhya Pradesh', 'mp-dte:jabalpur engineering college jabalpur jec'),
    'Jadavpur University, Kolkata, West Bengal': ('West Bengal', 'wbjee:jadavpur university'),
    "Janata Shikshan Prasarak Mandal's Babasaheb Naik College of Engineering, Pusad, Yavatmal, Maharastra": ('Maharashtra', 'mhtcet:01117'),
    'Jawaharlal Darda Institute of Engineering & Technology, Gandhi Bhawan, Azad Maidan, Yavatmal, Maharashtra': ('Maharashtra', 'mhtcet:01120'),
    'Jorhat Engg. College, Jorhat': ('Assam', None),
    "K K Wagh Education Society's K K Wagh Institute of Engineering Education & Research, Nashik, Maharastra": ('Maharashtra', 'mhtcet:05121'),
    'KAVIKULGURU INSTITUTE OF TECHNOLOGY AND SCIENCE, RAMTEK, K.K. NAGAR, MOUDA ROAD RAMTEK, DIST- NAGPUR - 441106 (MAHARASTRA)': ('Maharashtra', 'mhtcet:04104'),
    'KLE Technological University, Hubbli': ('Karnataka', 'kcet:kle technological university bvbhoomaraddi college campus vi'),
    'Kamla Nehru Institute of Technology, Sultanpur, Uttar Pradesh': ('Uttar Pradesh', 'uptac:kamla nehru institute technology sultanpur'),
    'LD COLLEGE OF ENGG, AHMEDABAD, GUJARAT': ('Gujarat', None),
    "LOK MANYA TILAK JANKALYAN SHIKHSHAN SANSTHA'S Lokmanya Tilak College of Engineering, VIKAS NAGAR, SEC-4 KOPARKHAIRANE, Navi Mumbai, MAHARASHTRA": ('Maharashtra', 'mhtcet:03196'),
    'Lukhdhirji Engineering College, Morbi, Gujarat': ('Gujarat', 'gujcet:l e college morbi'),
    'M.S. Ramaiah Institute of Technology, Vidya Soudha, MSR Nagar, Msrit Post, Bangalore-560054': ('Karnataka', 'kcet:m s ramaiah institute technology bangalore vidya soudha msr '),
    'MVJ College of Engineering, Bangalore, Karnataka': ('Karnataka', 'kcet:m v j college engineering bangalore near itpb channasandra k'),
    'Madan Mohan Malaviya University of Technology, Gorakhpur': ('Uttar Pradesh', 'U-0739'),
    'Madhav Institute of Technology & Science, Gwalior, Madhya Pradesh': ('Madhya Pradesh', 'mp-dte:madhav institute technology science gwalior deemed universit'),
    'Maharshi Karve Stree Shikshan Samstha’s Cummins College of Engg. for Women, Karvenagar, Pune, Maharashtra': ('Maharashtra', 'mhtcet:06276'),
    'Mahatma Basweshwar Edu Soc M.S Bidve Engg. College, Kondiba Galli, Latur, Maharathra': ('Maharashtra', 'mhtcet:02129'),
    "Mahatma Gandhi Mission's Jawaharlal Nehru Engg College of Engg, Aurangabad": ('Maharashtra', None),
    'Malnad College of Engg., Hassan, Karnataka': ('Karnataka', 'kcet:malnad college engineering hassan p b no 21 salagame road ha'),
    'Mar Athanasius (M.A) College of Engg. Kothamangalam, Kerala': ('Kerala', 'keam:MAC'),
    'Model Engineering College, Thrikkakara, Kochi, Kerala': ('Kerala', None),
    # NIE has a North and a South campus card; the report doesn't say which
    'NATIONAL INSTITUTE OF ENGG. MYSORE, KARNATAKA': ('Karnataka', None),
    'NORTH EASTERN REGIONAL INSTITUTE OF SCIENCE AND TECHNOLOGY': ('Arunachal Pradesh', 'U-0046'),
    'NSS College of Engg, Palakkad, Kerala': ('Kerala', 'keam:NSS'),
    'P S G College of Technology, Peelamedu, Coimbatore, Tamil Nadu': ('Tamil Nadu', 'tnea:2006'),
    'PDA College of Engineering, Kalaburagi, Gulbarga, Karnataka': ('Karnataka', 'kcet:p d a college engineering gulbarga aiwan e shahi area statio'),
    'PES COLLEGE OF ENGINEERING, MANDYA, 571 401, KARNATAKA': ('Karnataka', 'kcet:p e s college engineering mandya mandya 571 401'),
    'PSG College of Technology, Coimbatore, Tamil Nadu': ('Tamil Nadu', 'tnea:2006'),
    'Pandit Deendayal Energy University, Gandhinagar, Gujarat': ('Gujarat', 'gujcet:pandit deendayal energy university gandhinagar'),
    # Pondicherry Engineering College became Puducherry Technological University (2021)
    'Pondicherry Engg. College, Pondicherry': ('Puducherry', 'U-1245'),
    'Punjab Engineering College, (Deemed to be University), Chandigarh': ('Chandigarh', 'U-0080'),
    # the university's own card (its institutes' MP DTE cards hang off it)
    'RAJIV GANDHI PROUDYOGIKI VISHWAVIDYALAYA, BHOPAL, MADHYA PRADESH': ('Madhya Pradesh', 'U-0287'),
    'RV College of Engg., Bangalore, Karnataka': ('Karnataka', 'kcet:r v college engineering bangalore r v vidyaniketan post myso'),
    'Rajiv Gandhi Institute of Technology, Kottayam, Kerala': ('Kerala', 'keam:KTE'),
    'Rewa Engineering College, Rewa, Madhya Pradesh': ('Madhya Pradesh', 'mp-dte:rewa engineering college rewa rec'),
    'SHRI GOVINDRAM SEKSARIA INSTITUTE OF TECHNOLOGY & SCIENCE, INDORE': ('Madhya Pradesh', 'C-36143'),
    'SIDDAGANGA INST. OF TECH., TUMKUR': ('Karnataka', 'kcet:siddaganga institute technology tumkur'),
    'SIR M. VISVESVARAYA INST. OF TECH., BANGALORE': ('Karnataka', 'kcet:sir m visvesvaraya institute technology bangalore krishnadev'),
    "Samarth Samaj's Shivajirao S. Jondhale College of Engg, Dombivli (E), Dist. Thane": ('Maharashtra', 'mhtcet:03193'),
    'Shah & Anchor Kutchi Engineering College, Shivaji Chowk, Chembur, Mumbai, Maharashtra': ('Maharashtra', 'mhtcet:03148'),
    'Shantilal Shah Engg. College, Bhavnagar': ('Gujarat', 'gujcet:shantilal shah engineering college bhavnagar'),
    "Shram Sadhana Bombay Trust's College Of Engg&Tech., Bambhori, Jalgaon, Maharashtra": ('Maharashtra', None),
    'Shri Guru Gobind Singhji Institute of Engineering and Technolog , Nanded, Maharastra': ('Maharashtra', 'mhtcet:02020'),
    'Shri Jayachamarajendra College of Engineering, Mysore, Karnataka': ('Karnataka', 'kcet:sri jayachamarajendra college engineering mysore jss technic'),
    "Shri Shivaji V.P. Sanstha's Bapusaheb Shivajirao Deore College of Engineering, Deopur, Dhule, Maharashtra": ('Maharashtra', 'mhtcet:05103'),
    'Sri Siddartha Institute of Technology, Tumkur, Karnataka': ('Karnataka', 'kcet:sri siddhartha institute technology maralur tumkur'),
    'THE NATIONAL INSTITUTE OF ENGINEERING MYSORE': ('Karnataka', None),
    'TKM College of Engineering, Kollam, Kerala': ('Kerala', 'keam:TKM'),
    'Tezpur University': ('Assam', 'U-0056'),
    'Thanthai Periyar Govt. Institute of Technology, Vellore, Tamil Nadu': ('Tamil Nadu', 'tnea:1516'),
    'Thiagarajar College of Engg. Triupparankundram, Madurai-625015': ('Tamil Nadu', 'tnea:5008'),
    'UNIV. VISHVESWARAYA COLLEGE OF ENGG., K.R. CIRCLE, BANGALORE': ('Karnataka', 'kcet:univesity visvesvaraya college engineering k r circle bangal'),
    'Ujjain Engineering College, Ujjain, Madhya Pradesh': ('Madhya Pradesh', 'mp-dte:ujjain engineering college formerly government engg college '),
    'University College of Engineering (Autonomous), Osmania University, Hyderabad': ('Telangana', None),
    'University College of Engineering (BIT Campus), Anna University, Tiruchirappalli, Tamil Nadu': ('Tamil Nadu', 'tnea:3011'),
    'University of Visheswaraya College of Enginering, Bangalore, Karnataka': ('Karnataka', 'kcet:univesity visvesvaraya college engineering k r circle bangal'),
    'VSS University of Technology, Burla, Sambalpur, Odisha': ('Odisha', 'ojee:veer surendra sai university technology burla'),
    'Veermata Jijabai Technological Institute (VJTI), Matunga East, Mumbai': ('Maharashtra', 'mhtcet:03012'),
    'Vidyalankar Institute of Technology, Mumbai, Maharashtra': ('Maharashtra', 'mhtcet:03139'),
    "Vivekanand Edu. Society's Inst Of Technology, Chembur, Mumbai, Maharathra": ('Maharashtra', 'mhtcet:03185'),
    'Walchand College of Engg., Sangli': ('Maharashtra', 'mhtcet:06007'),
    'YESHWANTRAO CHAVAN COLLEGE OF ENGG., WANADONGRI, NAGPUR': ('Maharashtra', 'mhtcet:04167'),
}

client = bigquery.Client(project="avantifellows", location="asia-south1")
df = client.query(f"""
    SELECT *
    FROM `{TABLE}`
    WHERE year = (SELECT MAX(year) FROM `{TABLE}`)
      AND rank_basis = 'JEE Main Paper 1 CRL rank'
      AND category_raw != 'UR (PwD)'
""").to_dataframe()
year = int(df.year.max())
missing = set(df.institute) - set(INSTITUTE)
assert not missing, f"new institutes, check them by hand: {sorted(missing)}"
cards = {c["college_id"] for c in json.load(open(COLLEGES))}
gone = {cid for _, cid in INSTITUTE.values() if cid} - cards
assert not gone, f"card ids no longer in colleges.json: {gone}"

df["category"] = df.category_raw.map(lambda c: TIDY.get(c, c))
key = ["institute", "programme", "home_state", "category", "seat_gender"]
df = df.assign(best_opening=df.groupby(key).opening_rank.transform("min"))
df = df.sort_values(["closing_rank", "round_no"])
last = df.groupby(key).tail(1)
# the opening rank kept is the row's own min: flag it approximate when that
# round's opening was
open_approx = (df.sort_values("opening_rank").groupby(key).head(1)
               .set_index(key).opening_rank_approx)

rows = []
for r in last.itertuples():
    state, college_id = INSTITUTE[r.institute]
    row = {
        "Institute": r.institute,
        "State": state,
        "Academic Program Name": r.programme,
        "Branch": r.programme,
        "Home State": HOME(r.home_state),
        "Category": r.category,
        "Open Seat": r.category in OPEN,
        "Also For": SHARED.get((r.home_state, r.category), []),
        "Seat Gender": r.seat_gender,
        "Round": r.round,
        "Opening Rank": str(int(r.best_opening)),
        "Closing Rank": str(int(r.closing_rank)),
        "Rank Approx": bool(r.closing_rank_approx)
        or bool(open_approx.loc[tuple(getattr(r, k) for k in key)]),
        "Year": str(r.year),
    }
    if college_id:
        row["College ID"] = college_id
    rows.append(row)
rows.sort(key=lambda x: (x["Home State"], x["Institute"], x["Academic Program Name"], x["Category"]))

# the form's category list: each home state's own (the NERIST pool's open
# seats are offered to every North-Eastern state's students instead)
cats = {}
for x in rows:
    if x["Home State"] != NERIST_POOL:
        cats.setdefault(x["Home State"], set()).update(x["Also For"] or [x["Category"]])
cats = {s: sorted(v, key=lambda c: (c not in OPEN, c)) for s, v in sorted(cats.items())}

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(rows, indent=1) + "\n")
CATS_OUT.write_text(json.dumps(cats, indent=1) + "\n")
print(f"csabneut_data.json: {len(rows)} rows ({year}), {len({x['Institute'] for x in rows})} institutes,"
      f" {sum(1 for x in rows if x.get('College ID'))} rows with a card")
print("Home State:", dict(Counter(x["Home State"] for x in rows)))
print("Round:", dict(Counter(x["Round"] for x in rows)), "| approx:", sum(x["Rank Approx"] for x in rows))
print(json.dumps(cats, indent=1))
