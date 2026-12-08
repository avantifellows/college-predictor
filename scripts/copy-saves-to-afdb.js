#!/usr/bin/env node
// One-time copy of Student Corner saves from DynamoDB (futures_student_saves)
// into the af-db futures_student_* tables. Reads a scan of the table, never
// DynamoDB itself:
//
//   aws dynamodb scan --table-name futures_student_saves --region ap-south-1 \
//     --output json > saves-scan.json
//   FUTURES_DB_HOST=... FUTURES_DB_NAME=... FUTURES_DB_USER=... FUTURES_DB_PASSWORD=... \
//     node scripts/copy-saves-to-afdb.js saves-scan.json [--apply]
//
// Without --apply it runs everything inside transactions that are rolled
// back, and prints what it would copy. Safe to run again: it only fills
// gaps, so anything a student saved on af-db after the switch wins.
//   answers, quiz          inserted if the student has none yet
//   activity               every DynamoDB `used` action, first_done_at NULL (no dates were kept)
//   stars                  inserted with their DynamoDB created_at, if not already there
//   plans                  inserted only if the student has no plans on af-db
//   pathway (old version)  its career, colleges and exams become stars
// Every value goes through the same checks the site uses, so a value the
// site would refuse is reported and skipped, not copied.

const fs = require("fs");
const path = require("path");
const { addHook } = require("sucrase/dist/register");

addHook(".js", { transforms: ["imports"] });
const ROOT = path.join(__dirname, "..");
const { Pool } = require("pg");
const { cleanAnswers } = require(path.join(ROOT, "utils/onboarding.js"));
const { cleanPlans, cleanQuiz, isRefId, STAR_KINDS } = require(path.join(
  ROOT,
  "utils/server/saves.js"
));

const [file, ...flags] = process.argv.slice(2);
const APPLY = flags.includes("--apply");
if (!file) {
  console.error("usage: copy-saves-to-afdb.js <scan.json> [--apply]");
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

const scan = JSON.parse(fs.readFileSync(file, "utf8"));
const items = (scan.Items || scan).map((it) =>
  Object.fromEntries(Object.entries(it).map(([k, v]) => [k, plain(v)]))
);

// group by student
// (keys that are not a numeric user id are test sign-ins from local runs)
const students = new Map();
let notStudents = 0;
for (const it of items) {
  const m = /^USER#(\d+)$/.exec(it.pk || "");
  if (!m) {
    notStudents++;
    continue;
  }
  const uid = Number(m[1]);
  if (!students.has(uid)) students.set(uid, []);
  students.get(uid).push(it);
}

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

async function copyStudent(db, uid, list) {
  const star = async (kind, id, label, extra, at) => {
    if (!STAR_KINDS.includes(kind) || !isRefId(id)) return bump("skipped star");
    const r = await db.query(
      `INSERT INTO futures_student_bookmarks
         (user_id, item_type, item_id, label, extra, inserted_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)
       ON CONFLICT (user_id, item_type, item_id) DO NOTHING`,
      [uid, kind, id, cleanLabel(label), extra || null, at]
    );
    bump("stars", r.rowCount);
  };

  for (const it of list) {
    const at = it.updated_at || it.created_at || new Date().toISOString();
    if (it.sk === "ONBOARDING") {
      const a = cleanAnswers(it.data);
      if (!a) {
        bump("skipped answers");
        continue;
      }
      const r = await db.query(
        `INSERT INTO futures_student_profiles
           (user_id, student_class, stream, state, target_exams, skipped, inserted_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
         ON CONFLICT (user_id) DO NOTHING`,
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
          `INSERT INTO futures_student_activity (user_id, action, first_done_at)
           SELECT $1, action, NULL FROM unnest($2::text[]) AS action
           ON CONFLICT (user_id, action) DO NOTHING`,
          [uid, a.used]
        );
        bump("actions", r2.rowCount);
      }
    } else if (it.sk.startsWith("STAR#")) {
      await star(it.kind, it.ref_id, it.label, it.extra, it.created_at || at);
    } else if (it.sk === "PLANS") {
      const plans = cleanPlans(it.data?.plans || []);
      if (!plans) {
        bump("skipped plans");
        continue;
      }
      const has = await db.query(
        `SELECT 1 FROM futures_student_plans WHERE user_id = $1 LIMIT 1`,
        [uid]
      );
      if (has.rowCount) continue;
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
      if (!q) {
        bump("skipped quiz");
        continue;
      }
      const r = await db.query(
        `INSERT INTO futures_student_career_quiz_results
           (user_id, quiz_version, answers, interest_profile, top_careers, inserted_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6)
         ON CONFLICT (user_id) DO NOTHING`,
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
      for (const e of p.exams || [])
        await star("exam", e.id, e.label, null, at);
      bump("pathways turned into stars");
    } else {
      bump(`skipped ${it.sk}`);
    }
  }
}

(async () => {
  let failed = 0;
  for (const [uid, list] of students) {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await copyStudent(db, uid, list);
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
    `${APPLY ? "Copied" : "Dry run (nothing written)"}: ${
      items.length
    } DynamoDB items, ${
      students.size
    } students, ${failed} failed, ${notStudents} items not under a numeric user id (skipped)`
  );
  for (const [k, n] of Object.entries(count).sort())
    console.log(`  ${k}: ${n}`);
  if (failed) process.exitCode = 1;
})();
