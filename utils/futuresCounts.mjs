// The numbers at the top of /changelog: how much is on Futures, split into
// engineering / medical & health / other, and how much that grew month by
// month. One definition, used twice:
//   - pages/api/changelog.js counts the live site from public/data;
//   - scripts/build_changelog_stats.mjs counts each past month's last commit
//     into content/changelog_stats.json.
// Both must count the same way, or a month's growth is a definition change.

export const GROUPS = [
  { key: "eng", label: "Engineering" },
  { key: "med", label: "Medical & health" },
  { key: "other", label: "Other" },
];

// label: the table row; short: a month's growth line ("+232 college pages")
export const COUNTS = [
  { key: "colleges", label: "College pages", short: "college pages" },
  {
    key: "collegesWithRanks",
    label: "with closing ranks",
    short: "with closing ranks",
  },
  { key: "ugCourses", label: "UG courses", short: "UG courses" },
  { key: "pgCourses", label: "PG courses", short: "PG courses" },
  { key: "exams", label: "Exams", short: "exams" },
  { key: "careers", label: "Careers", short: "careers" },
  {
    key: "predictors",
    label: "Predictor counsellings",
    short: "predictor counsellings",
  },
];

// careers.json `domain`
const DOMAIN_GROUP = { Engineering: "eng", "Medicine & Health": "med" };
// a course with no career: its degree's name
const ENG_DEGREE = /tech|\bB\.?\s?E\b\.?|engineering/i;
const MED_DEGREE =
  /pharm|mbbs|bds|mds|nurs|bams|bhms|bums|bsms|bnys|bpt|physio|paramedic|medical/i;
// postgraduate: entered after a degree (MDS, MBA, M.Sc., PG Diploma), not
// the five-year integrated and dual degrees a Class 12 student joins
const PG_DEGREE =
  /^(MDS|MD|MS|M\.?\s?Sc|PG|M\.?\s?Tech|M\.?\s?E\.|LL\.?M|M\.?\s?Pharm|M\.?\s?A\.|M\.?\s?Com|Master)\b/i;
const UG_ANYWAY = /integrated|dual|bachelor/i;
// exams.json `streams`
const MED_STREAMS = new Set([
  "Medical",
  "Medical Allied",
  "Nursing",
  "Paramedical",
  "Pharma",
]);
// a predictor counselling with no `streams` (Sept 2026, before
// utils/predictorRoutes.js): the ones that are not engineering
const MED_COUNSELLINGS = new Set([
  "NEETUG",
  "AIIMS Nursing",
  "ACPMEC Nursing",
  "ACPMEC AYUSH",
]);
const OTHER_COUNSELLINGS = new Set(["CLAT", "CUET", "ICAR-UG", "IAT"]);

const empty = () => ({ eng: 0, med: 0, other: 0, total: 0 });
const add = (row, group) => {
  row[group] += 1;
  row.total += 1;
};

const hasRank = (p) =>
  (p.indicative_closing_rank ?? null) !== null ||
  (p.state_closing_rank ?? null) !== null;

function courseGroup(p, domains) {
  const byCareer = DOMAIN_GROUP[domains.get(p.career_id)];
  if (byCareer) return byCareer;
  if (p.career_id && domains.has(p.career_id)) return "other";
  const d = String(p.degree || "");
  if (ENG_DEGREE.test(d)) return "eng";
  if (MED_DEGREE.test(d)) return "med";
  return "other";
}

const isPg = (p) =>
  p.postgrad === true ||
  (PG_DEGREE.test(String(p.degree || "")) &&
    !UG_ANYWAY.test(String(p.degree || "")));

const MED_DISCIPLINES = new Set([
  "Medicine",
  "Dental",
  "Nursing",
  "Pharmacy",
  "AYUSH",
  "Paramedical",
]);
// a college goes where most of its courses are; with none, its disciplines
function collegeGroup(c, groups) {
  if (groups.length) {
    const n = { eng: 0, med: 0, other: 0 };
    for (const g of groups) n[g] += 1;
    return ["eng", "med", "other"].reduce((a, b) => (n[b] > n[a] ? b : a));
  }
  const ds = c.disciplines || [];
  if (ds.includes("Engineering")) return "eng";
  if (ds.some((d) => MED_DISCIPLINES.has(d))) return "med";
  if (/medical|dental/i.test(String(c.kind || ""))) return "med";
  return "other";
}

function examGroup(e) {
  const s = e.streams || [];
  if (s.includes("Engineering")) return "eng";
  if (s.some((x) => MED_STREAMS.has(x))) return "med";
  return "other";
}

function counsellingGroup(c) {
  if (c.streams) {
    if (c.streams.includes("Engineering")) return "eng";
    if (c.streams.some((x) => MED_STREAMS.has(x))) return "med";
    return "other";
  }
  if (MED_COUNSELLINGS.has(c.key)) return "med";
  if (OTHER_COUNSELLINGS.has(c.key)) return "other";
  return "eng";
}

// colleges: public/data/colleges/colleges.json; exams, careers: their JSON;
// predictorExams: utils/predictorRoutes.js PREDICTOR_EXAMS
export function allCounts({ colleges, exams, careers, predictorExams }) {
  const out = Object.fromEntries(COUNTS.map((c) => [c.key, empty()]));
  const domains = new Map(careers.map((c) => [c.career_id, c.domain]));

  for (const c of colleges) {
    const list = (c.programs && c.programs.list) || [];
    const groups = list.map((p) => courseGroup(p, domains));
    list.forEach((p, i) =>
      add(out[isPg(p) ? "pgCourses" : "ugCourses"], groups[i])
    );
    const g = collegeGroup(c, groups);
    add(out.colleges, g);
    if (list.some(hasRank)) add(out.collegesWithRanks, g);
  }
  for (const e of exams) add(out.exams, examGroup(e));
  for (const c of careers) add(out.careers, DOMAIN_GROUP[c.domain] || "other");

  // a counselling listed under two exams counts once
  const seen = new Map();
  for (const e of predictorExams)
    for (const c of e.counsellings || [])
      if (c.key && !seen.has(c.key)) seen.set(c.key, counsellingGroup(c));
  for (const g of seen.values()) add(out.predictors, g);
  return out;
}
