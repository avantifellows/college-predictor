import path from "path";
import CSABNEUT_CATEGORIES from "./public/data/CSABNEUT/csabneut_categories.json";
import {
  courseMax,
  coursePapers,
  courseScore,
  parseScores,
} from "./utils/cuetRules";

/**
 * This file contains configuration objects for various exams such as JEE Main-JOSAA, JEE Main-JAC, JEE Advanced, NEET, and MHT CET.
 * Each configuration object includes details like the exam name, code, form fields, legends, and methods to get data paths and filters.
 * These configurations are used to dynamically generate forms and filter data based on user inputs in the index.js and college_predictor.js files.
 */

/**
 * Example URL with query parameters for JEE Main-JOSAA
 *  http://futures.avantifellow.com/api/exam-result?exam=JEE%20Main-JOSAA&gender=Female-only%20(including%20Supernumerary)&homeState=Karnataka&category=obc_ncl
 */

export const statesList = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Andaman and Nicobar Islands",
  "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Jammu and Kashmir",
  "Ladakh",
  "Lakshadweep",
  "Puducherry",
];

// Default search keys for most exams
const defaultSearchKeys = ["Institute", "State", "Academic Program Name"];

const integerInput = (label, placeholder = label) => ({
  label,
  placeholder,
  inputType: "number",
  step: "1",
  min: "1",
  allowDecimal: false,
});

const decimalInput = (label, placeholder, max = "100") => ({
  label,
  placeholder,
  inputType: "number",
  step: "0.01",
  min: "0",
  max,
  allowDecimal: true,
});

const josaaSpecialQuotaByHomeState = {
  Goa: "GO",
  "Jammu and Kashmir": "JK",
  Ladakh: "LA",
};

// Exported so the mock-allotment simulator (utils/josaaSimulator.js) can reuse
// the exact same AI/HS/OS/JK/GO/LA matching the live predictor uses, instead of
// a second copy of this logic that could quietly drift out of sync.
export const matchesJosaaQuota = (item, homeState) => {
  if (item.Quota === "AI") {
    return true;
  }

  const specialQuota = josaaSpecialQuotaByHomeState[homeState];
  if (specialQuota && item.Quota === specialQuota) {
    return true;
  }

  if (homeState === item.State) {
    return item.Quota === "HS";
  }

  return item.Quota === "OS";
};

// JoSAA fills B.Arch seats at NITs / IIITs / GFTIs on the JEE Main Paper 2A
// rank and B.Planning seats on Paper 2B, not on Paper 1 (OPEN closings of
// 191-4,364 vs Paper 1's lakhs). The form asks for that paper's rank.
export const josaaPaperOf = (program) =>
  ({ architecture: "2A (B.Arch)", planning: "2B (B.Planning)" }[
    String(program || "").toLowerCase()
  ] || null);

export const jeeMainJosaaConfig = {
  name: "JEE Main-JOSAA",
  code: "JEE Main",
  searchKeys: defaultSearchKeys,
  primaryInput: integerInput(
    "Enter JEE Main Category Rank",
    "Enter JEE Main category rank"
  ),
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: [
        { value: "ews", label: "EWS" },
        { value: "ews_pwd", label: "EWS (PwD)" },
        { value: "obc_ncl", label: "OBC-NCL" },
        { value: "obc_ncl_pwd", label: "OBC-NCL (PwD)" },
        { value: "open", label: "OPEN" },
        { value: "open_pwd", label: "OPEN (PwD)" },
        { value: "sc", label: "SC" },
        { value: "sc_pwd", label: "SC (PwD)" },
        { value: "st", label: "ST" },
        { value: "st_pwd", label: "ST (PwD)" },
      ],
    },
    // {
    //   name: "roundNumber",
    //   label: "Select Round Number",
    //   options: ["1", "2", "3", "4", "5", "6"],
    // },
    {
      name: "gender",
      label: "Select Gender",
      options: ["Gender-Neutral", "Female-only (including Supernumerary)"],
    },
    {
      name: "program",
      label: "Select Program",
      options: [
        { value: "engineering", label: "Engineering" },
        { value: "architecture", label: "Architecture" },
        { value: "planning", label: "Planning" },
      ],
    },
    {
      name: "homeState",
      label: "Select Your Home State",
      options: statesList,
    },
  ],
  legend: [
    { key: "AI", value: "All India" },
    { key: "HS", value: "Home State" },
    { key: "OS", value: "Out of State" },
  ],
  getDataPath: (category) => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "JEE",
      `${category}.json`
    );
  },
  getFilters: (query) => {
    const normalizedProgram = String(query.program || "").toLowerCase();
    const baseFilters = [
      (item) => item.Exam === "JEE Main",
      (item) => item.Gender === query.gender,
      (item) => {
        if (normalizedProgram === "architecture") {
          return item["Academic Program Name"]
            .toLowerCase()
            .includes("architecture");
        } else if (normalizedProgram === "planning") {
          return item["Academic Program Name"]
            .toLowerCase()
            .includes("planning");
        } else {
          // Default to Engineering
          return (
            !item["Academic Program Name"]
              .toLowerCase()
              .includes("architecture") &&
            !item["Academic Program Name"].toLowerCase().includes("planning")
          );
        }
      },
    ];

    // query.homeState will now always be a specific state (not "All India")
    return [...baseFilters, (item) => matchesJosaaQuota(item, query.homeState)];
  },
};

// a reserved-category student can take open (General / UR) seats too
const rankReached = (query) => (item) => {
  if (!query.rank) return true;
  const closingRank = parseInt(item["Closing Rank"], 10);
  const userRank = parseInt(query.rank, 10);
  if (isNaN(closingRank) || isNaN(userRank)) return false;
  return closingRank >= userRank;
};

// JAC Delhi: DTU, NSUT, IGDTUW and DSEU's B.Tech on the JEE Main CRL rank,
// latest year, loosest closing over the rounds
// (scripts/build_jacdelhi_2026.py). IIIT-Delhi admits on its own rank and
// B.Arch on Paper 2, so neither is here.
export const jacExamConfig = {
  code: "JEE Main",
  name: "JEE JAC Delhi (DTU, NSUT, IGDTUW, DSEU)",
  searchKeys: defaultSearchKeys,
  primaryInput: integerInput(
    "Enter JEE Main Rank (CRL)",
    "Enter JEE Main common rank (CRL)"
  ),
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: ["General", "EWS", "OBC", "SC", "ST"],
    },
    {
      name: "gender",
      label: "Select Gender",
      options: ["Male", "Female"],
    },
    {
      name: "homeState",
      label: "Select Your Home State",
      helperText:
        "Delhi if you passed Class 12 from a school in Delhi. About 15% of seats are for everyone else.",
      options: ["Delhi", "Outside Delhi"],
    },
    {
      name: "subCategory",
      label: "Any special quota?",
      // JNV Banda pilot: students froze on "defense ward" without a line
      helperText:
        "Defence ward: a child of armed forces personnel. Single girl child: a Delhi girl with no brother or sister.",
      options: [
        "None",
        "PwD",
        "Defence ward",
        "Kashmiri migrant",
        "Single girl child",
      ],
    },
  ],
  legend: [
    { key: "Delhi", value: "Seats for students who passed Class 12 in Delhi" },
    { key: "Outside Delhi", value: "Seats for students from other states" },
    {
      key: "IIIT-Delhi",
      value:
        "Not listed: it admits on its own rank (JEE percentile plus bonus points), not the JEE Main rank",
    },
    {
      key: "Defence ward",
      value: "Seats go by priority group first, then rank",
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "JACDELHI",
      "jacdelhi_data.json"
    );
  },
  getFilters: (query) => {
    const female = query.gender === "Female";
    const pools = ["None"];
    if (female) pools.push("Women's seats");
    if (query.subCategory && query.subCategory !== "None")
      pools.push(query.subCategory);
    return [
      // Kashmiri-migrant seats are open to both regions
      (item) => item.Quota === query.homeState || item.Quota === "All India",
      (item) =>
        item.Category === "Any" ||
        item.Category === "General" ||
        item.Category === query.category,
      (item) => pools.includes(item["Sub Category"]),
      // IGDTUW, the women's seats and single-girl seats
      (item) => female || !item["Women Only"],
      rankReached(query),
    ];
  },
  getSort: () => [["Closing Rank", "ASC"]],
};

export const jeeAdvancedConfig = {
  name: "JEE Advanced",
  code: "JEE Advanced",
  searchKeys: defaultSearchKeys,
  primaryInput: integerInput(
    "Enter JEE Advanced Category Rank",
    "Enter JEE Advanced category rank"
  ),
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: [
        { value: "ews", label: "EWS" },
        { value: "ews_pwd", label: "EWS (PwD)" },
        { value: "obc_ncl", label: "OBC-NCL" },
        { value: "obc_ncl_pwd", label: "OBC-NCL (PwD)" },
        { value: "open", label: "OPEN" },
        { value: "open_pwd", label: "OPEN (PwD)" },
        { value: "sc", label: "SC" },
        { value: "sc_pwd", label: "SC (PwD)" },
        { value: "st", label: "ST" },
        { value: "st_pwd", label: "ST (PwD)" },
      ],
    },
    {
      name: "gender",
      label: "Select Gender",
      options: ["Gender-Neutral", "Female-only (including Supernumerary)"],
    },
    {
      name: "homeState",
      label: "Select Your Home State",
      options: statesList,
    },
  ],
  legend: [
    { key: "AI", value: "All India" },
    { key: "HS", value: "Home State" },
    { key: "OS", value: "Out of State" },
  ],
  getDataPath: (category) => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "JEE",
      `${category}.json`
    );
  },
  getFilters: (query) => {
    const baseFilters = [
      (item) => item.Exam === "JEE Advanced",
      (item) => item.Gender === query.gender,
    ];

    // query.homeState will now always be a specific state (not "All India")
    return [...baseFilters, (item) => matchesJosaaQuota(item, query.homeState)];
  },
};

// Central NEET categories the student self-identifies with (from their NEET form).
// These filter the All-India-Quota rows directly. State-quota rows use each
// state's own category codes and are matched separately (see getFilters).
const neetCentralCategoryOptions = [
  { value: "Open", label: "Open (General)" },
  { value: "OBC", label: "OBC-NCL" },
  { value: "EWS", label: "EWS" },
  { value: "SC", label: "SC" },
  { value: "ST", label: "ST" },
  { value: "Open PwD", label: "Open (PwD)" },
  { value: "OBC PwD", label: "OBC-NCL (PwD)" },
  { value: "EWS PwD", label: "EWS (PwD)" },
  { value: "SC PwD", label: "SC (PwD)" },
  { value: "ST PwD", label: "ST (PwD)" },
];

// The form submits the selected dropdown LABEL (see handleInputChange), while
// the data uses the central-category VALUE ("OBC" not "OBC-NCL"). Map any
// incoming label OR value to the canonical AIQ category so filtering is robust.
const neetCategoryCanonical = (() => {
  const map = {};
  for (const { value, label } of neetCentralCategoryOptions) {
    const norm = (s) =>
      String(s || "")
        .replace(/[^a-z0-9]/gi, "")
        .toLowerCase();
    map[norm(value)] = value;
    map[norm(label)] = value;
  }
  return (input) => {
    const norm = String(input || "")
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase();
    return map[norm] || null;
  };
})();

// ---------------------------------------------------------------------------
// SEAT TYPE classifier (added 2026-07-29 from Karnataka medical-student feedback
// via Amogh). The reports were: "They can see DU quota / puducherry quota / etc
// in the All India list even if it's not applicable to them", and "show college
// type and seat type in state quota list". Root cause (Amogh): seat type was
// being conflated with category because there was NO separate seat-type filter —
// every AIQ-sourced row was shown to every user regardless of eligibility.
//
// Our data has 25 distinct AIQ `Seat Type` values and 13 state ones, spelled
// inconsistently across states (GOVT / Government / Govt. Quota all mean the
// same). This collapses them into the handful of buckets a student can act on.
//
// RESTRICTED = you must belong to a specific domicile/institution/cohort. These
// are the ones that were misleading Karnataka students: DU Quota and IP Quota are
// Delhi-domicile-only, "Internal - Puducherry UT Domicile" is Puducherry-only,
// AMU/Jamia/minority quotas are institution-internal, ESI needs an ESI card, CW
// is armed-forces children/widows, Foreign Country Quota is foreign nationals.
const NEET_SEAT_BUCKETS = [
  // [bucket, test on the normalized Seat Type string]
  ["nri", (s) => s.includes("nonresidentindian") || s.includes("nri")],
  ["deemed", (s) => s.includes("deemed") || s.includes("paidseats")],
  [
    "management",
    (s) => s.includes("management") || s.includes("institutequota"),
  ],
  ["private", (s) => s.includes("private")],
  [
    "restricted",
    (s) =>
      s.includes("delhiuniversity") ||
      s.includes("ipuniversity") ||
      s.includes("dsquota") ||
      s.includes("puducherryutdomicile") ||
      s.includes("amu") ||
      s.includes("jamia") ||
      s.includes("minority") ||
      s.includes("muslim") ||
      s.includes("jain") ||
      s.includes("employeesstateinsurance") ||
      s.includes("esi") ||
      s.includes("foreigncountry") ||
      s.includes("armedforces") ||
      s.includes("cwquota") ||
      s.includes("bscnursingdelhincr"),
  ],
  ["govt", (s) => s.includes("govt") || s.includes("government")],
  ["allindia", (s) => s.includes("allindia")],
  [
    "statequota",
    (s) =>
      s.includes("statequota") ||
      s.includes("openquota") ||
      s.includes("hpquota"),
  ],
];

