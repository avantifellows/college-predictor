// Announcements: exam dates, deadlines and new courses from the team's
// "Futures Announcements" sheet (pages/api/announcements.js reads it).
// Columns: Feature (Exam / College / Career), Topic, Body (what happened:
// "Application deadline"), Text, Source Link, Urgency (High / Medium / Low),
// Approved (only "Yes" rows show). Optional: Exam (an Exams-tab name or id;
// without it the exam is read from Topic), Date posted (date + NEW badge),
// Show until (the row disappears after that day).
//
// Pure helpers, shared by the API route (parse + normalise) and the pages
// (which announcements a student sees).

/** RFC 4180 CSV: quoted fields may hold commas, quotes ("") and newlines. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const s = String(text || "").replace(/^﻿/, "");
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const norm = (x) =>
  String(x || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// what the sheet calls an exam that its Exams-tab card names differently
const SHEET_NAMES = {
  nift: "gat",
  "nift entrance": "gat",
  aiims: "aiims-ee",
  "aiims nursing": "aiims-ee",
  ncst: null,
};

/**
 * The Exams-tab card an announcement is about, from its Exam column or,
 * without one, its Topic ("NDA 1 2027", "MHT CET 2027 – PCM & PCB ...").
 * Whole words only, longest name first, years dropped; null when unsure.
 */
