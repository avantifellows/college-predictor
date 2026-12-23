import { SignJWT, importPKCS8 } from "jose";
import { pool } from "./db";
import { setting, staffMember } from "./staff";
import { siteUsage } from "./siteUsage";
import * as ob from "../onboarding";
import careersData from "../../public/data/careers/careers.json";
import examsData from "../../public/data/exams/exams.json";

// The staff dashboard's numbers (futures.avantifellows.org/dashboard).
//
// One build reads, in one go:
//   * BigQuery: every Futures sign-in (auth_logs.attendance-logs, platform
//     "futures") and the students' school, class and name (dim_student);
//   * af-db: what each student did on Futures (the futures_student_* tables,
//     through the site's own futures_app login);
// and works out each student's homepage plan steps with the same code the
// homepage uses (utils/onboarding.js): counts per school and class, sign-ins
// per day, and short named lists (students worth a call; the SAP schools'
// students).
//
// A build takes a few seconds, so the server keeps it for an hour and serves
// every request from it (as af_lms does): BigQuery runs about once an hour per
// server instance, not once per visitor.
//
// Settings (environment; Amplify writes them to .env.production):
//   DASHBOARD_BQ_KEY   service account key JSON (futures-dashboard@, read-only
//                      BigQuery), base64, gzipped or not
//   DASHBOARD_CONFIG   who may see what, and the schools' groups (JSON, see
//                      docs/STAFF_DASHBOARD.md), base64, gzipped or not
// In development, DASHBOARD_BQ_KEY_FILE / DASHBOARD_CONFIG_FILE may name a
// plain JSON file instead.
//
// Nothing about a student is logged.

const PROJECT = "avantifellows";
const LOGINS = "`avantifellows.auth_logs.attendance-logs`";
const STUDENTS = "`avantifellows.production_dbt_final.dim_student`";
const ALL_INDIA = "AllIndiaStudents"; // left out, see buildSnapshot
const DAYS = 60; // sign-ins per day, for the chart
const KEEP_MS = 60 * 60 * 1000; // a build is served for an hour
const RETRY_MS = 5 * 60 * 1000; // after a failed rebuild, the old one for 5 more minutes

// ---------------------------------------------------------------- BigQuery
// The REST API with a service account token (jose is already a dependency),
// instead of adding the Google client library to the app.

// one token for BigQuery and Google Analytics, both read-only
async function googleToken(key) {
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({
    scope: [
      "https://www.googleapis.com/auth/bigquery.readonly",
      "https://www.googleapis.com/auth/analytics.readonly",
    ].join(" "),
  })
    .setProtectedHeader({ alg: "RS256", kid: key.private_key_id, typ: "JWT" })
    .setIssuer(key.client_email)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(await importPKCS8(key.private_key, "RS256"));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error(`Google sign-in failed: ${r.status}`);
  return j.access_token;
}

function bqParams(params) {
  return Object.entries(params).map(([name, v]) =>
    Array.isArray(v)
      ? {
          name,
          parameterType: { type: "ARRAY", arrayType: { type: "STRING" } },
          parameterValue: { arrayValues: v.map((x) => ({ value: String(x) })) },
        }
      : {
          name,
          parameterType: { type: "STRING" },
          parameterValue: { value: String(v) },
        }
  );
}

function bqClient(token) {
  const base = `https://bigquery.googleapis.com/bigquery/v2/projects/${PROJECT}`;
  const call = async (url, body) => {
    const r = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: body && JSON.stringify(body),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`BigQuery ${r.status}: ${j.error?.message}`);
    return j;
  };
  // rows as objects keyed by column name; values stay strings (or null)
  return async function query(sql, params = {}) {
    let res = await call(`${base}/queries`, {
      query: sql,
      useLegacySql: false,
      parameterMode: "NAMED",
      queryParameters: bqParams(params),
      timeoutMs: 120000,
      maxResults: 20000,
    });
    const { jobId, location } = res.jobReference;
    const more = (pageToken) =>
      call(
        `${base}/queries/${jobId}?location=${location}&timeoutMs=120000&maxResults=20000` +
          (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "")
      );
    while (!res.jobComplete) res = await more();
    const names = res.schema.fields.map((f) => f.name);
    const rows = [];
    for (;;) {
      for (const r of res.rows || [])
        rows.push(Object.fromEntries(r.f.map((c, i) => [names[i], c.v])));
      if (!res.pageToken) break;
      res = await more(res.pageToken);
    }
    return rows;
  };
}

