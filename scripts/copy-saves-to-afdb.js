#!/usr/bin/env node
// Copies Student Corner saves from DynamoDB (futures_student_saves) into the
// af-db futures_student_* tables. Reads scans of the table, never DynamoDB
// itself. A scan holds every student's saves: keep it outside this (public)
// repo and delete it after the copy.
//
//   aws dynamodb scan --table-name futures_student_saves --region ap-south-1 \
//     --output json > ~/futures-copy/scan-1.json
//   FUTURES_DB_HOST=... FUTURES_DB_NAME=... FUTURES_DB_USER=... FUTURES_DB_PASSWORD=... \
//     node scripts/copy-saves-to-afdb.js ~/futures-copy/scan-1.json [--apply]
//
// The rollout runs it twice:
//
// 1. Before the switch, from scan 1: fills gaps only.
//      answers, quiz          inserted if the student has none yet
//      activity               every DynamoDB `used` action, dates NULL (none were kept)
//      stars                  inserted with their DynamoDB created_at, if not already there
//      plans                  inserted only if the student has no plans on af-db
//      pathway (old version)  its career, colleges and exams become stars
//
// 2. Right after the switch is live, from a NEW scan (scan 2), with
//      --since scan-1.json --switched-at <when the new site went live, ISO>
//    It applies only what changed in DynamoDB between the two scans (items
//    added, changed or removed on the old site in that gap), and skips every
//    student who has saved or removed anything on the new site since the
//    switch: their new-site saves win. (A save is told by its date; a removal
//    by something the first run copied being gone. Opening a page only
//    records activity, which is not a save.) Filling gaps again
//    instead would bring back what a student removed on the new site.
//
// Without --apply it runs everything inside transactions that are rolled
// back and prints what it would do (the tables' id sequences still move on;
// harmless). Every value goes through the same checks the site uses, so a
// value the site would refuse is reported and skipped, not copied.

const fs = require("fs");
const path = require("path");
const { addHook } = require("sucrase/dist/register");

addHook(".js", { transforms: ["imports"] });
const ROOT = path.join(__dirname, "..");
const { Pool } = require("pg");
const { cleanAnswers } = require(path.join(ROOT, "utils/onboarding.js"));
const {
  cleanExtra,
  cleanPlans,
  cleanQuiz,
  isRefId,
  STAR_KINDS,
} = require(path.join(ROOT, "utils/server/saves.js"));

const [file, ...flags] = process.argv.slice(2);
const APPLY = flags.includes("--apply");
const flag = (name) => {
  const i = flags.indexOf(name);
  return i >= 0 ? flags[i + 1] : undefined;
};
const SINCE = flag("--since");
const SWITCHED_AT = flag("--switched-at");
if (
  !file ||
  !!SINCE !== !!SWITCHED_AT ||
  (SWITCHED_AT && isNaN(Date.parse(SWITCHED_AT)))
) {
  console.error(
    "usage: copy-saves-to-afdb.js <scan.json> [--since <earlier-scan.json> --switched-at <ISO time>] [--apply]"
  );
  process.exit(1);
}

// DynamoDB JSON ({"S": ...}, {"M": ...}) to plain values
function plain(v) {
  if (v === null || typeof v !== "object") return v;
  const [[t, x]] = Object.entries(v);
  if (t === "S") return x;
  if (t === "N") return Number(x);
  if (t === "BOOL") return x;
  if (t === "NULL") return null;
  if (t === "L") return x.map(plain);
  if (t === "M")
    return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, plain(y)]));
  if (t === "SS") return x;
  throw new Error(`unexpected DynamoDB type ${t}`);
}

const readScan = (f) => {
  const scan = JSON.parse(fs.readFileSync(f, "utf8"));
  return (scan.Items || scan).map((it) =>
    Object.fromEntries(Object.entries(it).map(([k, v]) => [k, plain(v)]))
  );
};

// by student, then by item (sk); keys that are not a numeric user id are
// test sign-ins from local runs
let notStudents = 0;
function byStudent(items, count = false) {
  const out = new Map();
  for (const it of items) {
    const m = /^USER#(\d+)$/.exec(it.pk || "");
    if (!m) {
      if (count) notStudents++;
      continue;
    }
    const uid = Number(m[1]);
    if (!out.has(uid)) out.set(uid, new Map());
    out.get(uid).set(it.sk, it);
  }
  return out;
}