const neetSeatBucket = (seatType) => {
  const s = String(seatType || "")
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
  for (const [bucket, test] of NEET_SEAT_BUCKETS) {
    if (test(s)) return bucket;
  }
  return "other";
};

// Buckets a normal applicant can actually compete for with no extra credential.
const NEET_OPEN_BUCKETS = new Set([
  "allindia",
  "statequota",
  "govt",
  "private",
  "management",
  "deemed",
  "other",
]);

// a rank scale other than the NEET AIR -> the form field that asks for it
const NEET_RANK_INPUT = {
  "JCECEB state merit rank (CML)": "stateMeritRank",
};

const neetSeatTypeOptions = [
  {
    value: "",
    label:
      "Seats I can apply to (recommended — hides NRI/DU/AMU/ESI-type quotas)",
  },
  { value: "govt-only", label: "Government seats only" },
  { value: "private-management", label: "Private / Management seats" },
  { value: "deemed", label: "Deemed / paid seats (no category reservation)" },
  { value: "all", label: "Show every seat type (incl. restricted quotas)" },
];

export const neetUGConfig = {
  name: "NEET-UG (MBBS, BDS)",
  code: "NEETUG",
  // Institute + State cover both AIQ and state-quota rows for search.
  searchKeys: ["Institute", "State", "Academic Program Name", "Category"],
  primaryInput: integerInput(
    "Enter your NEET All India Rank",
    "Enter your NEET All India Rank"
  ),
  // Marks->rank estimation DISABLED 2026-07-20 (Amogh). The score->AIR model
  // (/api/neet-predict, score_rank_model.json) was fitted on 2025 data, but the
  // 2026 paper was easier and the score-rank distribution shifted a lot (e.g. a
  // 564 score was ~7.4k AIR in 2025 but ~26k in 2026), so the estimate is no
  // longer trustworthy. NEET now takes a directly-entered All India Rank only.
  // The model, API route, fit script and calibration CSV are kept in the repo
  // for when we handle year-to-year difficulty variance — re-enable by
  // uncommenting these three keys and restoring the index.js NEET rank-mode
  // toggle (search "estimator disabled 2026-07-20").
  // estimateMarksInput: {
  //   label: "Enter your NEET marks (out of 720)",
  //   placeholder: "e.g., 545",
  //   min: "0",
  //   max: "720",
  // },
  // estimateApi: "/api/neet-predict",
  // estimateReturnsCategoryRank: false,
  fields: [
    {
      name: "program",
      label: "Select Program",
      options: [
        { value: "MBBS", label: "MBBS" },
        { value: "BDS", label: "BDS" },
        { value: "BSc Nursing", label: "BSc Nursing" },
      ],
    },
    {
      name: "homeState",
      label: "Select Home State",
      // Used for cross-state scoping: a student sees All-India-Quota cutoffs for
      // every college, plus their HOME state's state-quota cutoffs. Options are
      // the states we currently have state-quota data for.
      options: [
        { value: "Andhra Pradesh", label: "Andhra Pradesh" },
        { value: "Assam", label: "Assam" },
        { value: "Bihar", label: "Bihar" },
        { value: "Chandigarh", label: "Chandigarh" },
        { value: "Chhattisgarh", label: "Chhattisgarh" },
        // GGSIPU's Delhi-region seats (DU's are in MCC's file)
        { value: "Delhi", label: "Delhi" },
        { value: "Gujarat", label: "Gujarat" },
        { value: "Haryana", label: "Haryana" },
        { value: "Himachal Pradesh", label: "Himachal Pradesh" },
        { value: "Jammu & Kashmir", label: "Jammu & Kashmir" },
        { value: "Jharkhand", label: "Jharkhand" },
        { value: "Karnataka", label: "Karnataka" },
        { value: "Kerala", label: "Kerala" },
        { value: "Madhya Pradesh", label: "Madhya Pradesh" },
        { value: "Maharashtra", label: "Maharashtra" },
        { value: "Manipur", label: "Manipur" },
        { value: "Mizoram", label: "Mizoram" },
        { value: "Odisha", label: "Odisha" },
        { value: "Punjab", label: "Punjab" },
        { value: "Rajasthan", label: "Rajasthan" },
        { value: "Tamil Nadu", label: "Tamil Nadu" },
        { value: "Telangana", label: "Telangana" },
        { value: "Tripura", label: "Tripura" },
        { value: "Uttar Pradesh", label: "Uttar Pradesh" },
        { value: "Uttarakhand", label: "Uttarakhand" },
        { value: "West Bengal", label: "West Bengal" },
        { value: "Other", label: "Other / Not listed (All India only)" },
      ],
    },
    {
      // Jharkhand's state seats go by JCECEB's own state merit rank, never
      // the NEET AIR: its rows are compared with this rank only (rank_space)
      name: "stateMeritRank",
      label: "JCECEB state merit rank (optional)",
      input: integerInput(
        "JCECEB state merit rank (optional)",
        "Your Jharkhand state merit rank"
      ),
      helperText:
        "Jharkhand's state quota seats go by JCECEB's state merit rank, not your NEET All India Rank. Without it you see Jharkhand's All India Quota seats only.",
      optional: true,
      showWhen: (formData) => formData.homeState === "Jharkhand",
    },
    {
      name: "category",
      label: "Select Category (as on your NEET form)",
      options: neetCentralCategoryOptions,
    },
    {
      // The student's gender, as in JoSAA: a girl is considered for both seat
      // pools, a boy only for seats open to all. Female-only = seats reserved
      // for women (MH 30% / AP·TG 33.3% within each category, plus women-only
      // AIQ institutions like LHMC/RAK/nursing). Optional: unanswered shows
      // everything.
      name: "gender",
      label: "Select Gender (optional)",
      optional: true,
      options: [
        { value: "Gender-Neutral", label: "Male" },
        { value: "Female", label: "Female" },
      ],
    },
    {
      // SEAT TYPE — added from the Karnataka feedback. Default (empty value)
      // hides the restricted quotas a normal applicant cannot use, which is the
      // behaviour students expected all along.
      name: "seatType",
      label: "Select Seat Type",
      optional: true,
      options: neetSeatTypeOptions,
    },
    {
      // Options are populated at runtime from public/data/NEETUG/
      // neet_state_categories.json for the chosen home state (each state uses
      // its own codes). Only shown once a home state with data is selected.
      name: "stateCategory",
      label: "Select Home-State Category (optional)",
      dynamicOptionsByHomeState: true,
      optional: true,
      options: [],
    },
  ],
  legend: [
    { key: "All India", value: "All India Quota (open to every state)" },
    { key: "State Quota", value: "Home-state quota (your home state only)" },
  ],
  getDataPath: () => {
    return path.join(process.cwd(), "public/data/NEETUG/NEETUG.json");
  },
  getFilters: (query) => {
    const normalize = (str) =>
      String(str || "")
        .replace(/[^a-zA-Z0-9]/g, "")
        .toLowerCase();

    return [
      // Program
      (item) => {
        if (!query.program) return true;
        return (
          normalize(item["Academic Program Name"]) === normalize(query.program)
        );
      },
      // Cross-state scoping (mirrors JoSAA AI/HS/OS):
      //   - AIQ-sourced rows: always shown. These are all MCC national
      //     counselling, including the domicile-restricted pools (Delhi
      //     University / IP University / AMU / ESI / ...) which we keep as their
      //     own labeled Seat Type so the list is complete — the student reads the
      //     Seat Type to see which apply to them.
      //   - State-file rows (Maharashtra/Gujarat/...): home-state-only, whatever
      //     their seat-type label (State Quota / Management / NRI / ...), so a
      //     state's private/management pools are gated to that state, not leaked.
      (item) => {
        if ((item["Source"] || "").startsWith("aiq")) return true;
        if (item["Seat Type"] === "All India") return true;
        if (!query.homeState || query.homeState === "Other") return false;
        return normalize(item["State"]) === normalize(query.homeState);
      },
      // SEAT TYPE filter (Karnataka feedback, 2026-07-29). The form submits the
      // option LABEL, so match on label text like the gender filter does.
      (item) => {
        const raw = String(query.seatType || "").toLowerCase();
        const bucket = neetSeatBucket(item["Seat Type"]);
        // ★ `Seat Type = "State Quota"` spans BOTH govt and private colleges — a private college
        //   sells state-quota-priced seats too (Rajasthan: 217 govt vs 134 private under the very
        //   same "State Quota" label; Haryana 42/55; Odisha 58/16). So "Government seats only" MUST
        //   consult College Type, not just the seat pool. Bucketing alone returned MG MC Jaipur
        //   (govt) mislabelled and Adesh/HITECH (private) as "government".
        const collegeType = String(item["College Type"] || "").toLowerCase();
        const isGovtCollege = collegeType
          ? collegeType.startsWith("govt") ||
            collegeType.startsWith("government")
          : bucket === "govt" ||
            bucket === "allindia" ||
            bucket === "statequota";
        if (raw.includes("every seat type")) return true;
        if (raw.includes("government seats only")) return isGovtCollege;
        if (raw.includes("private / management"))
          return (
            !isGovtCollege &&
            (bucket === "private" ||
              bucket === "management" ||
              bucket === "statequota" ||
              bucket === "govt")
          );
        if (raw.includes("deemed")) return bucket === "deemed";
        // Default / "Seats I can apply to": drop the restricted + NRI pools.
        return NEET_OPEN_BUCKETS.has(bucket);
      },
      // Category:
      //   - AIQ rows (all pools, incl. Delhi University / IP / ...) use central
      //     categories -> match the student's chosen NEET-form category exactly.
      //   - **Deemed/paid seats are EXEMPT** (Karnataka feedback): deemed
      //     universities admit on rank + fee with NO category reservation, so
      //     filtering them by the student's category both hides real options from
      //     reserved-category students and implies a reservation that does not
      //     exist.
      //   - State-file rows use the state's own codes (which don't map cleanly
      //     to central categories); we surface all of the home state's rows and
      //     let the student read the Category / Category Label column.
      (item) => {
        if (!query.category) return true;
        if (neetSeatBucket(item["Seat Type"]) === "deemed") return true;
        if ((item["Source"] || "").startsWith("aiq")) {
          // query.category may arrive as the label ("OBC-NCL") or value ("OBC");
          // canonicalize both sides. Match on the BASE category (strip any seat
          // sub-pool annotation like " (PwD)") so the base reservation matches;
          // gender is handled by its own filter below, not here.
          const wanted = neetCategoryCanonical(query.category);
          if (!wanted) return true; // unknown category -> don't over-filter
          const baseCat = String(item["Category"] || "").replace(
            /\s*\(.*\)\s*$/,
            ""
          );
          return neetCategoryCanonical(baseCat) === wanted;
        }
        return true; // AIQ category handled above; state rows handled next
      },
      // Gender is a SEAT-TYPE filter (not an eligibility model): it narrows the
      // list to the seat pool the user picked. Female-only rows are seats
      // reserved for women (MH/AP/TG) or women-only institutions (AIQ LHMC/RAK/
      // nursing); the rest are gender-neutral (open to all).
      //   - "Female"            -> both pools
      //   - "Male" (or an old "Gender-neutral seats" link) -> gender-neutral only
      //   - no selection        -> everything
      // The form submits the option LABEL (see handleQueryObjectChange), so we
      // match on the label text.
      (item) => {
        // Match on the submitted LABEL (the form sends option.label). "female…"
        // -> only female seats; anything mentioning "neutral"/"male" -> only
        // neutral seats; "show all"/empty -> everything.
        const g = String(query.gender || "").toLowerCase();
        const isFemaleSeat =
          (item["Gender"] || "Gender-Neutral") === "Female-only";
        if (g.includes("female")) return true;
        if (g.includes("neutral") || g.includes("male")) return !isFemaleSeat;
        return true; // no selection (or an old "show all seats" link)
      },
      // Home-state category: constrains the home-state (state-file) rows to the
      // picked code. Keys on Source (not the literal "State Quota" label) so it
      // also covers a state's Government / Management / NRI / Institute-Quota
      // rows. AIQ rows are unaffected. No selection -> all home-state rows.
      (item) => {
        if (!query.stateCategory) return true;
        if (String(item["Source"] || "").startsWith("aiq")) return true;
        // ★ The form submits the option LABEL, and since 2026-07-29 those labels are
        //   human-readable ("3BG — Category-3B (OBC) — Govt seat pool") rather than the bare
        //   code. Comparing the whole label against item.Category never matched, so picking ANY
        //   home-state category silently returned zero home-state rows. Take the code, which is
        //   the part before the first em-dash separator, and fall back to the whole string.
        const wanted = String(query.stateCategory).split("—")[0].trim();
        // Compare EXACTLY first. `normalize()` strips non-alphanumerics, which collides distinct
        // Kerala codes: "NR" and "NR *" both normalize to "nr", so picking either returned both
        // (33 + 5 rows). Exact match keeps them apart; the normalized compare stays as a fallback
        // for whitespace/case drift between the dropdown and the data.
        if (String(item["Category"] || "").trim() === wanted) return true;
        const a = String(item["Category"] || "");
        const b = wanted;
        // Only fall back to fuzzy matching when neither side carries a distinguishing marker.
        if (/[*()]/.test(a) !== /[*()]/.test(b)) return false;
        return normalize(a) === normalize(b);
      },
      // Closing-rank filter: show colleges whose closing rank is within reach
      // (0.9 * user AIR headroom). Rank is the primary input — with no rank the
      // predictor has no basis to predict, so return NOTHING (not everything).
      // This matches JoSAA (which also yields no rows without a rank); the old
      // `return true` here wrongly showed every college when the rank was blank.
      // The one exception is a student who asked for the full list of cutoffs.
      // A row on another scale than the NEET AIR (Jharkhand: JCECEB's state
      // merit rank) compares with the rank the student gave on that scale,
      // and is left out when they gave none.
      (item) => {
        if (!query.rank) return query.view === "full";
        const space = item.rank_space || "NEET AIR";
        const mine =
          space === "NEET AIR"
            ? query.rank
            : NEET_RANK_INPUT[space] && query[NEET_RANK_INPUT[space]];
        if (!mine) return false;
        const closingRank = parseInt(item["Closing Rank"], 10);
        const userRank = parseInt(mine, 10);
        if (isNaN(closingRank) || isNaN(userRank)) return false;
        return closingRank >= 0.9 * userRank;
      },
    ];
  },
  getSort: () => [["Closing Rank", "ASC"]],
};