// ---------------------------------------------------------------- dates

const istDate = (d = new Date()) =>
  new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

// Avanti's academic year starts in April
function academicYear(today) {
  const [y, m] = today.split("-").map(Number);
  return m >= 4 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

// ---------------------------------------------------------------- af-db
// The same rows Futures itself reads for one student (utils/server/saves.js
// loadAll), for every student at once.

// af-db keeps UTC times without a zone; the IST day of one, as "YYYY-MM-DD"
const IST_DAY = (col) =>
  `to_char((${col} AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`;

async function loadSaves(db) {
  const by = new Map();
  const get = (id) => {
    const k = String(id);
    if (!by.has(k))
      by.set(k, {
        used: [],
        stars: {},
        plans: 0,
        quiz: false,
        answers: null,
        // IST day each use was first recorded: action -> day, and the first
        // starred thing of each kind, pathway and quiz result
        at: { used: {}, stars: {}, plans: null, quiz: null },
      });
    return by.get(k);
  };
  const q = (sql) => db.query(sql).then((r) => r.rows);
  for (const r of await q(
    `SELECT user_id, student_class, stream, state, target_exams, skipped
       FROM futures_student_profiles`
  ))
    get(r.user_id).answers = {
      cls: r.student_class || undefined,
      stream: r.stream || undefined,
      state: r.state || undefined,
      exams: r.target_exams?.length ? r.target_exams : undefined,
      skipped: r.skipped || undefined,
    };
  for (const r of await q(
    `SELECT user_id, action, ${IST_DAY(
      "coalesce(first_done_at, inserted_at)"
    )} AS day
       FROM futures_student_activity
      ORDER BY user_id, coalesce(first_done_at, inserted_at), id`
  )) {
    const s = get(r.user_id);
    s.used.push(r.action);
    s.at.used[r.action] = r.day;
  }
  for (const r of await q(
    `SELECT user_id, item_type, count(*)::int AS n,
            ${IST_DAY("min(inserted_at)")} AS day
       FROM futures_student_bookmarks GROUP BY 1, 2`
  )) {
    const s = get(r.user_id);
    s.stars[r.item_type] = new Array(r.n).fill(1);
    s.at.stars[r.item_type] = r.day;
  }
  // a plan with at least a career, an exam or a college (saves.js cleanPlans)
  for (const r of await q(
    `SELECT user_id, count(*)::int AS n, ${IST_DAY("min(inserted_at)")} AS day
       FROM futures_student_plans
      WHERE career_is_any OR career_id IS NOT NULL OR exam_id IS NOT NULL
         OR college_id IS NOT NULL
      GROUP BY 1`
  )) {
    const s = get(r.user_id);
    s.plans = r.n;
    s.at.plans = r.day;
  }
  // and each of those pathways, the student's first choice first
  for (const r of await q(
    `SELECT user_id, career_id, career_label, career_is_any, exam_id,
            exam_label, college_id, college_label, branch
       FROM futures_student_plans
      WHERE career_is_any OR career_id IS NOT NULL OR exam_id IS NOT NULL
         OR college_id IS NOT NULL
      ORDER BY user_id, position`
  )) {
    const s = get(r.user_id);
    (s.chains = s.chains || []).push(r);
  }
  for (const r of await q(
    `SELECT user_id, ${IST_DAY("min(inserted_at)")} AS day
       FROM futures_student_career_quiz_results GROUP BY 1`
  )) {
    const s = get(r.user_id);
    s.quiz = true;
    s.at.quiz = r.day;
  }
  return by;
}

// ---------------------------------------------------------------- one student
// What the homepage shows this student: their Get started answers if they
// gave them, else a plan from their Avanti record (useGetStarted).

const G2C = { 1: 9, 2: 10, 3: 11, 4: 12, 5: 13, 6: 6, 7: 7, 8: 8 };
const BACKUP_STEPS = ["backup-finder", "backup-exams", "backup-cutoffs"];

function student(saves, rec) {
  const s = saves || { used: [], stars: {}, plans: 0, quiz: false };
  const used = s.used;
  const a = s.answers ? ob.cleanAnswers({ ...s.answers, used }) : null;
  const answered = !!(a && (a.cls || a.skipped));
  const out = {
    confirmed: answered && !a.skipped,
    steps: [],
    predictor: used.some((u) => u.startsWith("predictor:")),
    josaa: used.includes("mock:josaa"),
    quiz: used.includes("career-quiz") || s.quiz,
    pathway: s.plans > 0,
    starred: Object.values(s.stars).some((l) => l.length > 0),
  };
  if (answered && a.skipped) return out;
  const answers = answered
    ? a
    : {
        ...ob.answersFromProfile(
          rec && {
            class: G2C[rec.grade_id] ?? null,
            stream: rec.stream,
            state: rec.state,
          }
        ),
        used,
      };
  const plan = ob.planFor(answers);
  if (plan.steps && plan.kind !== "explore")
    out.steps = plan.steps.map((st) => ({
      id: st.id,
      title: st.title,
      done: ob.stepDone(st, used, s.stars),
    }));
  return out;
}

// The reason for a counsellor to meet this student on a school visit, or 0.
// Kept to two strong reasons so the list stays short.
function followUp(st, grade, visits) {
  const done = st.steps.filter((x) => x.done).length;
  if (
    grade === "12" &&
    st.predictor &&
    st.steps.some((x) => BACKUP_STEPS.includes(x.id) && !x.done)
  )
    return 1; // saw their predictor results, no backup exams yet
  if (visits >= 3 && st.steps.length && done === 0) return 2; // keeps coming, stuck
  return 0;
}

// The tools a student has used (utils/onboarding.js lists what each recorded
// use means), and within some of them what: "p:<predictor exam>",
// "e:<exam page>", "c:<career page>", "s:<kind of thing starred>"; each with
// the IST day it was first used ("" if not known).
function toolDays(s) {
  const t = new Map();
  if (!s) return t;
  const add = (k, day) => {
    const d = day || "";
    if (!t.has(k) || (d && (!t.get(k) || d < t.get(k)))) t.set(k, d);
  };
  for (const u of s.used) {
    const day = s.at?.used[u];
    if (u.startsWith("predictor:")) {
      add("predictor", day);
      add(`p:${u.slice("predictor:".length)}`, day);
    } else if (u.startsWith("exam:")) {
      add("exams", day);
      add(`e:${u.slice("exam:".length)}`, day);
    } else if (u.startsWith("career:")) {
      add("careers", day);
      add(`c:${u.slice("career:".length)}`, day);
    } else if (TOOL_USES[u]) add(TOOL_USES[u], day);
  }
  // the quiz counts if either its result or its use was recorded
  if (s.quiz) add("quiz", s.at?.quiz);
  if (s.plans > 0) add("pathway", s.at?.plans);
  for (const [kind, list] of Object.entries(s.stars))
    if (list.length > 0) {
      add("starred", s.at?.stars[kind]);
      add(`s:${kind}`, s.at?.stars[kind]);
    }
  return t;
}

// names for the "e:" and "c:" keys, from the site's own data
const NAMES = Object.fromEntries([
  ...examsData.map((x) => [`e:${x.exam_id}`, x.acronym || x.name]),
  ...careersData.map((x) => [`c:${x.career_id}`, x.name]),
]);
const TOOL_USES = {
  "career-quiz": "quiz",
  scholarship: "scholarships",
  "backup-finder": "backups",
  "mock:josaa": "josaaMock",
  "mock:mhtcet": "mhtcetMock",
  cv: "cv",
};

// ---------------------------------------------------------------- build

async function buildSnapshot(key, config) {
  const today = istDate();
  const ay = academicYear(today);
  const token = await googleToken(key);
  const query = bqClient(token);
  // the whole site from Google Analytics; the rest stands without it
  const site = siteUsage(token).catch((e) => {
    console.error(`dashboard: site usage failed: ${e.message}`);
    return null;
  });
  const sapUdise = (config.groups || []).flatMap((g) => g.udise || []);
  // schools whose students are all named (to their counsellor or SAP owner):
  // the SAP schools and every school with a counsellor
  const listed = [
    ...new Set([
      ...sapUdise,
      ...(config.groups || []).flatMap((g) => Object.keys(g.counsellors || {})),
    ]),
  ];
  const exclude = new Set(config.exclude_users || []);

  // all of BigQuery in parallel, then af-db
  const [logins, daily, people, roster, listedRoster] = await Promise.all([
    query(`SELECT user_id, COUNT(*) AS visits,
                  COUNT(DISTINCT DATE(attendance_timestamp, 'Asia/Kolkata')) AS days,
                  CAST(MIN(DATE(attendance_timestamp, 'Asia/Kolkata')) AS STRING) AS first_day,
                  CAST(MAX(DATE(attendance_timestamp, 'Asia/Kolkata')) AS STRING) AS last_day
             FROM ${LOGINS}
            WHERE platform = 'futures' AND user_id IS NOT NULL
            GROUP BY user_id`),
    query(
      `SELECT user_id, CAST(DATE(attendance_timestamp, 'Asia/Kolkata') AS STRING) AS day
         FROM ${LOGINS}
        WHERE platform = 'futures' AND user_id IS NOT NULL
          AND DATE(attendance_timestamp, 'Asia/Kolkata') >=
              DATE_SUB(CURRENT_DATE('Asia/Kolkata'), INTERVAL ${DAYS - 1} DAY)
        GROUP BY 1, 2`
    ),
    // each signed-in student's latest record
    query(`SELECT CAST(enrollment_user_id AS STRING) AS uid,
                  student_full_name AS name, CAST(student_grade AS STRING) AS grade,
                  CAST(grade_id AS STRING) AS grade_id, student_school AS school,
                  student_school_udise_code AS udise,
                  student_school_district AS district,
                  student_school_region AS region,
                  student_school_state AS school_state, state,
                  student_stream AS stream, academic_year AS ay,
                  student_auth_group AS auth_group
             FROM ${STUDENTS}
            WHERE CAST(enrollment_user_id AS STRING) IN (
                    SELECT DISTINCT user_id FROM ${LOGINS} WHERE platform = 'futures')
          QUALIFY ROW_NUMBER() OVER (PARTITION BY enrollment_user_id
                                     ORDER BY academic_year DESC, updated_at DESC) = 1`),
    // how many are enrolled in each school and class this year
    query(
      `SELECT student_school_udise_code AS udise, ANY_VALUE(student_school) AS school,
              ANY_VALUE(student_school_district) AS district,
              ANY_VALUE(student_school_region) AS region,
              ANY_VALUE(student_school_state) AS school_state,
              CAST(student_grade AS STRING) AS grade, COUNT(*) AS enrolled
         FROM ${STUDENTS}
        WHERE academic_year = @ay AND student_status = 'Enrolled'
          AND student_grade IN (11, 12) AND student_school_udise_code IS NOT NULL
        GROUP BY udise, grade`,
      { ay }
    ),
    // every student of the listed schools, signed in or not
    query(
      `SELECT CAST(enrollment_user_id AS STRING) AS uid,
              student_full_name AS name, CAST(student_grade AS STRING) AS grade,
              student_school_udise_code AS udise
         FROM ${STUDENTS}
        WHERE academic_year = @ay AND student_status = 'Enrolled'
          AND student_grade IN (11, 12)
          AND student_school_udise_code IN UNNEST(@udise)`,
      { ay, udise: listed.length ? listed : ["-"] }
    ),
  ]);
  const saves = await loadSaves(pool());

  // schools: keyed by UDISE code
  const schools = {};
  // (a student with no school on record is kept under their region, if known)
  const school = (r) => {
    const k = r.udise || `none:${r.region || ""}`;
    if (!schools[k])
      schools[k] = {
        name: r.udise ? r.school || "Unknown school" : "School not known",
        district: r.udise ? r.district || "" : "",
        region: r.region || "No region",
        state: r.udise ? r.school_state || "" : "",
      };
    return k;
  };
  const gradeOf = (rec) =>
    rec && rec.ay === ay && ["11", "12"].includes(rec.grade)
      ? rec.grade
      : "other";

  const M = [
    "enrolled",
    "signedIn",
    "visits",
    "s1",
    "s2",
    "s3",
    "all",
    "allButScholarships",
    "predictor",
    "josaa",
    "quiz",
    "pathway",
    "confirmed",
    "starred",
    "returned", // came on 2 or more different days
    "regular", // came on 3 or more different days
  ];
  const agg = new Map();
  const cell = (k, g) => {
    const id = `${k}|${g}`;
    if (!agg.has(id)) agg.set(id, [k, g, ...M.map(() => 0)]);
    return agg.get(id);
  };
  const add = (row, name, n = 1) => (row[2 + M.indexOf(name)] += n);

  for (const r of roster)
    add(cell(school(r), r.grade), "enrolled", Number(r.enrolled));

  const recs = new Map(people.map((p) => [p.uid, p]));
  const where = new Map(); // uid -> [school key, grade]
  const named = new Map(); // uid -> person row for the named lists
  const listedSet = new Set(listed);
  let excluded = 0;
  // "school|class" -> { tool's index in toolKeys: students who used it }
  const tools = {};
  const toolIx = new Map();
  const ixOf = (t) => {
    if (!toolIx.has(t)) toolIx.set(t, toolIx.size);
    return toolIx.get(t);
  };

  // the recent periods (IST days, both ends included), each against the one
  // before it: today / yesterday, the last 7 days / the 7 before those
  const ago = (n) => istDate(new Date(Date.now() - n * 86400e3));
  const PERIODS = [
    { id: "today", from: today, to: today },
    { id: "yesterday", from: ago(1), to: ago(1) },
    { id: "week", from: ago(6), to: today },
    { id: "prevWeek", from: ago(13), to: ago(7) },
  ];
  const within = (d) =>
    PERIODS.map((P, i) => (d && d >= P.from && d <= P.to ? i : -1)).filter(
      (i) => i >= 0
    );
  const loginDays = new Map(); // uid -> days signed in, last 60
  for (const r of daily) {
    if (!loginDays.has(r.user_id)) loginDays.set(r.user_id, []);
    loginDays.get(r.user_id).push(r.day);
  }
  // "school|class" -> per period: [signed in, new to Futures, came back],
  // and { tool's index: students who first used it then }
  const recent = {};
  const recentAt = (id) =>
    (recent[id] =
      recent[id] || PERIODS.map(() => ({ n: [0, 0, 0], tools: {} })));

  // every saved pathway, for the pathway explorer: rows of [school|class,
  // student (a number for this build only), first choice 1/0, career, exam,
  // college, branch], each an index into its list (-1 none, -2 "any")
  const plans = {
    cells: [],
    careers: [],
    exams: [],
    colleges: [],
    branches: [],
    rows: [],
  };
  const indexer = (list) => {
    const m = new Map();
    return (id, label) => {
      if (!m.has(id)) {
        m.set(id, list.length);
        list.push(label || String(id));
      }
      return m.get(id);
    };
  };
  const ixCell = indexer(plans.cells);
  const ixCareer = indexer(plans.careers);
  const ixExam = indexer(plans.exams);
  const ixCollege = indexer(plans.colleges);
  const ixBranch = indexer(plans.branches);
  let planners = 0;

  for (const L of logins) {
    if (exclude.has(L.user_id)) {
      excluded++;
      continue;
    }
    const rec = recs.get(L.user_id);
    // the All India programme's students have no school, region or counsellor
    // (they come from Gurukul's Futures link); this dashboard is for schools
    if (rec && rec.auth_group === ALL_INDIA) {
      excluded++;
      continue;
    }
    const k = school(rec || {});
    const g = gradeOf(rec);
    where.set(L.user_id, [k, g]);
    const chains = saves.get(L.user_id)?.chains;
    if (chains) {
      const who = planners++;
      const cellIx = ixCell(`${k}|${g}`);
      chains.forEach((c, i) =>
        plans.rows.push([
          cellIx,
          who,
          i === 0 ? 1 : 0,
          c.career_is_any
            ? -2
            : c.career_id
            ? ixCareer(c.career_id, c.career_label)
            : -1,
          c.exam_id ? ixExam(c.exam_id, c.exam_label) : -1,
          c.college_id ? ixCollege(c.college_id, c.college_label) : -1,
          c.branch === "any"
            ? -2
            : c.branch
            ? ixBranch(c.branch, c.branch)
            : -1,
        ])
      );
    }
    const visits = Number(L.visits);
    const st = student(saves.get(L.user_id), rec);
    const used = (tools[`${k}|${g}`] = tools[`${k}|${g}`] || {});
    const firsts = toolDays(saves.get(L.user_id));
    for (const t of firsts.keys()) {
      const i = ixOf(t);
      used[i] = (used[i] || 0) + 1;
    }

    // what this student did in the recent periods
    const seen = new Set(
      (loginDays.get(L.user_id) || []).flatMap((d) => within(d))
    );
    const firstSeen = new Set(within(L.first_day));
    for (const pi of seen) {
      const n = recentAt(`${k}|${g}`)[pi].n;
      n[0]++;
      if (firstSeen.has(pi)) n[1]++;
      else if (L.first_day < PERIODS[pi].from) n[2]++;
    }
    for (const [t, day] of firsts)
      for (const pi of within(day)) {
        const u = recentAt(`${k}|${g}`)[pi].tools;
        const i = ixOf(t);
        u[i] = (u[i] || 0) + 1;
      }
    const done = st.steps.filter((x) => x.done).length;
    const ns = st.steps.filter((x) => x.id !== "scholarships");
    const row = cell(k, g);
    add(row, "signedIn");
    add(row, "visits", visits);
    const days = Number(L.days);
    if (days >= 2) add(row, "returned");
    if (days >= 3) add(row, "regular");
    if (done >= 1) add(row, "s1");
    if (done >= 2) add(row, "s2");
    if (done >= 3) add(row, "s3");
    if (st.steps.length && done === st.steps.length) add(row, "all");
    if (ns.length && ns.every((x) => x.done)) add(row, "allButScholarships");
    for (const f of [
      "predictor",
      "josaa",
      "quiz",
      "pathway",
      "confirmed",
      "starred",
    ])
      if (st[f]) add(row, f);

    const rule = followUp(st, g, visits);
    if (rec && (rule || listedSet.has(k)))
      named.set(L.user_id, {
        k,
        g,
        name: rec.name || "",
        visits,
        last: L.last_day,
        done,
        steps: st.steps.length,
        next: (st.steps.find((x) => !x.done) || {}).title || "",
        rule,
        did: ["predictor", "quiz", "pathway"].filter((f) => st[f]),
      });
  }
  // students of the listed schools who have not signed in yet
  for (const r of listedRoster)
    if (!named.has(r.uid) && !where.has(r.uid) && !exclude.has(r.uid))
      named.set(r.uid, {
        k: school(r),
        g: r.grade,
        name: r.name || "",
        visits: 0,
        last: null,
        done: 0,
        steps: 0,
        next: "Sign in to Futures",
        rule: 0,
        did: [],
      });

  // unique students per day, per school and class
  const days = [];
  for (let i = DAYS - 1; i >= 0; i--)
    days.push(istDate(new Date(Date.now() - i * 86400e3)));
  const dayIx = new Map(days.map((d, i) => [d, i]));
  const perDay = {};
  for (const r of daily) {
    const w = where.get(r.user_id);
    if (!w || !dayIx.has(r.day)) continue;
    const id = `${w[0]}|${w[1]}`;
    (perDay[id] = perDay[id] || new Array(DAYS).fill(0))[dayIx.get(r.day)]++;
  }

  // dim_student also lists over a lakh students of schools outside Avanti's
  // regions; keep those schools only where someone signed in
  const rows = [...agg.values()].filter(
    (r) =>
      r[2 + M.indexOf("signedIn")] > 0 || schools[r[0]].region !== "No region"
  );
  const kept = new Set(rows.map((r) => r[0]));
  for (const k of Object.keys(schools)) if (!kept.has(k)) delete schools[k];

  const snapshot = {
    v: 1,
    builtAt: new Date().toISOString(),
    ay,
    metrics: M,
    schools,
    rows,
    days,
    perDay,
    tools,
    periods: PERIODS,
    recent,
    toolKeys: [...toolIx.keys()],
    toolNames: Object.fromEntries(
      [...toolIx.keys()].filter((t) => NAMES[t]).map((t) => [t, NAMES[t]])
    ),
    people: [...named.values()],
    plans,
    site: await site,
  };
  console.log(
    `dashboard: built ${logins.length - excluded} signed in, ${
      rows.length
    } school-class rows, ${named.size} named`
  );
  return snapshot;
}

// ---------------------------------------------------------------- serving

const store = globalThis;

/**
 * { data, access }: the numbers, and the access list from DASHBOARD_CONFIG.
 * Built at most once an hour per server instance; requests that arrive while
 * a build runs wait for that same build. If a rebuild fails, the previous
 * build is served for a few more minutes before the next try.
 */
export async function getSnapshot() {
  const c = store.futuresDashboard;
  if (c && Date.now() < c.until) return c.snap;
  if (!store.futuresDashboardBuild)
    store.futuresDashboardBuild = (async () => {
      const access = setting("DASHBOARD_CONFIG");
      const data = await buildSnapshot(setting("DASHBOARD_BQ_KEY"), access);
      const snap = { data, access };
      store.futuresDashboard = { snap, until: Date.now() + KEEP_MS };
      return snap;
    })().finally(() => {
      store.futuresDashboardBuild = null;
    });
  try {
    return await store.futuresDashboardBuild;
  } catch (e) {
    if (!c) throw e;
    console.error(
      `dashboard: rebuild failed, serving the last build: ${e.message}`
    );
    c.until = Date.now() + RETRY_MS;
    return c.snap;
  }
}

/**
 * What this person may see, or null if they are not on the list.
 * Everyone on the list sees every count; names depend on the role:
 *   admin       every named list
 *   counsellor  students of their own schools
 *   sap         students of the SAP schools
 *   viewer      none
 */
export function viewFor(snap, email) {
  const access = snap?.access || {};
  const me = staffMember(access, email);
  if (!me) return null;
  const { data } = snap;
  const groups = access.groups || [];

  let mayName = () => false;
  if (me.role === "admin") mayName = () => true;
  else if (me.role === "counsellor") {
    const mine = new Set(
      groups.flatMap((g) =>
        Object.entries(g.counsellors || {})
          .filter(([, name]) => name === me.counsellor)
          .map(([udise]) => udise)
      )
    );
    mayName = (k) => mine.has(k);
  } else if (me.role === "sap") {
    const sap = new Set(groups.flatMap((g) => g.udise || []));
    mayName = (k) => sap.has(k);
  }

  return {
    me: { name: me.name, role: me.role, counsellor: me.counsellor || null },
    builtAt: data.builtAt,
    ay: data.ay,
    metrics: data.metrics,
    schools: data.schools,
    rows: data.rows,
    days: data.days,
    perDay: data.perDay,
    tools: data.tools || {},
    periods: data.periods || [],
    recent: data.recent || {},
    toolKeys: data.toolKeys || [],
    toolNames: data.toolNames || {},
    // the groups' school lists (counsellors' names are staff, not students)
    groups: groups.map((g) => ({
      id: g.id,
      label: g.label,
      region: g.region || null,
      owner: g.owner || null,
      counsellors: g.counsellors || null,
      udise: g.udise || null,
    })),
    people: data.people.filter((p) => mayName(p.k)),
    // saved pathways, counts only (a student is a number, not a person)
    plans: data.plans || null,
    // everyone on the site, from Google Analytics (counts only); null if
    // it could not be read
    site: data.site || null,
  };
}