const items = readScan(file);
const students = byStudent(items, true);
const before = SINCE ? byStudent(readScan(SINCE)) : null;

const pool = new Pool({
  host: process.env.FUTURES_DB_HOST,
  port: Number(process.env.FUTURES_DB_PORT) || 5432,
  user: process.env.FUTURES_DB_USER,
  password: process.env.FUTURES_DB_PASSWORD,
  database: process.env.FUTURES_DB_NAME,
  ssl:
    process.env.FUTURES_DB_SSL === "false"
      ? false
      : { rejectUnauthorized: false },
  max: 2,
});

const count = {};
const bump = (k, n = 1) => (count[k] = (count[k] || 0) + n);
const cleanLabel = (v) =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 300) : null;
const atOf = (it) => it.updated_at || it.created_at || new Date().toISOString();

// stars before an old-version pathway: a pathway pick that is also a star
// then keeps the star's own date and extra
const order = (sk) => (sk === "PATHWAY" ? 1 : 0);
const sorted = (list) => [...list].sort((a, b) => order(a.sk) - order(b.sk));

// Writes one DynamoDB item. `replace`: it changed on the old site, so it
// overwrites what af-db has (second run); otherwise it only fills a gap.
async function put(db, uid, it, replace) {
  const at = atOf(it);
  const star = async (kind, id, label, extra, when) => {
    if (!STAR_KINDS.includes(kind) || !isRefId(id)) return bump("skipped star");
    const r = await db.query(
      `INSERT INTO futures_student_bookmarks
         (user_id, item_type, item_id, label, extra, inserted_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)
       ON CONFLICT (user_id, item_type, item_id) ${
         replace
           ? "DO UPDATE SET label = EXCLUDED.label, extra = EXCLUDED.extra, updated_at = EXCLUDED.updated_at"
           : "DO NOTHING"
       }`,
      [
        uid,
        kind,
        id,
        cleanLabel(label),
        extra && typeof extra === "object" ? cleanExtra(extra) : null,
        when,
      ]
    );
    bump("stars", r.rowCount);
  };

  if (it.sk === "ONBOARDING") {
    const a = cleanAnswers(it.data);
    if (!a) return bump("skipped answers");
    const r = await db.query(
      `INSERT INTO futures_student_profiles
         (user_id, student_class, stream, state, target_exams, skipped, inserted_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
       ON CONFLICT (user_id) ${
         replace
           ? `DO UPDATE SET student_class = EXCLUDED.student_class,
                stream = EXCLUDED.stream, state = EXCLUDED.state,
                target_exams = EXCLUDED.target_exams, skipped = EXCLUDED.skipped,
                updated_at = EXCLUDED.updated_at`
           : "DO NOTHING"
       }`,
      [
        uid,
        a.cls || null,
        a.stream || null,
        a.state || null,
        a.exams || [],
        a.skipped === true,
        at,
      ]
    );
    bump("answers", r.rowCount);
    const dropped = (it.data?.used || []).length - (a.used || []).length;
    if (dropped > 0) bump("skipped actions", dropped);
    if (a.used?.length) {
      const r2 = await db.query(
        `INSERT INTO futures_student_activity (user_id, action, first_done_at, last_done_at)
         SELECT $1, action, NULL, NULL FROM unnest($2::text[]) AS action
         ON CONFLICT (user_id, action) DO NOTHING`,
        [uid, a.used]
      );
      bump("actions", r2.rowCount);
    }
  } else if (it.sk.startsWith("STAR#")) {
    await star(it.kind, it.ref_id, it.label, it.extra, it.created_at || at);
  } else if (it.sk === "PLANS") {
    const plans = cleanPlans(it.data?.plans || []);
    if (!plans) return bump("skipped plans");
    if (replace)
      await db.query(`DELETE FROM futures_student_plans WHERE user_id = $1`, [
        uid,
      ]);
    else {
      const has = await db.query(
        `SELECT 1 FROM futures_student_plans WHERE user_id = $1 LIMIT 1`,
        [uid]
      );
      if (has.rowCount) return;
    }
    for (const [position, p] of plans.entries()) {
      const career = p.career === "any" ? null : p.career;
      await db.query(
        `INSERT INTO futures_student_plans
           (user_id, position, plan_key, career_id, career_label, career_is_any,
            exam_id, exam_label, college_id, college_label, branch,
            inserted_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)`,
        [
          uid,
          position,
          p.id,
          career?.id || null,
          career?.label || null,
          p.career === "any",
          p.exam?.id || null,
          p.exam?.label || null,
          p.college?.id || null,
          p.college?.label || null,
          p.branch,
          at,
        ]
      );
      bump("plans");
    }
  } else if (it.sk === "QUIZ") {
    const q = cleanQuiz(it.data);
    if (!q) return bump("skipped quiz");
    const r = await db.query(
      `INSERT INTO futures_student_career_quiz_results
         (user_id, quiz_version, answers, interest_profile, top_careers, inserted_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)
       ON CONFLICT (user_id) ${
         replace
           ? `DO UPDATE SET quiz_version = EXCLUDED.quiz_version,
                answers = EXCLUDED.answers,
                interest_profile = EXCLUDED.interest_profile,
                top_careers = EXCLUDED.top_careers,
                updated_at = EXCLUDED.updated_at`
           : "DO NOTHING"
       }`,
      [
        uid,
        q.quiz_version,
        JSON.stringify(q.answers),
        JSON.stringify(q.profile),
        JSON.stringify(q.top_careers),
        at,
      ]
    );
    bump("quizzes", r.rowCount);
  } else if (it.sk === "PATHWAY") {
    const p = it.data || {};
    if (p.career) await star("career", p.career.id, p.career.label, null, at);
    for (const c of p.colleges || [])
      await star("college", c.id, c.label, null, at);
    for (const e of p.exams || []) await star("exam", e.id, e.label, null, at);
    bump("pathways turned into stars");
  } else {
    bump(`skipped ${it.sk}`);
  }
}