export const mhtCetConfig = {
  name: "MHT CET",
  apiEndpoint: "mhtcet",
  searchKeys: defaultSearchKeys,
  primaryInput: integerInput(
    "Enter Your Merit Rank",
    "Enter your MHT CET rank (or B.Arch/B.Design merit no.)"
  ),
  // Students get their MHT CET result as a percentile; the merit rank only
  // comes weeks later with the state merit list. The CET Cell prints the
  // percentile of the last admitted candidate under every engineering and
  // pharmacy cutoff ("Closing Percentile"), so a percentile compares directly,
  // with no conversion. B.Arch and B.Design rank on other exams, so they stay
  // rank-only. The form offers Rank / Percentile for the streams below and
  // submits `percentile` instead of `rank`.
  percentileInput: decimalInput("Enter Your MHT CET Percentile", "e.g., 92.35"),
  percentileStreams: ["Engineering", "Pharmacy"],
  // A student from outside Maharashtra can take only the All India seats,
  // filled off the CET Cell's All India merit list. That list puts every
  // JEE Main candidate ahead of every MHT CET one in engineering, and NEET
  // ahead of MHT CET in pharmacy, so the percentile they compare is their
  // JEE Main (engineering) or NEET (pharmacy) one, and the rank is their All
  // India merit number. pages/predictor.js swaps these labels in when the
  // home region below is "Outside Maharashtra".
  outOfState: {
    homeState: "Outside Maharashtra",
    rankToggle: "All India Merit No.",
    rankPlaceholder: "Your number on the All India merit list",
    rankHelper:
      "Students from outside Maharashtra can only take the All India seats, which are filled on the CET Cell's All India merit list.",
    percentileExam: { Engineering: "JEE Main", Pharmacy: "NEET" },
    percentileHelper: (exam) =>
      `Your ${exam} percentile. On the All India merit list ${exam} candidates come before MHT CET candidates. If you only took MHT CET, use your All India merit number instead.`,
  },
  fields: [
    {
      // Maharashtra runs a separate CAP per stream and the merit lists are NOT
      // the same number space: engineering and pharmacy rank on MHT-CET,
      // B.Arch on its own merit list (sorted by NATA/2 + Class XII %),
      // B.Design on MAH-B.Design CET. Results must be scoped to one stream or the ranks are meaningless
      // side by side. See the legend for which exam governs which stream.
      //
      // NOTE handleInputChange in pages/index.js submits `selectedOption.label`,
      // not `.value`, so the label IS the query value — keep them identical.
      // A decorative label (e.g. "Engineering (MHT-CET)") silently matches
      // nothing.
      name: "stream",
      label: "Select Stream",
      options: [
        { value: "Engineering", label: "Engineering" },
        { value: "Pharmacy", label: "Pharmacy" },
        { value: "Architecture", label: "Architecture" },
        { value: "B.Design", label: "B.Design" },
      ],
    },
    {
      name: "category",
      label: "Select Category",
      options: [
        { value: "OBC", label: "OBC" },
        { value: "SC", label: "SC" },
        { value: "ST", label: "ST" },
        { value: "Open", label: "Open" },
        { value: "Religious Minority", label: "Religious Minority" },
        { value: "EWS", label: "EWS" },
        { value: "VJ", label: "VJ" },
        { value: "NT", label: "NT" },
        // SEBC is a separate reservation from OBC under Maharashtra law, not a
        // synonym — it closes ~1,000 ranks looser. It used to be folded into
        // OBC, which made the same college+program appear up to 4x all labelled
        // "OBC" with different ranks.
        { value: "SEBC", label: "SEBC" },
        { value: "SBC", label: "SBC" },
        { value: "Orphan", label: "Orphan" },
        { value: "TFWS", label: "TFWS" },
      ],
    },
    {
      name: "gender",
      label: "Select Gender",
      options: [
        { value: "Gender-Neutral", label: "Male" },
        { value: "Female-Only", label: "Female" },
      ],
    },
    {
      // Maharashtra's CAP splits seats by whether the candidate's HOME
      // UNIVERSITY matches the college's, not by state. The CET Cell's section
      // headings read seat-type -> candidate-type, so eligibility comes from the
      // second half ("Home University Seats Allotted to OTHER Than Home
      // University Candidates" is an out-of-region seat).
      // A yes/no question cannot answer this: whether a "Home University" seat
      // is yours depends on WHICH university the college belongs to, and that
      // varies row by row. So ask for the student's own region once, then
      // compare it against each row's Home University (see getFilters).
      //
      // These are the 11 university regions that actually run a home quota.
      // Autonomous / Deemed / SNDT institutes are ~99.7% State Level — they
      // have no home-region quota, so their seats show for every choice.
      name: "homeState",
      label: "Your Home University Region",
      // label MUST equal value: pages/index.js submits selectedOption.label,
      // not .value. A friendly label ("Nagpur") against a data value
      // ("Rashtrasant Tukadoji Maharaj Nagpur University") silently matched
      // nothing, so EVERY Home-University seat was filtered out and students
      // saw only the out-of-region pool. Same trap as the Stream field.
      options: [
        { value: "Mumbai University", label: "Mumbai University" },
        {
          value: "Savitribai Phule Pune University",
          label: "Savitribai Phule Pune University",
        },
        { value: "Shivaji University", label: "Shivaji University" },
        {
          value: "Sant Gadge Baba Amravati University",
          label: "Sant Gadge Baba Amravati University",
        },
        {
          value: "Rashtrasant Tukadoji Maharaj Nagpur University",
          label: "Rashtrasant Tukadoji Maharaj Nagpur University",
        },
        {
          value: "Dr. Babasaheb Ambedkar Marathwada University",
          label: "Dr. Babasaheb Ambedkar Marathwada University",
        },
        {
          value: "Swami Ramanand Teerth Marathwada University, Nanded",
          label: "Swami Ramanand Teerth Marathwada University, Nanded",
        },
        {
          value:
            "Kavayitri Bahinabai Chaudhari North Maharashtra University, Jalgaon",
          label:
            "Kavayitri Bahinabai Chaudhari North Maharashtra University, Jalgaon",
        },
        {
          value: "Punyashlok Ahilyadevi Holkar Solapur University",
          label: "Punyashlok Ahilyadevi Holkar Solapur University",
        },
        { value: "Gondwana University", label: "Gondwana University" },
        {
          value: "Dr. Babasaheb Ambedkar Technological University,Lonere",
          label: "Dr. Babasaheb Ambedkar Technological University,Lonere",
        },
        {
          value: "Outside Maharashtra",
          label: "Outside Maharashtra",
        },
      ],
    },
    {
      name: "isPWD",
      label: "Are you a PWD Student?",
      options: [
        { value: "No", label: "No" },
        { value: "Yes", label: "Yes" },
      ],
    },
    {
      name: "isDefenseWard",
      label: "Are you a Defense Ward Student?",
      // JNV Banda pilot: students didn't know the term and froze on the
      // field — one plain line settles it
      helperText:
        "Defense ward means a child of armed forces personnel (Army, Navy, Air Force). Pick No if that's not you.",
      options: [
        { value: "No", label: "No" },
        { value: "Yes", label: "Yes" },
      ],
    },
  ],
  // Kept deliberately short — the previous version repeated what the dropdowns
  // already say. The one thing a student cannot infer from the form is that
  // B.Arch and B.Design rank on their own merit lists, not MHT-CET's. The
  // B.Arch number is a position on that list (30-3,528 in 2025), not the
  // NATA ÷ 2 + Class XII % score (out of 200) the list is sorted by.
  legend: [
    {
      key: "Architecture",
      value:
        "rank on the B.Arch merit list (from NATA or JEE Main Paper 2 and Class 12 marks), not an MHT-CET rank",
    },
    { key: "B.Design", value: "ranked on MAH-B.Design CET, not MHT-CET" },
    {
      key: "Outside Maharashtra",
      value:
        "only All India seats, ranked on the All India merit list (JEE Main before MHT CET)",
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "MHTCET",
      "mhtcet_data.json"
    );
  },
  getFilters: (query) => [
    (item) => !query.stream || item.Stream === query.stream,
    // All India seats carry no reservation: every out-of-state candidate
    // competes for them whatever their category, PWD or defence status (the
    // homeState filter below shows them only to out-of-state candidates).
    (item) => {
      if (item.State === "All India") return true;
      if (query.category === "TFWS") {
        return item.Category_Key === "TFWS";
      }
      return item.Category === query.category;
    },
    // Maharashtra's 30% female reservation is HORIZONTAL: L-coded seats are
    // reserved for women *in addition to* the gender-neutral G-coded pool, so
    // a female candidate competes for both. Matching Gender exactly hid the
    // larger pool — at Open/rank 5000 it showed 2,191 options instead of the
    // 4,414 she is actually eligible for.
    (item) =>
      /female/i.test(String(query.gender || ""))
        ? item.Gender === "Female-Only" || item.Gender === "Gender-Neutral"
        : item.Gender === "Gender-Neutral",
    // Home-region eligibility. `item.State` says who a seat is open to
    // ("Any" = State Level, "Home University", "Other than Home University",
    // "All India" = All India seats, for candidates from outside Maharashtra)
    // and `item["Home University"]` says which university the college belongs
    // to. A seat is reachable when:
    //
    //   State Level                  -> anyone from Maharashtra
    //   Home University seat         -> only if the college's university is YOURS
    //   Other-than-Home seat         -> only if it is NOT yours
    //
    // Colleges with no home university published (Autonomous / Deemed / SNDT,
    // ~99.7% State Level) have no home quota, so they stay visible either way.
    //
    // A candidate from outside Maharashtra is not a Maharashtra candidate at
    // all: State Level and Home / Other-than-Home seats are not theirs (an
    // "Other than Home University" seat is for a Maharashtra student from a
    // different university region). They get the All India seats only, and
    // Maharashtra students never get those — the All India merit list is a
    // different number space from the state one.
    (item) => {
      if (!query.homeState) return true;
      const seatFor = item.State;
      const outOfState = query.homeState === "Outside Maharashtra";
      if (seatFor === "All India" || outOfState) {
        return seatFor === "All India" && outOfState;
      }
      if (seatFor === "Any") return true;
      const collegeUni = item["Home University"];
      if (!collegeUni || collegeUni === "Autonomous Institute") return true;
      const isMyRegion = collegeUni === query.homeState;
      return seatFor === "Home University" ? isMyRegion : !isMyRegion;
    },
    (item) => item.State === "All India" || item.PWD === query.isPWD,
    (item) =>
      item.State === "All India" || item.Defense === query.isDefenseWard,
    (item) => {
      if (query.rank) {
        const closingRank = parseInt(item["Closing Rank"], 10);
        const userRank = parseInt(query.rank, 10);
        if (!isNaN(closingRank) && !isNaN(userRank)) {
          return closingRank >= userRank;
        }
      }
      return true;
    },
    // A seat is within reach when the last candidate admitted had a
    // percentile at or below the student's. Rows with no printed percentile
    // (B.Arch, B.Design, a few TFWS cells) cannot be compared and are left out.
    //
    // All India seats (out-of-state candidates, whose percentile is JEE Main
    // or NEET — see outOfState above): the All India list ranks JEE Main /
    // NEET candidates ahead of every MHT CET candidate, so a seat whose last
    // admission was an MHT CET candidate ("Score Exam") was open to every
    // JEE Main / NEET candidate who wanted it. Otherwise compare percentiles:
    // JEE Main and NEET candidates sit on one list in percentile order.
    (item) => {
      if (query.view === "full" || !query.percentile) return true;
      const userPercentile = parseFloat(query.percentile);
      if (item.State === "All India" && item["Score Exam"] === "MHT-CET") {
        return !isNaN(userPercentile);
      }
      const closing = item["Closing Percentile"];
      if (closing === null || closing === undefined || isNaN(userPercentile))
        return false;
      return Number(closing) <= userPercentile;
    },
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

export const kcetConfig = {
  name: "KCET",
  searchKeys: ["Institute", "Academic Program Name"],
  primaryInput: integerInput("Enter KCET Rank", "Enter KCET rank"),
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: [
        { value: "1", label: "1" },
        { value: "2A", label: "2A" },
        { value: "2B", label: "2B" },
        { value: "3A", label: "3A" },
        { value: "3B", label: "3B" },
        { value: "General", label: "General" },
        { value: "ST", label: "ST" },
        { value: "SC", label: "SC" },
      ],
    },
    {
      name: "courseType",
      label: "Select Course Type",
      // Medical/Dental and BNYS rank on NEET (the NEET predictor has
      // Karnataka's state quota), Architecture on NATA: not offered here
      options: ["Engineering", "Pharma", "Agriculture"],
    },
    // Kalyana-Karnataka (371(J)) students get reserved seats AND compete
    // for the general ones. 2021 rows (Pharma, Agriculture) print both
    // pools as one, so they are all "General".
    {
      name: "kalyanaKarnataka",
      label: "Are you from the Kalyana-Karnataka region (371J)?",
      options: [
        { value: "No", label: "No" },
        { value: "Yes", label: "Yes" },
      ],
    },
    // Kannada-medium and Rural are HORIZONTAL quotas KEA publishes as
    // separate rows (no row is both) — they EXPAND what a student is
    // eligible for, they never narrow it. Asked as yes/no eligibility, so
    // "Kannada + Rural" can't AND itself into zero results (Akshay's bug).
    {
      name: "kannadaMedium",
      label: "Did you study Class 1 - Class 10 in Kannada Medium?",
      options: [
        { value: "No", label: "No" },
        { value: "Yes", label: "Yes" },
      ],
    },
    {
      name: "rural",
      label: "Are you from a Rural Area?",
      options: [
        { value: "No", label: "No" },
        { value: "Yes", label: "Yes" },
      ],
    },
  ],
  getDataPath: () => {
    return path.join(process.cwd(), "public", "data", "KCET", "kcet_data.json");
  },
  getFilters: (query) => [
    (item) => item.Category === query.category,
    (item) => item["Course Type"] === query.courseType,
    (item) => item.Pool === "General" || query.kalyanaKarnataka === "Yes",
    // eligibility-expanding: everyone sees the base rows; saying Yes ADDS
    // the Kannada / Rural quota rows rather than replacing the base ones
    (item) => item.Language === "Any" || query.kannadaMedium === "Yes",
    (item) => item["Rural/Urban"] === "All" || query.rural === "Yes",
    (item) => {
      if (!query.rank) return true;
      const closingRank = parseInt(item["Closing Rank"], 10);
      const userRank = parseInt(query.rank, 10);
      if (isNaN(closingRank) || isNaN(userRank)) return false;
      if (closingRank <= 0) return false;
      return closingRank >= userRank;
    },
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

export const tneaConfig = {
  name: "TNEA",
  searchKeys: ["Institute", "Course", "District"],
  // TNEA admits on a 200-point cutoff mark, NOT a rank — the global default
  // label ("Enter Rank") was simply wrong here, and the field is filled by the
  // marks calculator rather than typed directly.
  primaryInput: {
    label: "TNEA Cutoff Score",
    placeholder: "e.g., 178.5",
    inputType: "number",
    step: "0.5",
    min: "0",
    max: "200",
    allowDecimal: true,
  },
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: [
        { value: "General/OC", label: "General/OC" },
        { value: "BC", label: "BC" },
        { value: "BCM", label: "BCM" },
        { value: "MBC", label: "MBC" },
        { value: "SC", label: "SC" },
        { value: "SCA", label: "SCA" },
        { value: "ST", label: "ST" },
        // PwD and OBC removed 2026-08-18: TNEA publishes exactly these 7
        // communities (no separate PwD column, and "OBC" is not a TN category —
        // BC/BCM/MBC are). Both options returned wrong or no rows.
      ],
    },
    {
      name: "courseType",
      label: "Select Course Type",
      // Generated from the data (57 canonical courses). The hand-written list
      // had 16, hiding 53 real courses — VLSI (129 rows), Electronics &
      // Instrumentation (91), Food Technology (97), AI & ML (78), Cyber
      // Security and 48 more were unreachable. "(Ss)" suffixes are stripped:
      // self-supporting is already its own column, so the suffix only split
      // the same course into two dropdown entries.
      options: [
        "Any",
        "Computer Science",
        "Electronics and Communications (ECE)",
        "Artificial Intelligence And Data Science",
        "Information Technology",
        "Mechanical",
        "Electrical and Electronics (EEE)",
        "Civil",
        "Biomedical",
        "Bio Technology",
        "Agricultural Engineering",
        "Aerospace",
        "Mechatronics Engineering",
        "Chemical Engineering",
        "Electronics Engineering (Vlsi Design And Technology)",
        "Robotics",
        "Food Technology",
        "Electronics And Instrumentation Engineering",
        "Automobile",
        "Artificial Intelligence And Machine Learning",
        "Computer And Communication Engineering",
        "Pharmaceutical Technology",
        "Fashion Technology",
        "Textile Technology",
        "Electrical Engineering",
        "Instrumentation And Control Engineering",
        "Medical Electronics Engineering",
        "Petro Chemical Technology",
        "Production Engineering",
        "Industrial Bio Technology",
        "Metallurgical Engineering",
        "Cyber Security",
        "Electronics And Computer Engineering",
        "Geo Informatics",
        "Petroleum Engineering",
        "Manufacturing Engineering",
        "Safety And Fire Engineering",
        "Interior Design",
        "B.Plan",
        "Ceramic Technology",
        "Handloom And Textile Technology",
        "Industrial Engineering",
        "Leather Technology",
        "Mechatronics",
        "Apparel Technology",
        "Bio Technology And Bio Chemical Engineering",
        "Material Science And Engineering",
        "Mining Engineering",
        "Petroleum Engineering And Technology",
        "Plastic Technology",
        "Printing & Packing Technology",
        "Rubber And Plastic Technology",
        "Chemical And Electro Chemical Engineering",
        "Environmental Engineering",
        "Bachelor Of Design",
        "Marine Engineering",
        "Environmental Science & Technology",
        "Industrial Engineering And Management",
      ],
    },
    {
      name: "collegeType",
      label: "Select College Type",
      options: [
        "State Government",
        "Private Aided (Government Aided)",
        "Private Un-Aided",
        "Any",
      ],
    },
    {
      name: "district",
      label: "Select District",
      options: [
        "Any",
        "Ariyalur",
        "Chengalpattu",
        "Chennai",
        "Coimbatore",
        "Cuddalore",
        "Dharmapuri",
        "Dindigul",
        "Erode",
        "Kancheepuram",
        "Kanniyakumari",
        "Karur",
        "Krishnagiri",
        "Madurai",
        "Mayiladuthurai",
        "Namakkal",
        "Perambalur",
        "Pudukkottai",
        "Ramanathapuram",
        "Salem",
        "Sivaganga",
        "Thanjavur",
        "The Nilgiris",
        "Theni",
        "Thiruvallur",
        "Thiruvarur",
        "Thoothukkudi",
        "Tiruchirappalli",
        "Tirunelveli",
        "Tiruppur",
        "Tiruvannamalai",
        "Vellore",
        "Viluppuram",
        "Virudhunagar",
      ],
    },
  ],
  getDataPath: () => {
    return path.join(process.cwd(), "public", "data", "TNEA", "tnea_data.json");
  },
  getFilters: (query) => [
    (item) => item.Category === query.category,
    (item) => {
      if (!query.courseType || query.courseType === "Any") return true;
      // The dropdown offers canonical names; the data still carries the
      // "(Ss)" self-supporting suffix on 132 rows. Strip it so picking
      // "Chemical Engineering" also returns "Chemical Engineering (Ss)" —
      // the Self Supporting column already records that distinction.
      const canonical = String(item.Course || "").replace(/\s*\(Ss\)$/i, "");
      return canonical === query.courseType;
    },
    (item) => item.District === query.district || "Any" === query.district,
    (item) =>
      item["College Type"] === query.collegeType || "Any" === query.collegeType,
  ],
  // Cutoff marks DESC — the closest-to-reach seats first, same direction the
  // student's own score is measured in.
  getSort: () => [["Cutoff Marks", "DESC"]],
};