export function resolveExam(text, cards) {
  const t = norm(text)
    .replace(/\b20\d\d\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return null;
  const byId = new Map(cards.map((c) => [c.exam_id, c]));
  if (byId.has(String(text).trim())) return String(text).trim();
  for (const [name, id] of Object.entries(SHEET_NAMES)) {
    if (` ${t} `.includes(` ${name} `)) return id && byId.has(id) ? id : null;
  }
  const names = [];
  for (const c of cards) {
    const own = [c.acronym, String(c.name).split("(")[0], ...(c.aliases || [])];
    for (const n of own) {
      const k = norm(n);
      if (k.length >= 3) names.push([k, c]);
    }
  }
  // the topic names the card ("MHT CET 2027 ..." holds "mht cet"), or the
  // topic is the start of the card's name ("JEE Main" -> "JEE Main- Paper 1")
  // the topic names a card: the most specific (longest) name wins
  const named = names.filter(([k]) => ` ${t} `.includes(` ${k} `));
  if (named.length) {
    const longest = Math.max(...named.map(([k]) => k.length));
    const best = named.filter(([k]) => k.length === longest).map(([, c]) => c);
    return (best.find((c) => c.predictor_exam) || best[0]).exam_id;
  }
  // the topic starts a card's name ("JEE Main" -> "JEE Main- Paper 1" and
  // "- Paper 2A"): the paper the predictor uses, else the shortest name
  const starts = names
    .filter(([k]) => k.startsWith(`${t} `))
    .sort(
      ([ka, a], [kb, b]) =>
        !!b.predictor_exam - !!a.predictor_exam || ka.length - kb.length
    );
  return starts.length ? starts[0][1].exam_id : null;
}

// short forms the sheet writes for a college ("IIM Sambalpur"), as the
// Colleges tab's cards spell them out
const COLLEGE_SHORT = {
  iim: "indian institute of management",
  iit: "indian institute of technology",
  nit: "national institute of technology",
  iiit: "indian institute of information technology",
  iiser: "indian institute of science education and research",
  aiims: "all india institute of medical sciences",
};
const expandShort = (t) =>
  t
    .split(" ")
    .map((w) => COLLEGE_SHORT[w] || w)
    .join(" ");

/**
 * The Colleges-tab card a College announcement is about, from its Topic
 * ("IIM Sambalpur", "IIM Kozhikode – BMS"). `colleges`: [{ name, aka,
 * href }]. The topic must name a card's whole name, as whole words; the
 * longest name wins; two cards sharing that name is unsure, so null.
 */
export function resolveCollege(text, colleges) {
  const t = ` ${expandShort(norm(text).replace(/\b20\d\d\b/g, " "))
    .replace(/\s+/g, " ")
    .trim()} `;
  if (!t.trim()) return null;
  let best = [];
  let bestLen = 0;
  for (const c of colleges || []) {
    for (const n of [c.name, ...(c.aka || [])]) {
      const k = expandShort(norm(n));
      // a name of one or two short words ("IIT") says too little
      if (k.length < 8 || !t.includes(` ${k} `)) continue;
      if (k.length > bestLen) {
        best = [c];
        bestLen = k.length;
      } else if (k.length === bestLen && !best.includes(c)) best.push(c);
    }
  }
  return best.length === 1 ? best[0] : null;
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

/** A sheet date ("12/10/2026", "10 Dec 2026", "2026-12-10") as YYYY-MM-DD. */
export function parseDate(text) {
  const s = String(text || "").trim();
  if (!s) return null;
  let y;
  let m;
  let d;
  let r = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (r) [, y, m, d] = r.map(Number);
  else if ((r = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) {
    // the sheet is in US format (month first) unless that can't be
    const [a, b] = [Number(r[1]), Number(r[2])];
    y = Number(r[3]);
    [m, d] = a > 12 ? [b, a] : [a, b];
  } else if ((r = s.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*,?\s+(\d{4})$/))) {
    d = Number(r[1]);
    m = MONTHS.indexOf(r[2].toLowerCase()) + 1;
    y = Number(r[3]);
  } else if ((r = s.match(/^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})$/))) {
    m = MONTHS.indexOf(r[1].toLowerCase()) + 1;
    d = Number(r[2]);
    y = Number(r[3]);
  } else return null;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const URGENCY = { high: 0, medium: 1, low: 2 };

/**
 * The sheet's rows -> the announcements to show today: approved, not past
 * their Show until, each with its exam card (id, scope, streams) when it
 * names one, and a College row with its college card ({ name, href }) when
 * its Topic names one. `today` is YYYY-MM-DD (India).
 */
export function normaliseRows(rows, cards, today, colleges = []) {
  if (!rows.length) return [];
  const head = rows[0].map(norm);
  const col = (...names) => head.findIndex((h) => names.includes(h));
  const at = {
    feature: col("feature"),
    topic: col("topic"),
    body: col("body"),
    text: col("text"),
    link: col("source link", "link"),
    urgency: col("urgency"),
    approved: col("approved"),
    exam: col("exam", "exam id"),
    posted: col("date posted", "date", "posted"),
    until: col("show until", "until", "expires"),
  };
  const get = (r, k) => (at[k] >= 0 ? String(r[at[k]] ?? "").trim() : "");
  const byId = new Map(cards.map((c) => [c.exam_id, c]));
  const out = [];
  rows.slice(1).forEach((r, i) => {
    if (norm(get(r, "approved")) !== "yes") return;
    const until = parseDate(get(r, "until"));
    if (until && today && until < today) return;
    const feature = get(r, "feature") || "Exam";
    const topic = get(r, "topic");
    const text = get(r, "text");
    if (!topic && !text) return;
    const examId =
      resolveExam(get(r, "exam"), cards) ||
      (norm(feature) === "exam" ? resolveExam(topic, cards) : null);
    const card = examId ? byId.get(examId) : null;
    const college =
      norm(feature) === "college" ? resolveCollege(topic, colleges) : null;
    const link = get(r, "link");
    out.push({
      id: `${i + 2}`, // the sheet row
      feature,
      topic,
      body: get(r, "body") || null,
      text: text || null,
      link: /^https?:\/\//i.test(link) ? link : null,
      urgency: URGENCY[norm(get(r, "urgency"))] ?? 1,
      posted: parseDate(get(r, "posted")),
      until,
      exam: card
        ? {
            id: card.exam_id,
            acronym: card.acronym,
            // open to students from every state (NIFT, NDA), or one state's
            open: card.eligible_in === "All India",
            state: card.scope_state || null,
            streams: card.streams || [],
            // its predictor key (JoSAA, NEETUG, MHT CET...): what Get
            // started's exam answer holds
            predictor: card.predictor_exam || null,
          }
        : null,
      college: college ? { name: college.name, href: college.href } : null,
    });
  });
  return out;
}

// the Exams-tab streams that suit each class-11/12 stream (Get started)
const STREAM_FIELDS = {
  pcm: ["Engineering", "Architecture", "Planning", "Science", "Defence"],
  pcb: [
    "Medical",
    "Medical Allied",
    "Nursing",
    "Pharma",
    "Paramedical",
    "Health Science",
    "Agriculture",
    "Veterinary Science",
    "Science",
  ],
  commerce: ["Commerce", "Business", "Economics", "Law", "Hotel Management"],
  arts: [
    "Arts",
    "Law",
    "Design",
    "Fashion",
    "Journalism & Media",
    "Performing Arts",
    "Fine Arts",
    "Psychology",
    "Social Work",
    "Hotel Management",
  ],
};
STREAM_FIELDS.pcmb = [...new Set([...STREAM_FIELDS.pcm, ...STREAM_FIELDS.pcb])];

/**
 * Which announcements a student sees, best first, each with `why`:
 * "exam" (an exam in their plan), "stream" (another exam for their stream,
 * open to their state), "all" (colleges, careers: everyone). Left out: an
 * exam that fits neither (another state's CET, NEET for a PCM student), and
 * a Get started exam they didn't pick (they were asked about JEE and said
 * no). `exams`: their Get started answer (predictor keys); `asked`: every
 exam Get started offers (utils/onboarding EXAM_KEYS).
 */
export function forStudent(
  list,
  { stream, state, exams = [], asked = [] } = {}
) {
  const fields = STREAM_FIELDS[stream] || [];
  const mine = new Set(exams);
  const offered = new Set(asked);
  const out = [];
  for (const n of list) {
    let why;
    if (n.exam) {
      if (mine.has(n.exam.predictor)) why = "exam";
      else if (
        !offered.has(n.exam.predictor) &&
        (n.exam.open || (state && n.exam.state === state)) &&
        n.exam.streams.some((s) => fields.includes(s))
      )
        why = "stream";
      else continue;
    } else if (norm(n.feature) !== "exam") why = "all";
    // an exam the Exams tab doesn't know: we can't tell whose it is, so
    // only a student who hasn't picked a stream gets it (the full list on
    // /announcements has it for everyone)
    else if (!fields.length) why = "all";
    else continue;
    out.push({ ...n, why });
  }
  const rank = { exam: 0, stream: 1, all: 2 };
  return out.sort(byOrder((n) => rank[n.why]));
}

/** Urgent first, then newest, then sheet order; `first` breaks ties ahead. */
export const byOrder =
  (first = () => 0) =>
  (a, b) =>
    first(a) - first(b) ||
    a.urgency - b.urgency ||
    String(b.posted || "").localeCompare(String(a.posted || "")) ||
    Number(a.id) - Number(b.id);

/** Posted in the last week (today: YYYY-MM-DD). */
export function isNew(n, today) {
  if (!n.posted || !today) return false;
  const days = (Date.parse(today) - Date.parse(n.posted)) / 86400000;
  return days >= 0 && days <= 7;
}

/** "10 Dec" for a YYYY-MM-DD. */
export function shortDate(iso) {
  if (!iso) return "";
  const [, m, d] = iso.split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${
    MONTHS[m - 1][0].toUpperCase() + MONTHS[m - 1].slice(1)
  }`;
}

/** Today in India as YYYY-MM-DD. */
export const todayIST = (now = Date.now()) =>
  new Date(now + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