// $2 is SWITCHED_AT; the tables' dates are UTC without a time zone
const SINCE_SWITCH = `($2::timestamptz AT TIME ZONE 'UTC')`;

// An item the student removed on the old site between the two scans.
async function remove(db, uid, it) {
  if (it.sk === "ONBOARDING") {
    await db.query(`DELETE FROM futures_student_profiles WHERE user_id = $1`, [
      uid,
    ]);
    // what they did on the new site since the switch stays
    await db.query(
      `DELETE FROM futures_student_activity
        WHERE user_id = $1
          AND (last_done_at IS NULL OR last_done_at < ${SINCE_SWITCH})`,
      [uid, SWITCHED_AT]
    );
  } else if (it.sk.startsWith("STAR#")) {
    await db.query(
      `DELETE FROM futures_student_bookmarks
        WHERE user_id = $1 AND item_type = $2 AND item_id = $3`,
      [uid, it.kind, it.ref_id]
    );
  } else if (it.sk === "PLANS") {
    await db.query(`DELETE FROM futures_student_plans WHERE user_id = $1`, [
      uid,
    ]);
  } else if (it.sk === "QUIZ") {
    await db.query(
      `DELETE FROM futures_student_career_quiz_results WHERE user_id = $1`,
      [uid]
    );
  } else return; // an old pathway's stars stay: they may be stars of their own
  bump(`removed ${it.sk.startsWith("STAR#") ? "star" : it.sk.toLowerCase()}`);
}

// Has the student saved anything on the new site since the switch? Copied
// rows carry DynamoDB's dates; the site's own saves carry now(). Activity is
// left out: every career / exam page view moves its last_done_at, and copying
// it only adds actions, so it never overwrites what the new site recorded.
async function savedSince(db, uid) {
  const since = SINCE_SWITCH;
  const { rows } = await db.query(
    `SELECT
       EXISTS (SELECT 1 FROM futures_student_profiles WHERE user_id = $1 AND updated_at >= ${since})
       OR EXISTS (SELECT 1 FROM futures_student_bookmarks WHERE user_id = $1 AND updated_at >= ${since})
       OR EXISTS (SELECT 1 FROM futures_student_plans WHERE user_id = $1 AND updated_at >= ${since})
       OR EXISTS (SELECT 1 FROM futures_student_career_quiz_results WHERE user_id = $1 AND updated_at >= ${since})
       AS saved`,
    [uid, SWITCHED_AT]
  );
  return rows[0].saved;
}