export const josaaConfig = {
  name: "JEE JoSAA (IITs, NITs, etc)",
  code: "JoSAA",
  searchKeys: defaultSearchKeys,
  primaryInput: integerInput(
    "Enter JEE Main Category Rank",
    "Enter JEE Main category rank"
  ),
  estimateMarksInput: {
    label: "Enter JEE Main marks out of 300",
    placeholder: "e.g., 182",
    min: "0",
    max: "300",
  },
  estimatePercentileInput: decimalInput(
    "Enter JEE Main percentile",
    "e.g., 97.45"
  ),
  advancedInput: {
    label: "Enter JEE Advanced Category Rank",
    placeholder: "e.g., 104 or 104P",
  },
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: [
        { value: "ews", label: "EWS" },
        { value: "ews_pwd", label: "EWS (PwD)" },
        { value: "obc_ncl", label: "OBC-NCL" },
        { value: "obc_ncl_pwd", label: "OBC-NCL (PwD)" },
        { value: "open", label: "OPEN" },
        { value: "open_pwd", label: "OPEN (PwD)" },
        { value: "sc", label: "SC" },
        { value: "sc_pwd", label: "SC (PwD)" },
        { value: "st", label: "ST" },
        { value: "st_pwd", label: "ST (PwD)" },
      ],
    },
    {
      name: "gender",
      label: "Select Gender",
      // Ask the student's gender, not a seat pool: a girl is considered for
      // both pools, a boy only for gender-neutral seats. Values stay the
      // pool names (the mock allotment keeps them); the form submits labels.
      options: [
        { value: "Gender-Neutral", label: "Male" },
        { value: "Female-only (including Supernumerary)", label: "Female" },
      ],
    },
    {
      name: "program",
      label: "Select Program",
      options: [
        { value: "engineering", label: "Engineering" },
        { value: "architecture", label: "Architecture" },
        { value: "planning", label: "Planning" },
      ],
    },
    {
      name: "homeState",
      label: "Select Your Home State",
      options: statesList,
    },
    {
      name: "qualifiedJeeAdv",
      label: "Did you qualify JEE Advanced?",
      options: [
        { value: "No", label: "No" },
        { value: "Yes", label: "Yes" },
      ],
    },
  ],
  legend: [
    { key: "AI", value: "All India" },
    { key: "HS", value: "Home State" },
    { key: "OS", value: "Out of State" },
  ],
  getDataPath: (category) => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "JEE",
      `${category}.json`
    );
  },
  getFilters: (query) => {
    const normalizedProgram = String(query.program || "").toLowerCase();
    const baseFilters = [
      // JoSAA's own business rule: a female candidate is considered for
      // BOTH pools — gender-neutral seats and the supernumerary female-only
      // pool (same category rank space). Filtering to Female-only alone hid
      // most of her real options (180-349 of 855 programme pairs publish no
      // female pool at all). A gender-neutral pick stays gender-neutral.
      // "Female" (or the old pool label) -> both pools; anything else -> only
      // gender-neutral seats
      (item) =>
        item.Gender === "All" ||
        item.Gender === "Gender-Neutral" ||
        (/female/i.test(String(query.gender || "")) &&
          item.Gender === "Female-only (including Supernumerary)"),
      (item) => {
        if (normalizedProgram === "architecture") {
          return item["Academic Program Name"]
            .toLowerCase()
            .includes("architecture");
        } else if (normalizedProgram === "planning") {
          return item["Academic Program Name"]
            .toLowerCase()
            .includes("planning");
        } else {
          // Default to Engineering
          return (
            !item["Academic Program Name"]
              .toLowerCase()
              .includes("architecture") &&
            !item["Academic Program Name"].toLowerCase().includes("planning")
          );
        }
      },
    ];

    // Separate filters for JEE Main and JEE Advanced
    const examFilters = [];

    // JEE Main filter
    if (query.mainRank && parseInt(query.mainRank) > 0) {
      examFilters.push((item) => {
        const closingRank = parseInt(item["Closing Rank"]);
        const mainRank = parseInt(query.mainRank);
        return (
          !isNaN(closingRank) &&
          !isNaN(mainRank) &&
          closingRank >= 0.9 * mainRank
        );
      });
    }

    // JEE Advanced filter - only apply if user qualified and provided his jee adv rank
    if (
      query.qualifiedJeeAdv === "Yes" &&
      query.advRank &&
      query.advRank.toString().trim() !== ""
    ) {
      const advRankStr = query.advRank.toString().trim();
      const hasPSuffix = advRankStr.endsWith("P");
      const numericAdvRank = parseInt(advRankStr.replace(/[^0-9]/g, "")) || 0;

      examFilters.push((item) => {
        const closingRankStr = String(item["Closing Rank"] || "").trim();
        const hasClosingPSuffix = closingRankStr.endsWith("P");

        // If input has 'P' suffix, only match ranks that also have 'P' suffix
        // If input doesn't have 'P' suffix, only match ranks that also don't have 'P' suffix
        if (hasPSuffix !== hasClosingPSuffix) {
          return false;
        }

        // Compare numeric values
        const numericClosingRank =
          parseInt(closingRankStr.replace(/[^0-9]/g, "")) || 0;
        return numericClosingRank >= 0.9 * numericAdvRank;
      });
    }

    // If no valid ranks are provided, returning empty false
    // State filter
    const stateFilter = (item) => matchesJosaaQuota(item, query.homeState);

    // If no valid ranks are provided, returning empty false — unless the
    // student asked for the full list of cutoffs, which needs no rank
    if (examFilters.length === 0) {
      return query.view === "full"
        ? [...baseFilters, stateFilter]
        : [...baseFilters, () => false];
    }

    // Combine all filters - a row should match if it passes either rank filter
    return [
      ...baseFilters,
      (item) => examFilters.some((filter) => filter(item)),
      stateFilter,
    ];
  },
};