// Did the student remove anything on the new site since the switch? A
// removal leaves no date behind, so look for what the first run copied from
// the earlier scan and is no longer there.
async function removedSince(db, uid, then) {
  const want = { stars: [], plans: [], profile: false, quiz: false, used: [] };
  for (const it of then.values()) {
    if (it.sk.startsWith("STAR#")) {
      if (STAR_KINDS.includes(it.kind) && isRefId(it.ref_id))
        want.stars.push(`${it.kind}:${it.ref_id}`);
    } else if (it.sk === "PATHWAY") {
      const p = it.data || {};
      const add = (k, x) =>
        x && isRefId(x.id) && want.stars.push(`${k}:${x.id}`);
      add("career", p.career);
      (p.colleges || []).forEach((c) => add("college", c));
      (p.exams || []).forEach((e) => add("exam", e));
    } else if (it.sk === "PLANS") {
      want.plans = (cleanPlans(it.data?.plans || []) || []).map((p) => p.id);
    } else if (it.sk === "ONBOARDING") {
      const a = cleanAnswers(it.data);
      want.profile = !!a;
      want.used = a?.used || [];
    } else if (it.sk === "QUIZ") want.quiz = !!cleanQuiz(it.data);
  }
  const { rows } = await db.query(
    `SELECT
       (SELECT count(*)::int FROM futures_student_bookmarks
         WHERE user_id = $1 AND item_type || ':' || item_id = ANY($2::text[])) AS stars,
       (SELECT count(*)::int FROM futures_student_plans
         WHERE user_id = $1 AND plan_key = ANY($3::text[])) AS plans,
       EXISTS (SELECT 1 FROM futures_student_profiles WHERE user_id = $1) AS profile,
       EXISTS (SELECT 1 FROM futures_student_career_quiz_results WHERE user_id = $1) AS quiz,
       (SELECT count(*)::int FROM futures_student_activity
         WHERE user_id = $1 AND action = ANY($4::text[])) AS used`,
    [uid, [...new Set(want.stars)], want.plans, want.used]
  );
  const r = rows[0];
  return (
    r.stars < new Set(want.stars).size ||
    r.plans < want.plans.length ||
    (want.profile && !r.profile) ||
    (want.quiz && !r.quiz) ||
    r.used < new Set(want.used).size
  );
}

const canon = (v) =>
  Array.isArray(v)
    ? v.map(canon)
    : v && typeof v === "object"
    ? Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, canon(v[k])])
      )
    : v;
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

async function copyStudent(db, uid, now) {
  if (!before) {
    for (const it of sorted(now.values())) await put(db, uid, it, false);
    return;
  }
  const then = before.get(uid) || new Map();
  const changed = [...now.values()].filter(
    (it) => !then.has(it.sk) || !same(then.get(it.sk), it)
  );
  const removed = [...then.values()].filter((it) => !now.has(it.sk));
  if (!changed.length && !removed.length) return;
  if ((await savedSince(db, uid)) || (await removedSince(db, uid, then)))
    return bump("students skipped (saved on the new site since the switch)");
  bump("students with changes on the old site");
  for (const it of removed) await remove(db, uid, it);
  for (const it of sorted(changed)) await put(db, uid, it, true);
}

(async () => {
  let failed = 0;
  // a student whose every item was removed between the scans is in `before`
  // only
  const uids = new Set([...students.keys(), ...(before ? before.keys() : [])]);
  for (const uid of uids) {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await copyStudent(db, uid, students.get(uid) || new Map());
      await db.query(APPLY ? "COMMIT" : "ROLLBACK");
      bump("students");
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      failed++;
      // the user id only, no saved content
      console.warn(
        `failed: user ${uid}: ${e.code || ""} ${e.constraint || e.message}`
      );
    } finally {
      db.release();
    }
  }
  await pool.end();
  console.log(
    `${APPLY ? "Copied" : "Dry run (nothing written)"}${
      before ? ` (changes since ${SINCE}, switch at ${SWITCHED_AT})` : ""
    }: ${items.length} DynamoDB items, ${
      uids.size
    } students, ${failed} failed, ${notStudents} items not under a numeric user id (skipped)`
  );
  for (const [k, n] of Object.entries(count).sort())
    console.log(`  ${k}: ${n}`);
  if (failed) process.exitCode = 1;
})();