export const tseApertConfig = {
  // Display name only - the registry key stays "TGEAPCET" so existing URLs
  // and table mappings are untouched. Spaced to match "AP EAPCET".
  name: "TG EAPCET",
  code: "TGEAPCET",
  searchKeys: ["institute_name", "branch_name", "place"],
  primaryInput: integerInput("Enter TG EAPCET Rank", "Enter TG EAPCET rank"),
  fields: [
    {
      name: "category",
      label: "Select Category",
      // SC is deliberately NOT one option. Telangana's 2024 SC Rationalization
      // GO splits it into SC-I / SC-II / SC-III and the 2025 source publishes
      // all three separately, with cutoffs that differ by tens of thousands of
      // ranks (Earth Sciences Univ CSE boys: SC-I 45,412 vs SC-II 120,845).
      // Collapsing them to one "SC" would hide exactly what an SC student
      // needs to know.
      options: [
        { value: "oc", label: "OC" },
        { value: "bc_a", label: "BC-A" },
        { value: "bc_b", label: "BC-B" },
        { value: "bc_c", label: "BC-C" },
        { value: "bc_d", label: "BC-D" },
        { value: "bc_e", label: "BC-E" },
        { value: "sc_i", label: "SC-I" },
        { value: "sc_ii", label: "SC-II" },
        { value: "sc_iii", label: "SC-III" },
        { value: "st", label: "ST" },
        { value: "ews", label: "EWS" },
      ],
    },
    {
      name: "gender",
      label: "Select Gender",
      // Not a preference — Telangana publishes a SEPARATE closing rank per
      // gender for every category, because the 33% women's reservation is a
      // distinct seat pool rather than something applied afterwards.
      options: ["Male", "Female"],
    },
  ],
  // Short by design — these render as inline chips above the table.
  legend: [
    { key: "SC-I / II / III", value: "Separate seat pools, separate cutoffs" },
    { key: "Male / Female", value: "Separate seat pools, separate cutoffs" },
    {
      key: "Local area",
      value: "State-wide rank; OU/KU may be slightly easier",
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "TSEAPERT",
      "tseapert.json"
    );
  },
  getFilters: (query) => {
    const userRank = parseInt(query.rank, 10);
    // pages/index.js submits selectedOption.label, so match on the label text
    // ("BC-A", "SC-I") normalised to the stored value ("bc_a", "sc_i").
    const queryCategory = query.category?.toLowerCase().replace(/-/g, "_");
    const queryGender = query.gender?.toLowerCase();

    return [
      (item) => {
        if (!queryCategory) return true;
        // No EWS->OC fallback any more. The 2024 file had no usable EWS rows so
        // the old config OR-ed in OC to avoid an empty page; the 2025 source
        // publishes a real EWS pool (1,859 rows), and OR-ing OC in now just
        // shows a student seats they are not competing for.
        return item.category === queryCategory;
      },
      (item) => {
        if (!queryGender) return true;
        return item.gender?.toLowerCase() === queryGender;
      },
      (item) => {
        // Lower rank = harder, so a seat is reachable when its closing rank is
        // at or beyond the student's rank.
        const itemRank = parseInt(item.closing_rank, 10);
        if (query.view === "full") return !isNaN(itemRank);
        return !isNaN(itemRank) && itemRank >= userRank;
      },
    ];
  },
  getSort: () => [["closing_rank", "ASC"]],
};

export const gujcetConfig = {
  name: "GUJCET",
  code: "GUJCET",
  searchKeys: ["College Name", "District", "Course"],
  // Default is the ACPC merit RANK, which is what Engineering and Pharmacy
  // students actually hold: ACPC publishes a merit number on the merit card and
  // runs its own estimated-rank tool, so a rank is a real thing a student can
  // look up. The old "Enter Percentage Score" field asked instead for the
  // composite merit SCORE and compared it straight against closing_marks —
  // which silently assumed the student had already computed ACPC's 50:50
  // themselves, while the label invited them to type a Class 12 percentage.
  primaryInput: integerInput("Enter ACPC Merit Rank", "e.g., 6450"),
  // Gujarat's medical, AYUSH, nursing and allied seats are not ACPC's: they
  // are the ACPMEC routes (NEET-UG; Class 12 marks), see acpmecNursingConfig
  fields: [
    {
      name: "category",
      label: "Select Category",
      // Engineering + Pharmacy carry all seven ACPC categories. SEBC is Gujarat's OBC label — a real category, not a synonym for OBC.
      // TFWS (tuition-fee waiver) and ESM (ex-servicemen) are horizontal pools.
      //
      // Labels are bare codes on purpose: pages/index.js submits
      // selectedOption.label and this config's filter does
      // query.category.toLowerCase(), so a decorated label ("SEBC (Gujarat
      // OBC)") lowercases to "sebc (gujarat obc)" and matches NOTHING. The
      // legend below spells the codes out instead.
      options: [
        { value: "general", label: "General" },
        { value: "sebc", label: "SEBC" },
        { value: "ews", label: "EWS" },
        { value: "sc", label: "SC" },
        { value: "st", label: "ST" },
        { value: "tfws", label: "TFWS" },
        { value: "esm", label: "ESM" },
      ],
    },
    {
      name: "program",
      label: "Select Program",
      options: [
        { value: "Engineering", label: "Engineering" },
        { value: "Pharmacy", label: "Pharmacy" },
      ],
    },
  ],
  // Kept deliberately short — these render as inline chips above the table,
  // and long sentences turn the whole strip into a wall of text.
  legend: [
    { key: "SEBC", value: "Gujarat's OBC category" },
    { key: "TFWS", value: "Tuition Fee Waiver (income-based)" },
    { key: "ESM", value: "Ex-Servicemen" },
    { key: "Merit rank", value: "From your ACPC merit card" },
    {
      key: "Merit score",
      value: "50% Class 12 PCM theory + 50% GUJCET, both percentile",
    },
  ],

  getDataPath: () => {
    return path.join(process.cwd(), "public/data/GUJCET/GUJCET.json");
  },
  getFilters: (query) => {
    return [
      (item) => {
        if (query.category) {
          return item.category === query.category.toLowerCase();
        }
        return true;
      },
      (item) => {
        if (query.program) {
          return item.Program === query.program;
        }
        return true;
      },
    ];
  },
  // Merit rank ASC (hardest seat first) with the composite percentile DESC as
  // the tiebreaker. Ordering the results the same way the student's own input
  // is measured keeps "how close am I?" readable down the page. Nulls sort
  // last in either direction (see exam-result.js), which
  // is what keeps the 8 pharmacy ESM rows (null percentile, real rank) ordered.
  getSort: () => [
    ["closing_rank", "ASC"],
    ["closing_marks", "DESC"],
  ],
};

export const wbjeeConfig = {
  name: "WBJEE",
  searchKeys: ["Institute", "Academic Program Name"],
  // WBJEE counsels on the General Merit Rank (GMR) — a single state-wide
  // rank list. WBJEEB also fills some seats from JEE Main: those rows'
  // ranks are JEE Main ranks (up to 15 lakh; GMR stops near 1 lakh), so
  // they are served under JEE Main (wbjeeJeeMainConfig), not here.
  primaryInput: integerInput(
    "Enter WBJEE General Merit Rank (GMR)",
    "Enter WBJEE GMR"
  ),
  fields: [
    {
      name: "category",
      label: "Select Category",
      // Reserved categories exist ONLY under the Home State quota in the
      // ORCR — every All India bucket is Open. Without this note a student
      // picking OBC + All India gets an empty result that reads like a
      // rank problem when it is counselling policy.
      helperText:
        "Reserved categories (EWS, OBC, SC, ST) apply to Home State (West Bengal domicile) seats only. For All India quota seats, everyone competes as Open.",
      // 2026's own vocabulary, verbatim (label == value). WBJEE merged the
      // former OBC-A / OBC-B sub-pools into one "OBC" from 2026, so the old
      // sub-pool names must NOT appear here — they'd match zero rows.
      // Tuition Fee Waiver is a separate seat pool with its own (much
      // tighter) closing ranks, so it is offered as its own option rather
      // than mixed into the open list.
      options: [
        { value: "Open", label: "Open" },
        { value: "EWS", label: "EWS" },
        { value: "OBC", label: "OBC" },
        { value: "SC", label: "SC" },
        { value: "ST", label: "ST" },
        { value: "Open (PwD)", label: "Open (PwD)" },
        { value: "OBC (PwD)", label: "OBC (PwD)" },
        { value: "SC (PwD)", label: "SC (PwD)" },
        { value: "ST (PwD)", label: "ST (PwD)" },
        { value: "Tuition Fee Waiver", label: "Tuition Fee Waiver" },
      ],
    },
    {
      name: "quota",
      label: "Select Quota",
      // Home State = West Bengal domicile seats; All India is open to
      // everyone. Separate competitions with separate closing ranks.
      // label == value, pinned: the form submits the LABEL as the query
      // value (found in the browser audit — a "(West Bengal domicile)"
      // suffix reached the filter verbatim and matched zero rows).
      options: [
        { value: "Home State", label: "Home State" },
        { value: "All India", label: "All India" },
      ],
    },
    {
      name: "collegeType",
      label: "Select College Type",
      options: [
        "Any",
        "Government",
        "Government Aided",
        "State University",
        "Private",
      ],
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "WBJEE",
      "wbjee_data.json"
    );
  },
  getFilters: (query) => [
    (item) => item.Category === query.category,
    (item) => item.Quota === query.quota,
    (item) => item["Seat Type"] === "WBJEE Seats",
    (item) =>
      query.collegeType === "Any" || item["College Type"] === query.collegeType,
    (item) => {
      if (!query.rank) return true;
      const closingRank = parseInt(item["Closing Rank"], 10);
      const userRank = parseInt(query.rank, 10);
      if (isNaN(closingRank) || isNaN(userRank)) return false;
      if (closingRank <= 0) return false;
      return closingRank >= userRank;
    },
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

// WBJEEB's "JEE(Main) Seats": the same file, the rows ranked on JEE Main.
// All are All India / Open (no category or quota to ask); the two B.Arch
// rows are left out, they rank on JEE Main Paper 2.
export const wbjeeJeeMainConfig = {
  name: "WBJEE (JEE Main seats)",
  searchKeys: ["Institute", "Academic Program Name"],
  primaryInput: integerInput("Enter JEE (Main) Rank", "Enter JEE Main rank"),
  fields: [
    {
      name: "collegeType",
      label: "Select College Type",
      options: ["Any", "Government Aided", "Private"],
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "WBJEE",
      "wbjee_data.json"
    );
  },
  getFilters: (query) => [
    (item) =>
      item["Seat Type"] === "JEE(Main) Seats" &&
      !item.Stream.startsWith("B. Arch"),
    (item) =>
      query.collegeType === "Any" || item["College Type"] === query.collegeType,
    (item) => {
      if (!query.rank) return true;
      const closingRank = parseInt(item["Closing Rank"], 10);
      const userRank = parseInt(query.rank, 10);
      if (isNaN(closingRank) || isNaN(userRank)) return false;
      if (closingRank <= 0) return false;
      return closingRank >= userRank;
    },
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

export const keamConfig = {
  name: "KEAM",
  searchKeys: ["Institute", "Academic Program Name"],
  // KEAM allots on the KEAM engineering rank - a single state rank list.
  primaryInput: integerInput("Enter KEAM Rank", "Enter KEAM rank"),
  fields: [
    {
      name: "category",
      label: "Select Category",
      // Labels decode the code in the option itself, NEETUG home-state
      // style: "CODE — description", with getFilters comparing only the
      // code before the separator (the form submits the label). The 13
      // published columns + FW; the long tail of college-specific
      // special-seat codes (MM, Y-series...) is deliberately not offered -
      // each would return a near-empty result.
      helperText:
        "SEBC community seats need Kerala's state community certificate; central OBC certificates are not valid in Kerala.",
      options: [
        "SM — State Merit (open to all)",
        "EZ — Ezhava",
        "MU — Muslim",
        "LA — Latin Catholic and Anglo-Indian",
        "DV — Dheevara",
        "VK — Viswakarma",
        "BH — Billava and Other Backward Hindu",
        "BX — Backward Christian",
        "KN — Kusavan",
        "KU — Kudumbi",
        "SC — Scheduled Caste",
        "ST — Scheduled Tribe",
        "EW — EWS",
        "FW — Fee Waiver (family income up to Rs 2.5 lakh)",
      ],
    },
    {
      name: "collegeType",
      label: "Select College Type",
      // CEE's Type column has exactly two values; G collapses Government
      // and Government-Aided, so the label says both.
      options: ["Any", "Government/Aided", "Private (Self-financing)"],
    },
  ],
  getDataPath: () => {
    return path.join(process.cwd(), "public", "data", "KEAM", "keam_data.json");
  },
  getFilters: (query) => [
    // The dropdown label is "CODE — description" and the form submits the
    // label; the data carries the bare code (the NEETUG home-state lesson).
    (item) =>
      item.Category ===
      String(query.category || "")
        .split("—")[0]
        .trim(),
    (item) =>
      query.collegeType === "Any" || item["College Type"] === query.collegeType,
    (item) => {
      if (!query.rank) return true;
      const closingRank = parseInt(item["Closing Rank"], 10);
      const userRank = parseInt(query.rank, 10);
      if (isNaN(closingRank) || isNaN(userRank)) return false;
      if (closingRank <= 0) return false;
      return closingRank >= userRank;
    },
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

export const apEapcetConfig = {
  name: "AP EAPCET",
  searchKeys: ["Institute", "Academic Program Name", "District"],
  // AP EAPCET allots on the AP EAPCET rank - not comparable to TG-EAPCET
  // even though the exam family shares a name from before bifurcation.
  primaryInput: integerInput("Enter AP EAPCET Rank", "Enter AP EAPCET rank"),
  fields: [
    {
      // B.Pharm / Pharm-D seats are filled on the same rank
      name: "program",
      label: "Select Program",
      options: [
        { value: "Engineering", label: "Engineering" },
        { value: "Pharmacy", label: "Pharmacy" },
      ],
    },
    {
      name: "category",
      label: "Select Category",
      // "CODE - description" labels; getFilters compares the code before
      // the separator (the KEAM pattern - the form submits the label).
      // SC is sub-classified I/II/III from 2025 and BC-A..E are AP's own
      // sub-lists, so there is no single SC or OBC option to offer.
      helperText:
        "AP sub-classifies SC into SC-I, SC-II and SC-III (from 2025) and BC into BC-A to BC-E. Pick the sub-group on your caste certificate.",
      options: [
        "OC — Open Competition",
        "OC_EWS — EWS (within OC)",
        "BCA — Backward Class A",
        "BCB — Backward Class B",
        "BCC — Backward Class C",
        "BCD — Backward Class D",
        "BCE — Backward Class E",
        "SCI — Scheduled Caste I",
        "SCII — Scheduled Caste II",
        "SCIII — Scheduled Caste III",
        "ST — Scheduled Tribe",
      ],
    },
    {
      name: "gender",
      label: "Select Seat Pool",
      // The source's own footnote: "Girls are also eligible for Boys
      // seats" - the Boys column is the open-to-all pool, Girls is the
      // 33% women's reservation.
      options: [
        "Boys — open to all candidates",
        "Girls — women's reservation seats",
      ],
    },
    {
      name: "region",
      label: "Select Region",
      // The college's university region: AU (Andhra University area,
      // north/coastal) or SVU (Sri Venkateswara University area,
      // Rayalaseema/south). Private universities publish separate closing
      // ranks per region pool.
      options: [
        { value: "Any", label: "Any" },
        { value: "AU", label: "AU (Andhra University region)" },
        { value: "SVU", label: "SVU (Sri Venkateswara University region)" },
      ],
    },
    {
      name: "collegeType",
      label: "Select College Type",
      options: [
        "Any",
        "Government University",
        "University (Self-finance)",
        "Private",
        "Private University",
      ],
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "APEAPCET",
      "apeapcet_data.json"
    );
  },
  getFilters: (query) => [
    (item) => !query.program || item.Stream === query.program,
    (item) =>
      item.Category ===
      String(query.category || "")
        .split("—")[0]
        .trim(),
    (item) =>
      item.Gender ===
      String(query.gender || "")
        .split("—")[0]
        .trim(),
    (item) =>
      query.region === "Any" ||
      item.Region ===
        String(query.region || "")
          .split("(")[0]
          .trim(),
    (item) =>
      query.collegeType === "Any" || item["College Type"] === query.collegeType,
    (item) => {
      if (!query.rank) return true;
      const closingRank = parseInt(item["Closing Rank"], 10);
      const userRank = parseInt(query.rank, 10);
      if (isNaN(closingRank) || isNaN(userRank)) return false;
      if (closingRank <= 0) return false;
      return closingRank >= userRank;
    },
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

export const ojeeConfig = {
  name: "OJEE (Odisha B.Tech)",
  searchKeys: ["Institute", "Academic Program Name"],
  // Odisha admits first-year B.Tech on the JEE (Main) rank through OJEE
  // counselling - the input here is a JEE Main rank, NOT an OJEE exam rank.
  primaryInput: integerInput("Enter JEE (Main) Rank", "Enter JEE Main rank"),
  fields: [
    {
      name: "category",
      label: "Select Category",
      // Odisha's published set is small: General / SC / ST / EW.
      // No OBC/SEBC column exists in the source. TFW is its own seat pool
      // with its own (tighter) curve - offered separately, WBJEE-style.
      options: [
        "General",
        "SC — Scheduled Caste",
        "ST — Scheduled Tribe",
        "EW — EWS",
        "TFW — Tuition Fee Waiver seats",
      ],
    },
    {
      name: "seatType",
      label: "Select Seat Pool",
      options: [
        "Gender Neutral — open to all candidates",
        "Female Only — women's reservation seats",
      ],
    },
    {
      name: "quota",
      label: "Select Quota",
      // HS is the main table (Odisha domicile). AI / OS / OL are the
      // non-domicile pools as the source prints them.
      options: [
        "HS — Home State (Odisha domicile)",
        "AI — All India",
        "OS — Outside State",
        "OL",
      ],
    },
  ],
  getDataPath: () => {
    return path.join(process.cwd(), "public", "data", "OJEE", "ojee_data.json");
  },
  getFilters: (query) => [
    (item) =>
      item.Category ===
      String(query.category || "")
        .split("—")[0]
        .trim(),
    (item) =>
      item["Seat Type"] ===
      String(query.seatType || "")
        .split("—")[0]
        .trim(),
    (item) =>
      item.Quota ===
      String(query.quota || "")
        .split("—")[0]
        .trim(),
    (item) => {
      if (!query.rank) return true;
      const closingRank = parseInt(item["Closing Rank"], 10);
      const userRank = parseInt(query.rank, 10);
      if (isNaN(closingRank) || isNaN(userRank)) return false;
      if (closingRank <= 0) return false;
      return closingRank >= userRank;
    },
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

export const jacChandigarhConfig = {
  name: "JEE JAC Chandigarh (CCET, UIET, etc)",
  searchKeys: ["Institute", "Academic Program Name"],
  // JAC Chandigarh admits on the JEE Main (Paper 1) common rank. B.Arch
  // (Paper 2) and the Defence / Sports merit lists are other scales and are
  // not in this file (scripts/build_jacchd_2026.py).
  primaryInput: integerInput("Enter JEE (Main) Rank", "Enter JEE Main rank"),
  fields: [
    {
      name: "category",
      label: "Select Category",
      // must equal the Category strings in jacchd_data.json
      options: [
        "General",
        "EWS",
        "EWS, tuition fee waiver seats",
        "OBC / BC",
        "SC",
        "ST",
        "PwD",
        "OBC PwD",
        "Rural area",
        "Border area",
        "One of only two girl children",
        "Kashmiri migrant",
        "Ward of a Panjab University employee",
        "Orphan",
        "Child or grandchild of a freedom fighter",
        "Thalassemia patient",
        "Cancer patient",
      ],
    },
    {
      name: "homeState",
      label: "Select Your Home State",
      options: ["Chandigarh", "Outside Chandigarh"],
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "JACCHD",
      "jacchd_data.json"
    );
  },
  getFilters: (query) => [
    (item) => item.Category === query.category,
    // Panjab University institutes admit All India; CCET splits Chandigarh
    // domicile (Home State) from everyone else (Other State)
    (item) =>
      item.Quota === "All India" ||
      item.Quota ===
        (query.homeState === "Chandigarh" ? "Home State" : "Other State"),
    (item) => {
      if (!query.rank) return true;
      const closingRank = parseInt(item["Closing Rank"], 10);
      const userRank = parseInt(query.rank, 10);
      if (isNaN(closingRank) || isNaN(userRank)) return false;
      return closingRank >= userRank;
    },
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

export const aiimsNursingConfig = {
  name: "AIIMS B.Sc. (Hons.) Nursing",
  searchKeys: ["Institute"],
  // allotted on the AIIMS B.Sc. Nursing entrance OVERALL rank, 18 AIIMS
  // (scripts/build_aiimsnursing_2025.py)
  primaryInput: integerInput(
    "Enter AIIMS B.Sc. Nursing Rank",
    "Enter AIIMS B.Sc. Nursing overall rank"
  ),
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: ["UR", "EWS", "OBC", "SC", "ST"],
    },
    {
      name: "isPWD",
      label: "Are you a PwBD Student?",
      options: ["No", "Yes"],
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "AIIMSNURSING",
      "aiimsnursing_data.json"
    );
  },
  getFilters: (query) => [
    // UR seats are open to every category; PwBD seats only to PwBD
    // candidates of that category
    (item) => {
      const seats = ["UR", query.category];
      if (query.isPWD === "Yes") {
        seats.push("UR-PWBD", `${query.category}-PWBD`);
      }
      return seats.includes(item["Seat Category"]);
    },
    (item) => {
      if (!query.rank) return true;
      const closingRank = parseInt(item["Closing Rank"], 10);
      const userRank = parseInt(query.rank, 10);
      if (isNaN(closingRank) || isNaN(userRank)) return false;
      return closingRank >= userRank;
    },
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

// IISER Aptitude Test: the seven IISERs' BS-MS / BS / B.Tech seats, 2025
// (scripts/build_iat_2025.py from iiser_fact_cutoffs). IISER publishes every
// category's closing as an IAT OVERALL rank, so the student's overall rank
// compares directly. UR seats are open to every category; PwD seats only to
// PwD candidates.
export const iatConfig = {
  name: "IISER (IAT)",
  searchKeys: ["Institute", "Academic Program Name"],
  primaryInput: integerInput("Enter IAT Rank", "Enter your IAT overall rank"),
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: ["UR", "EWS", "OBC-NCL", "SC", "ST"],
    },
    {
      name: "isPWD",
      label: "Are you a PwD Student?",
      options: ["No", "Yes"],
    },
  ],
  getDataPath: () => {
    return path.join(process.cwd(), "public", "data", "IAT", "iat_data.json");
  },
  getFilters: (query) => [
    (item) => {
      const seats = ["UR", query.category];
      if (query.isPWD === "Yes") {
        seats.push("UR-PwD", `${query.category}-PwD`);
      }
      return seats.includes(item.Category);
    },
    (item) => {
      if (!query.rank) return true;
      const closingRank = parseInt(item["Closing Rank"], 10);
      const userRank = parseInt(query.rank, 10);
      if (isNaN(closingRank) || isNaN(userRank)) return false;
      return closingRank >= userRank;
    },
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

// Gujarat's admission committees (ACPMEC), 2025-26 last ranks
// (scripts/build_acpmec_predictor_data.py). Both lists use one category
// vocabulary; a reserved-category student can also take OPEN seats, and
// PwD seats are only for PwD students. "Vacant" rows are seats that stayed
// empty in the final round: any eligible student could have had one, so
// they always show, after the ranked rows.
const acpmecCategoryFields = [
  {
    name: "category",
    label: "Select Category",
    options: ["OPEN", "SEBC", "EWS", "SC", "ST"],
  },
  {
    name: "isPWD",
    label: "Are you a PwD Student?",
    options: ["No", "Yes"],
  },
];
const acpmecSeatFilter = (query) => (item) =>
  ["OPEN", query.category].includes(item.Category) &&
  (query.isPWD === "Yes" || !item.PwD);
const acpmecLegend = [
  { key: "SEBC", value: "Gujarat's OBC category" },
  { key: "Vacant", value: "Seats left empty in the final round" },
];

// Nursing & allied: no entrance exam. The committee ranks students on Class
// 12 marks; the rank is on its merit list. Final round (8) last ranks.
export const acpmecNursingConfig = {
  name: "Gujarat nursing & allied (ACPMEC)",
  searchKeys: ["Institute", "Course", "District"],
  primaryInput: integerInput(
    "Enter your ACPMEC merit rank (nursing & allied)",
    "e.g., 5200"
  ),
  fields: acpmecCategoryFields,
  legend: acpmecLegend,
  // written out like the other exams' paths: the deploy bundles a data
  // file only when its build-time trace sees this exact shape
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "ACPMEC",
      "acpmec_nursing.json"
    );
  },
  getFilters: (query) => [
    acpmecSeatFilter(query),
    (item) => {
      if (!query.rank || item.Vacant) return true;
      const userRank = parseInt(query.rank, 10);
      return !isNaN(userRank) && item["Closing Rank"] >= userRank;
    },
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

// BAMS / BHMS on the NEET score of the last student admitted (final list).
// Gujarat's MBBS / BDS state quota is in the NEET predictor.
export const acpmecAyushConfig = {
  name: "Gujarat AYUSH (ACPMEC)",
  searchKeys: ["Institute", "Course", "District"],
  primaryInput: decimalInput(
    "Enter NEET Score (out of 720)",
    "e.g., 420",
    "720"
  ),
  fields: acpmecCategoryFields,
  legend: acpmecLegend,
  // written out like the other exams' paths: the deploy bundles a data
  // file only when its build-time trace sees this exact shape
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "ACPMEC",
      "acpmec_ayush.json"
    );
  },
  getFilters: (query) => [
    acpmecSeatFilter(query),
    (item) => {
      if (!query.rank || item.Vacant) return true;
      const userScore = parseFloat(query.rank);
      return !isNaN(userScore) && item["Closing NEET Score"] <= userScore;
    },
  ],
  getSort: () => [["Closing NEET Score", "DESC"]],
};

export const icarUgConfig = {
  name: "ICAR-UG (agriculture, through CUET)",
  searchKeys: ["Institute", "Academic Program Name"],
  // cutoffs are CUET marks over the three subjects ICAR counts, out of 750;
  // ICAR's ranks are stream-wise, so marks are the comparable number
  // (scripts/build_icarug_2025.py)
  primaryInput: decimalInput(
    "Enter CUET Marks (ICAR's three subjects, out of 750)",
    "e.g., 480.5",
    "750"
  ),
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: ["UR", "OBC", "SC", "ST", "EWS", "UPS", "PwD"],
      helperText:
        "UPS is ICAR's quota for students from under-privileged states.",
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "ICARUG",
      "icarug_data.json"
    );
  },
  getFilters: (query) => [
    // UR seats are open to every category
    (item) => item.Category === "UR" || item.Category === query.category,
    (item) => {
      if (!query.rank) return true;
      const cutoff = parseFloat(item["Cutoff Marks"]);
      const marks = parseFloat(query.rank);
      if (isNaN(cutoff) || isNaN(marks)) return false;
      return marks >= cutoff;
    },
  ],
  getSort: () => [["Cutoff Marks", "DESC"]],
};

const UPTAC_CATEGORY = {
  General: "GEN",
  OBC: "OBC",
  SC: "SC",
  ST: "ST",
  EWS: "EWS",
  "Tuition fee waiver seats": "TFW",
};

export const uptacConfig = {
  name: "UPTAC (AKTU and UP colleges)",
  searchKeys: ["Institute", "Academic Program Name"],
  // B.Tech on the JEE Main rank (scripts/build_uptac_2026.py). Regular
  // rounds are for U.P. students; the special round opens its open seats to
  // everyone, so "Domicile" picks the row set.
  primaryInput: integerInput("Enter JEE (Main) Rank", "Enter JEE Main rank"),
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: Object.keys(UPTAC_CATEGORY),
    },
    {
      name: "subCategory",
      label: "Any special quota?",
      options: [
        "None",
        "Defence personnel ward",
        "Freedom fighter dependant",
        "Divyangjan",
      ],
    },
    {
      name: "gender",
      label: "Select Gender",
      options: ["Male", "Female"],
    },
    {
      name: "homeState",
      label: "Are you from Uttar Pradesh?",
      helperText:
        "Yes if you passed Class 12 in U.P. or your parents live in U.P.",
      options: ["Yes", "No"],
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "UPTAC",
      "uptac_data.json"
    );
  },
  getFilters: (query) => {
    const cat = UPTAC_CATEGORY[query.category];
    const female = query.gender === "Female";
    const subs = ["None"];
    if (query.subCategory && query.subCategory !== "None")
      subs.push(query.subCategory);
    if (female) subs.push("Female (UP)");
    return [
      (item) => item.Domicile === (query.homeState === "Yes" ? "UP" : "Any"),
      (item) =>
        cat === "TFW"
          ? item.Category === "TFW"
          : item.Category === "GEN" || item.Category === cat,
      (item) => subs.includes(item["Sub Category"]),
      (item) => female || item["Seat Gender"] !== "WOMEN",
      (item) => {
        if (!query.rank) return true;
        const closingRank = parseInt(item["Closing Rank"], 10);
        const userRank = parseInt(query.rank, 10);
        if (isNaN(closingRank) || isNaN(userRank)) return false;
        return closingRank >= userRank;
      },
    ];
  },
  getSort: () => [["Closing Rank", "ASC"]],
};

export const hbtuConfig = {
  name: "HBTU Kanpur",
  searchKeys: ["Institute", "Academic Program Name"],
  // HBTU's own counselling on the JEE Main CRL rank
  // (scripts/build_hbtu_2026.py). 'Home State' seats are for U.P. students,
  // 'All India' seats for everyone.
  primaryInput: integerInput("Enter JEE (Main) Rank", "Enter JEE Main rank"),
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: Object.keys(UPTAC_CATEGORY),
    },
    {
      name: "subCategory",
      label: "Any special quota?",
      options: [
        "None",
        "Defence personnel ward",
        "Freedom fighter dependant",
        "Divyangjan",
      ],
    },
    {
      name: "gender",
      label: "Select Gender",
      options: ["Male", "Female"],
    },
    {
      name: "homeState",
      label: "Are you from Uttar Pradesh?",
      helperText:
        "Yes if you passed Class 12 in U.P. or your parents live in U.P.",
      options: ["Yes", "No"],
    },
  ],
  getDataPath: () => {
    return path.join(process.cwd(), "public", "data", "HBTU", "hbtu_data.json");
  },
  getFilters: (query) => {
    const cat = UPTAC_CATEGORY[query.category];
    const subs = ["None"];
    if (query.subCategory && query.subCategory !== "None")
      subs.push(query.subCategory);
    if (query.gender === "Female") subs.push("Female (UP)");
    return [
      (item) => query.homeState === "Yes" || item.Quota === "All India",
      (item) =>
        cat === "TFW"
          ? item.Category === "TFW"
          : item.Category === "GEN" || item.Category === cat,
      (item) => subs.includes(item["Sub Category"]),
      (item) => {
        if (!query.rank) return true;
        const closingRank = parseInt(item["Closing Rank"], 10);
        const userRank = parseInt(query.rank, 10);
        if (isNaN(closingRank) || isNaN(userRank)) return false;
        return closingRank >= userRank;
      },
    ];
  },
  getSort: () => [["Closing Rank", "ASC"]],
};

// GGSIPU (IP University, Delhi): B.Tech at its own schools (USICT, USAR,
// USCT, USBAS) and affiliated colleges on the JEE Main CRL rank, latest
// year, loosest closing over the rounds (scripts/build_ggsipu_2026.py).
export const ggsipuConfig = {
  name: "GGSIPU (IP University, Delhi)",
  searchKeys: ["Institute", "Academic Program Name"],
  primaryInput: integerInput(
    "Enter JEE Main Rank (CRL)",
    "Enter JEE Main common rank (CRL)"
  ),
  fields: [
    {
      name: "category",
      label: "Select Category",
      helperText: "OBC seats are for Delhi OBC students only.",
      options: ["General", "EWS", "OBC", "SC", "ST"],
    },
    {
      name: "homeState",
      label: "Select Your Home State",
      helperText: "Delhi if you passed Class 12 from a school in Delhi.",
      options: ["Delhi", "Outside Delhi"],
    },
    {
      name: "subCategory",
      label: "Any special quota?",
      helperText:
        "Sikh and Jain minority seats are at GTBIT (Sikh) and SBIT and Echelon (Jain).",
      options: [
        "None",
        "PwD",
        "Defence ward",
        "Kashmiri migrant",
        "Sikh minority",
        "Jain minority",
      ],
    },
  ],
  legend: [
    { key: "Delhi", value: "Seats for students who passed Class 12 in Delhi" },
    { key: "Outside Delhi", value: "Seats for students from other states" },
    {
      key: "Defence ward",
      value: "Seats go by priority group first, then rank",
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "GGSIPU",
      "ggsipu_data.json"
    );
  },
  getFilters: (query) => {
    const pools = ["None"];
    if (query.subCategory && query.subCategory !== "None")
      pools.push(query.subCategory);
    return [
      // minority and Kashmiri-migrant seats are All India
      (item) => item.Quota === query.homeState || item.Quota === "All India",
      (item) =>
        item.Category === "Any" ||
        item.Category === "General" ||
        item.Category === query.category,
      (item) => pools.includes(item["Sub Category"]),
      rankReached(query),
    ];
  },
  getSort: () => [["Closing Rank", "ASC"]],
};

// CSAB-NEUT: the reserved B.Tech seats for students of the North-Eastern
// states and five UTs, in state colleges across India and NERIST, latest
// year, loosest closing over the rounds (scripts/build_csabneut_2025.py).
// Each seat belongs to one home state, and each state lists its own
// categories, so the category question follows the home state.
const CSABNEUT_NE_STATES = [
  "Arunachal Pradesh",
  "Assam",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Sikkim",
  "Tripura",
];
export const csabNeutConfig = {
  name: "CSAB-NEUT (North-East and UT seats)",
  searchKeys: ["Institute", "Academic Program Name", "State"],
  primaryInput: integerInput(
    "Enter JEE Main Rank (CRL)",
    "Enter JEE Main common rank (CRL)"
  ),
  fields: [
    {
      name: "homeState",
      label: "Select Your Home State or UT",
      helperText:
        "These seats are only for students from these states and UTs.",
      options: Object.keys(CSABNEUT_CATEGORIES),
    },
    {
      name: "stateCategory",
      label: "Select Your Category (as your state lists it)",
      // the home state's own list; shown once a home state is picked
      optionsByField: "homeState",
      optionsMap: CSABNEUT_CATEGORIES,
      options: [],
    },
    {
      name: "gender",
      label: "Select Gender",
      options: ["Male", "Female"],
    },
  ],
  legend: [
    {
      key: "UR / Open",
      value: "Open seats of your state: any category can take them",
    },
    {
      key: "≈",
      value:
        "Rank rounded by the counselling body (ranks above 10 lakh; true rank within 5)",
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "CSABNEUT",
      "csabneut_data.json"
    );
  },
  getFilters: (query) => [
    // NERIST keeps a pool for students of any North-Eastern state
    (item) =>
      item["Home State"] === query.homeState ||
      (item["Home State"].startsWith("North East") &&
        CSABNEUT_NE_STATES.includes(query.homeState)),
    (item) =>
      item["Open Seat"] ||
      item.Category === query.stateCategory ||
      (item["Also For"] || []).includes(query.stateCategory),
    (item) =>
      query.gender === "Female" || item["Seat Gender"] !== "Female-only",
    rankReached(query),
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

// MP DTE: Madhya Pradesh's B.Tech counselling on the JEE Main CRL rank,
// latest year, loosest closing over the first round, its upgrade and the
// second round (scripts/build_mpdte_2026.py). MP students get the MP
// domicile seats and private colleges' general pool; others get the All
// India seats and the general pool's open (UR) seats.
export const mpDteConfig = {
  name: "MP DTE (Madhya Pradesh B.Tech)",
  searchKeys: ["Institute", "Academic Program Name"],
  primaryInput: integerInput(
    "Enter JEE Main Rank (CRL)",
    "Enter JEE Main common rank (CRL)"
  ),
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: Object.keys(UPTAC_CATEGORY),
    },
    {
      name: "subCategory",
      label: "Any special quota?",
      options: [
        "None",
        "Defence (Sainik)",
        "Freedom fighter dependant",
        "Divyangjan (PwD)",
        "NCC",
      ],
    },
    {
      name: "gender",
      label: "Select Gender",
      options: ["Male", "Female"],
    },
    {
      name: "homeState",
      label: "Select Your Home State",
      helperText:
        "Madhya Pradesh if you have an MP domicile certificate. Category and special quota seats are for MP students.",
      options: ["Madhya Pradesh", "Outside Madhya Pradesh"],
    },
  ],
  legend: [
    { key: "MP students", value: "Seats for Madhya Pradesh students" },
    {
      key: "Private college, general pool",
      value:
        "Private colleges' seats: open (UR) seats for any state, the rest for MP students",
    },
    {
      key: "All India seats",
      value:
        "5% of seats at government and university colleges, for students from other states",
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "MPDTE",
      "mpdte_data.json"
    );
  },
  getFilters: (query) => {
    const mp = query.homeState === "Madhya Pradesh";
    const cat = UPTAC_CATEGORY[query.category];
    const subs = ["None"];
    if (query.subCategory && query.subCategory !== "None")
      subs.push(query.subCategory);
    return [
      (item) =>
        item["Open To"] === "Any" ||
        item["Open To"] === (mp ? "MP" : "Outside MP"),
      (item) =>
        cat === "TFW"
          ? item.Category === "TFW"
          : item.Category === "GEN" || item.Category === cat,
      (item) => subs.includes(item["Sub Category"]),
      (item) => query.gender === "Female" || item["Seat Gender"] !== "Female",
      rankReached(query),
    ];
  },
  getSort: () => [["Closing Rank", "ASC"]],
};

// Bihar UGEAC: B.Tech at Bihar's government engineering colleges on the
// UGEAC rank (JEE Main results re-ranked among UGEAC's applicants, never a
// JEE rank), latest year, loosest closing over the regular rounds
// (scripts/build_bceceb_ugeac_2026.py). Bihar residents only. UR seats go
// by the common merit rank; SC, ST, EBC, BC and EWS seats by the rank
// within that category, which the student gives separately.
const UGEAC_CATEGORY = {
  "General (UR)": "UR",
  EWS: "EWS",
  "BC (Backward Class)": "BC",
  "EBC (Extremely Backward Class)": "EBC",
  SC: "SC",
  ST: "ST",
};
export const biharUgeacConfig = {
  name: "Bihar UGEAC (Bihar residents only)",
  searchKeys: ["Institute", "Academic Program Name", "District"],
  primaryInput: {
    ...integerInput(
      "Enter UGEAC Rank (common merit list)",
      "Enter your UGEAC common rank"
    ),
    helperText:
      "The common rank on your UGEAC rank card, not your JEE Main rank. UGEAC admits Bihar residents only.",
  },
  fields: [
    {
      name: "category",
      label: "Select Category",
      helperText: "Reserved seats are for Bihar's own categories.",
      options: Object.keys(UGEAC_CATEGORY),
    },
    {
      name: "categoryRank",
      label: "UGEAC category rank (optional)",
      input: integerInput(
        "UGEAC category rank (optional)",
        "Your rank within your category"
      ),
      helperText:
        "Printed on your UGEAC rank card beside the common rank. Without it you see the open (UR) seats only.",
      optional: true,
      // asked only of a reserved-category student
      showWhen: (formData) =>
        !!formData.category && UGEAC_CATEGORY[formData.category] !== "UR",
    },
    {
      name: "gender",
      label: "Select Gender",
      options: ["Male", "Female"],
    },
  ],
  legend: [
    {
      key: "Common",
      value: "Open (UR) seats, by your common UGEAC rank",
    },
    {
      key: "Category",
      value: "Your category's seats, by your UGEAC category rank",
    },
    {
      key: "Women's seats",
      value: "One-third of each course's seats, for women resident in Bihar",
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "BCECEB",
      "ugeac_data.json"
    );
  },
  getFilters: (query) => {
    const cat = UGEAC_CATEGORY[query.category];
    const full = !query.rank;
    const reached = (item, mine) => {
      if (full) return true;
      const closing = parseInt(item["Closing Rank"], 10);
      const rank = parseInt(mine, 10);
      return !isNaN(closing) && !isNaN(rank) && closing >= rank;
    };
    return [
      (item) => query.gender === "Female" || item["Seat Gender"] !== "Female",
      (item) =>
        item["Rank List"] === "Common"
          ? reached(item, query.rank)
          : cat !== "UR" &&
            item.Category === cat &&
            (full || !!query.categoryRank) &&
            reached(item, query.categoryRank),
    ];
  },
  getSort: () => [
    ["List Order", "ASC"],
    ["Closing Rank", "ASC"],
  ],
};

export const clatConfig = {
  name: "CLAT",
  searchKeys: ["Institute", "Academic Program Name"],
  // CLAT counsels on its All India Rank; the consortium publishes one
  // Cut-Off Rank Table per NLU with that NLU's own state reservation
  // roster. The form asks four simple questions and getFilters resolves
  // them against the decomposed rows — never a 168-code category picker.
  primaryInput: integerInput(
    "Enter CLAT All India Rank (AIR)",
    "Enter CLAT AIR"
  ),
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: ["General", "EWS", "OBC", "SC", "ST"],
    },
    {
      // the shared all-India state list (same as JoSAA): states without NLU
      // domicile rows simply add nothing beyond the all-India rows
      name: "homeState",
      label: "Select Your Home State",
      options: statesList,
    },
    {
      name: "gender",
      label: "Select Gender",
      options: ["Male", "Female"],
    },
    {
      name: "pwd",
      label: "Are you a PWD Student?",
      options: ["Yes", "No"],
    },
  ],
  getDataPath: () => {
    return path.join(process.cwd(), "public", "data", "CLAT", "clat_data.json");
  },
  getFilters: (query) => [
    (item) => {
      const canon = {
        General: "GEN",
        EWS: "EWS",
        OBC: "OBC",
        SC: "SC",
        ST: "ST",
      }[query.category];
      const home = query.homeState || null;
      const domOk =
        item["Domicile State"] === "" ||
        (home && item["Domicile State"] === home);
      const isOverlay = item["Women Row"] || item["PwD Row"];
      // vertical rows for the chosen category (all-India, plus home-state
      // rows; state backward-class rosters count as OBC only via domicile)
      if (!isOverlay && domOk) {
        if (item["Canonical"] === canon) return true;
        if (
          canon === "OBC" &&
          item["Canonical"] === "OBC-like" &&
          home &&
          item["Domicile State"] === home
        )
          return true;
      }
      // horizontal overlays are EXTRA rows, not substitutes
      if (query.gender === "Female" && item["Women Row"] && domOk) return true;
      if (query.pwd === "Yes" && item["PwD Row"] && domOk) return true;
      return false;
    },
    (item) => {
      if (!query.rank) return true;
      const closingRank = parseInt(item["Closing Rank"], 10);
      const userRank = parseInt(query.rank, 10);
      if (isNaN(closingRank) || isNaN(userRank)) return false;
      return closingRank >= userRank;
    },
  ],
  getSort: () => [["Closing Rank", "ASC"]],
};

export const bitsatConfig = {
  name: "BITSAT (BITS Pilani, Goa, Hyderabad)",
  searchKeys: ["Institute", "Academic Program Name"],
  // BITS admits on the BITSAT score alone (no category reservation): one
  // cut-off per campus and programme, BITSAT 2026 (scripts/build_bitsat_data.py)
  primaryInput: decimalInput(
    "Enter BITSAT Score (out of 390)",
    "e.g., 280",
    "390"
  ),
  fields: [
    {
      name: "campus",
      label: "Select Campus",
      options: ["Any", "Pilani", "K K Birla Goa", "Hyderabad"],
    },
  ],
  getDataPath: () => {
    return path.join(
      process.cwd(),
      "public",
      "data",
      "BITSAT",
      "bitsat_data.json"
    );
  },
  getFilters: (query) => [
    (item) =>
      !query.campus || query.campus === "Any" || item.Campus === query.campus,
    (item) => {
      if (!query.rank) return true;
      const score = parseFloat(query.rank);
      return Number.isFinite(score) && score >= item["Cutoff Score"];
    },
  ],
  getSort: () => [["Cutoff Score", "DESC"]],
};

// CCMT: M.Tech / M.Arch / M.Plan at the NITs, IIITs, IIEST and other central
// institutes, AFTER a B.Tech, on the GATE SCORE (out of 1000, higher is
// better; never a rank). One row per institute x programme x eligibility
// group x category, latest year with all six rounds; the closing score is
// the lowest allotted across them (scripts/build_ccmt_2026.py). CCMT's data
// doesn't say which GATE papers each group takes, so the form asks for the
// branch, and every row shows its group.
const CCMT_CATEGORY = {
  General: "OPEN",
  EWS: "EWS",
  "OBC-NCL": "OBC-NCL",
  SC: "SC",
  ST: "ST",
};
// a seat a few points above your score is still worth listing: one CCMT
// cell mixes GATE scores of three years, and seats reopen in the special
// rounds. Rows that need up to this many more points show as a stretch.
export const CCMT_STRETCH = 20;

export const ccmtConfig = {
  name: "CCMT (M.Tech after B.Tech, on GATE score)",
  code: "GATE",
  searchKeys: ["Institute", "Academic Program Name", "Branch"],
  primaryInput: {
    ...decimalInput(
      "Enter your GATE score (out of 1000, not your rank)",
      "e.g., 600",
      "1000"
    ),
    helperText:
      "For after your B.Tech or other degree. The score on your GATE scorecard; CCMT takes GATE scores of the last three years. Also listed: seats up to 20 points above your score, as a stretch.",
  },
  fields: [
    {
      name: "branch",
      label: "M.Tech branch",
      helperText:
        "By branch, not by GATE paper: CCMT doesn't publish which papers each programme's seat groups take. Some programmes split seats into groups by GATE paper or degree; check CCMT's eligibility matrix that yours fits the row's group.",
      options: [
        "Any",
        "Aerospace Engineering",
        "Architecture",
        "Artificial Intelligence / Machine Learning / Data Science",
        "Automobile Engineering",
        "Biomedical Engineering",
        "Biotechnology",
        "Ceramic Engineering",
        "Chemical Engineering",
        "Civil Engineering",
        "Computer Science / Information Technology",
        "Design",
        "Electrical / Electronics / Communications Engineering",
        "Energy Engineering",
        "Engineering Design",
        "Engineering Physics",
        "Environmental Engineering",
        "Food Engineering",
        "General Engineering",
        "Geology / Geophysics / Geological Technology",
        "Industrial / Manufacturing / Production Engineering",
        "Instrumentation Engineering",
        "MBA",
        "Marine / Ocean Engineering",
        "Mathematics And Computing",
        "Mechanical / Mechatronics Engineering",
        "Metallurgy Engineering And Material Science",
        "Mining Engineering",
        "Physics",
        "Planning",
        "Robotics Engineering",
        "Safety Engineering",
        "Teaching",
        "Textile Engineering",
      ],
    },
    {
      name: "category",
      label: "Select Category",
      options: Object.keys(CCMT_CATEGORY),
    },
    {
      name: "isPWD",
      label: "Are you a PwD Student?",
      options: ["No", "Yes"],
    },
  ],
  getDataPath: () => {
    return path.join(process.cwd(), "public", "data", "CCMT", "ccmt_data.json");
  },
  annotate: (rows, query) => {
    const score = parseFloat(query.rank);
    return rows.map((item) => ({
      ...item,
      Seat: `${item.Category === "OPEN" ? "General" : item.Category}${
        item.PwD ? " · PwD" : ""
      }`,
      // your score minus the closing score: below 0 is a stretch
      Margin: Number.isFinite(score) ? score - item["Closing Score"] : null,
    }));
  },
  getFilters: (query) => {
    // a reserved-category student can take General (OPEN) seats too; PwD
    // seats only for a PwD student
    const cats = ["OPEN", CCMT_CATEGORY[query.category] || "OPEN"];
    return [
      (item) => cats.includes(item.Category),
      (item) => !item.PwD || query.isPWD === "Yes",
      (item) =>
        !query.branch || query.branch === "Any" || item.Branch === query.branch,
      (item) =>
        query.view === "full" ||
        (item.Margin !== null && item.Margin >= -CCMT_STRETCH),
    ];
  },
  // General and your category's seats in one programme and group are two
  // cut-offs for one choice: keep the one you clear more easily
  finalize: (rows) => {
    const best = new Map();
    for (const item of rows) {
      const k = [
        item.Institute,
        item["Academic Program Name"],
        item.Group,
      ].join("|");
      const seen = best.get(k);
      if (!seen || item["Closing Score"] < seen["Closing Score"])
        best.set(k, item);
    }
    return [...best.values()];
  },
  // the hardest seats you can reach first
  getSort: () => [["Closing Score", "DESC"]],
};

const CUET_CATEGORY = {
  General: "UR",
  OBC: "OBC",
  SC: "SC",
  ST: "ST",
  EWS: "EWS",
};

export const cuetConfig = {
  name: "CUET UG (central universities)",
  searchKeys: ["Institute", "Academic Program Name", "University"],
  // DU and BHU admit on a per-course sum of CUET papers, so the student
  // enters each paper's score (components/CuetScoreInput) instead of one
  // number, and annotate() works out their score for every course from the
  // course's rule (utils/cuetRules.js, scripts/build_cuet_2025.py).
  scoreInput: "cuet",
  fields: [
    {
      name: "category",
      label: "Select Category",
      options: Object.keys(CUET_CATEGORY),
    },
    {
      name: "isPWD",
      label: "Are you a PwBD Student?",
      options: ["No", "Yes"],
    },
    {
      name: "gender",
      label: "Select Gender",
      options: ["Male", "Female"],
    },
    {
      name: "university",
      label: "Select University",
      options: [
        "All",
        "Delhi University",
        "BHU",
        "University of Allahabad",
        "Central University of South Bihar",
        "JNU",
        "Jamia Millia Islamia",
      ],
    },
  ],
  getDataPath: () => {
    return path.join(process.cwd(), "public", "data", "CUET", "cuet_data.json");
  },
  annotate: (rows, query) => {
    const scores = parseScores(query.scores);
    return rows.map((item) => {
      const score = courseScore(item.Rule, scores);
      return {
        ...item,
        "Papers Counted": coursePapers(item.Rule),
        "Out Of": courseMax(item.Rule),
        "Your Score": score,
        // how far above the cutoff, as a share of the course's scale (750
        // or 1000), so courses on different scales sort together
        Margin:
          score === null
            ? null
            : (score - item["Cutoff Score"]) / courseMax(item.Rule),
      };
    });
  },
  getFilters: (query) => {
    const seats = ["UR", CUET_CATEGORY[query.category]];
    if (query.isPWD === "Yes") seats.push("PwBD");
    return [
      (item) => seats.includes(item.Category),
      (item) => query.gender === "Female" || !item["Women Only"],
      (item) =>
        !query.university ||
        query.university === "All" ||
        query.university === "Both" || // links shared before Allahabad
        item.University === query.university,
      (item) =>
        query.view === "full" ||
        (item["Your Score"] !== null &&
          item["Your Score"] >= item["Cutoff Score"]),
    ];
  },
  // open seats and your category's seats are two cutoffs for one course:
  // keep the one you clear more easily, so each course is listed once
  finalize: (rows) => {
    const best = new Map();
    for (const item of rows) {
      const key = [item.Institute, item["Academic Program Name"], item.Seat];
      const k = key.join("|");
      const seen = best.get(k);
      if (!seen || item["Cutoff Score"] < seen["Cutoff Score"]) {
        best.set(k, item);
      }
    }
    return [...best.values()];
  },
  // the seats you only just clear first: the most ambitious reachable ones
  getSort: () => [["Margin", "ASC"]],
};

export const examConfigs = {
  // Order = the predictor's exam dropdown: national routes first, then the
  // JEE Main counsellings (Delhi, Chandigarh, U.P., M.P., North-East), then
  // state CETs A-Z.
  "JoSAA": josaaConfig,
  "JEE Main-JOSAA": jeeMainJosaaConfig, // not in the dropdown
  "JEE Advanced": jeeAdvancedConfig, // not in the dropdown
  "NEETUG": neetUGConfig,
  // "NEET MCC": neetConfig,
  "CLAT": clatConfig,
  "CUET": cuetConfig,
  "BITSAT": bitsatConfig,
  "ICAR-UG": icarUgConfig,
  "AIIMS Nursing": aiimsNursingConfig,
  "IAT": iatConfig,
  "ACPMEC Nursing": acpmecNursingConfig,
  "ACPMEC AYUSH": acpmecAyushConfig,
  "JEE Main-JAC": jacExamConfig,
  "JAC Chandigarh": jacChandigarhConfig,
  "UPTAC": uptacConfig,
  "HBTU": hbtuConfig,
  "GGSIPU": ggsipuConfig,
  "MP DTE": mpDteConfig,
  "Bihar UGEAC": biharUgeacConfig,
  "CSAB-NEUT": csabNeutConfig,
  "AP EAPCET": apEapcetConfig,
  "GUJCET": gujcetConfig,
  "KCET": kcetConfig,
  "KEAM": keamConfig,
  "MHT CET": mhtCetConfig,
  "OJEE": ojeeConfig,
  "TGEAPCET": tseApertConfig,
  "TNEA": tneaConfig,
  "WBJEE": wbjeeConfig,
  "WBJEE JEE Main": wbjeeJeeMainConfig,
  // after a B.Tech, on the GATE score: last
  CCMT: ccmtConfig,
};

export default examConfigs;
