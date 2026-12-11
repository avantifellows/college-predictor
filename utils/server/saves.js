import { Pool } from "pg";

// What a signed-in student keeps on Futures, in af-db (the tables are created
// by db-service: priv/repo/migrations/20261211123843_create_futures_student_tables.exs).
// Every row belongs to one af-db user and is deleted with them:
//
//   futures_student_profiles             Get started answers (class, stream, state, exams)
//   futures_student_activity             what the student really did, one row per action
//                                        ("predictor:JoSAA", "career:doctor", ...) with
//                                        first_done_at and last_done_at; together `used`
//   futures_student_bookmarks            a bookmarked college / career / exam / scholarship
//   futures_student_plans                Student Corner plans: career → exam → college (→ branch)
//   futures_student_career_quiz_results  latest career quiz result the student chose to save
//
// Rows carry only shared ids (AISHE code, career_id, exam_id) plus a label for
// display. No personal data beyond the af-db user id.
//
// Futures signs in as its own Postgres role, which can read and write these
// five tables and nothing else. The user id always comes from the session
// (pages/api/me.js), and every query is scoped to it.

export const STAR_KINDS = ["college", "career", "exam", "scholarship"];
export const STAR_LIMIT = 50; // per kind
export const PLAN_LIMIT = 10;

const globalForDb = globalThis;
function pool() {
  if (!globalForDb.futuresDb) {
    const p = new Pool({
      host: process.env.FUTURES_DB_HOST,
      port: Number(process.env.FUTURES_DB_PORT) || 5432,
      user: process.env.FUTURES_DB_USER,
      password: process.env.FUTURES_DB_PASSWORD,
      database: process.env.FUTURES_DB_NAME,
      ssl:
        process.env.FUTURES_DB_SSL === "false"
          ? false
          : { rejectUnauthorized: false },
      // One connection per server instance: Amplify runs one request per
      // instance, and every request here needs only one (loadAll runs its
      // queries in turn). The role's connection limit (50) caps all the
      // instances together.
      max: 1,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10_000,
      idle_in_transaction_session_timeout: 10_000,
    });
    // an idle connection the server dropped: the pool replaces it; without
    // a listener Node treats it as an uncaught exception
    p.on("error", (e) =>
      console.error(`futures db: idle connection lost: ${e.code || e.message}`)
    );
    globalForDb.futuresDb = p;
  }
  return globalForDb.futuresDb;
}

const query = (text, params) => pool().query(text, params);

async function withClient(fn) {
  const client = await pool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

// One student's saves change one at a time: every write transaction first
// takes a lock on the student (released at COMMIT), so two tabs saving plans
// at once wait for each other instead of one failing (a unique clash or a
// deadlock), and two bookmark adds can't both pass the limit check.
async function transaction(userId, fn) {
  return withClient(async (client) => {
    try {
      await client.query("BEGIN");
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext('futures_student'), ($1::bigint % 2147483647)::int)`,
        [userId]
      );
      const out = await fn(client);
      await client.query("COMMIT");
      return out;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    }
  });
}

// ids are short and plain: AISHE codes (C-36143), card ids (mhtcet:06156),
// career / exam slugs. Anything else is refused, not stored (the tables
// check the same format).
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9:._\- ]{0,119}$/;
export const isRefId = (v) => typeof v === "string" && ID_RE.test(v);
// long enough for every real name (the longest college name is 202
// characters); the id check (scripts/check-ids.js) fails a build that adds a
// longer one
// Cut by character, not UTF-16 unit, so an emoji is never split in half (a
// half emoji is refused by Postgres in a jsonb column), and drop NUL and
// unpaired surrogates, which Postgres refuses in text and jsonb.
const cleanText = (v, max = 300) =>
  typeof v === "string"
    ? Array.from(
        v
          .replace(
            /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
            ""
          )
          .replace(/\s+/g, " ")
          .trim()
      )
        .slice(0, max)
        .join("")
        .trim()
    : null;

const iso = (t) => (t ? new Date(t).toISOString() : null);
const ref = (id, label) => (id ? { id, label } : null);

/** Everything saved for a student, shaped for the site. */
export async function loadAll(userId) {
  // one connection, the five queries in turn (see the pool's `max`)
  const [answers, activity, stars, plans, quiz] = await withClient(
    async (db) => [
      await db.query(
        `SELECT student_class, stream, state, target_exams, skipped
           FROM futures_student_profiles WHERE user_id = $1`,
        [userId]
      ),
      await db.query(
        `SELECT action FROM futures_student_activity WHERE user_id = $1
          ORDER BY coalesce(first_done_at, inserted_at), id`,
        [userId]
      ),
      await db.query(
        `SELECT item_type, item_id, label, extra, inserted_at
           FROM futures_student_bookmarks WHERE user_id = $1
          ORDER BY inserted_at DESC, id DESC`,
        [userId]
      ),
      await db.query(
        `SELECT * FROM futures_student_plans WHERE user_id = $1 ORDER BY position`,
        [userId]
      ),
      await db.query(
        `SELECT quiz_version, answers, interest_profile, top_careers, updated_at
           FROM futures_student_career_quiz_results WHERE user_id = $1`,
        [userId]
      ),
    ]
  );
  const used = activity.rows.map((r) => r.action);

  const byKind = Object.fromEntries(STAR_KINDS.map((k) => [k, []]));
  for (const s of stars.rows)
    byKind[s.item_type]?.push({
      id: s.item_id,
      label: s.label,
      extra: s.extra || null,
      saved_at: iso(s.inserted_at),
    });

  const a = answers.rows[0];
  const onboarding = a
    ? Object.fromEntries(
        Object.entries({
          cls: a.student_class || undefined,
          stream: a.stream || undefined,
          state: a.state || undefined,
          exams: a.target_exams?.length ? a.target_exams : undefined,
          skipped: a.skipped || undefined,
          used,
        }).filter(([, v]) => v !== undefined)
      )
    : null;

  const q = quiz.rows[0];
  return {
    // every action, also for a student who never went through Get started
    used,
    stars: byKind,
    quiz: q
      ? {
          quiz_version: q.quiz_version,
          answers: q.answers,
          profile: q.interest_profile,
          top_careers: q.top_careers,
          saved_at: iso(q.updated_at),
        }
      : null,
    onboarding,
    plans: plans.rows.map((p) => ({
      id: p.plan_key,
      career: p.career_is_any ? "any" : ref(p.career_id, p.career_label),
      exam: ref(p.exam_id, p.exam_label),
      college: ref(p.college_id, p.college_label),
      branch: p.branch,
    })),
  };
}

export async function setStar(userId, { kind, id, label, extra, on }) {
  if (!on) {
    await query(
      `DELETE FROM futures_student_bookmarks
        WHERE user_id = $1 AND item_type = $2 AND item_id = $3`,
      [userId, kind, id]
    );
    return;
  }
  await transaction(userId, async (db) => {
    const { rows } = await db.query(
      `SELECT count(*)::int AS n, bool_or(item_id = $3) AS has
         FROM futures_student_bookmarks WHERE user_id = $1 AND item_type = $2`,
      [userId, kind, id]
    );
    if (rows[0].n >= STAR_LIMIT && !rows[0].has) {
      const err = new Error(`You can save up to ${STAR_LIMIT}.`);
      err.status = 409;
      throw err;
    }
    await db.query(
      `INSERT INTO futures_student_bookmarks (user_id, item_type, item_id, label, extra)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, item_type, item_id)
     DO UPDATE SET label = EXCLUDED.label, extra = EXCLUDED.extra, updated_at = now()`,
      [
        userId,
        kind,
        id,
        cleanText(label),
        extra && typeof extra === "object" ? cleanExtra(extra) : null,
      ]
    );
  });
}

// extra: a few known fields only (a college card's AISHE code, a
// scholarship's deadline), never free text from the page
export function cleanExtra(extra) {
  const out = {};
  if (isRefId(extra.aishe_code)) out.aishe_code = extra.aishe_code;
  const deadline = cleanText(extra.deadline, 40);
  if (deadline) out.deadline = deadline;
  const meta = cleanText(extra.meta, 80);
  if (meta) out.meta = meta;
  return Object.keys(out).length ? out : null;
}

/**
 * Student Corner plans, in order (the first is the main plan). Each link of
 * a chain is a saved reference { id, label }, "any" (career or branch the
 * student doesn't mind), or empty.
 */
export function cleanPlans(list) {
  if (!Array.isArray(list)) return null;
  const refOf = (v) =>
    v === "any"
      ? "any"
      : v && typeof v === "object" && isRefId(v.id)
      ? { id: v.id, label: cleanText(v.label) }
      : null;
  const seen = new Set();
  return list
    .slice(0, PLAN_LIMIT)
    .map((p) => ({
      id: isRefId(p?.id) ? p.id : Math.random().toString(36).slice(2, 10),
      career: refOf(p?.career),
      exam: refOf(p?.exam) === "any" ? null : refOf(p?.exam),
      college: refOf(p?.college) === "any" ? null : refOf(p?.college),
      branch: p?.branch === "any" ? "any" : cleanText(p?.branch, 200) || null,
    }))
    .filter((p) => !seen.has(p.id) && seen.add(p.id));
}

// The whole list each time: plans no longer in it go, the rest are updated
// in place (keyed by their id, so a plan keeps its first-saved date).
export async function savePlans(userId, plans) {
  await transaction(userId, async (db) => {
    await db.query(
      `DELETE FROM futures_student_plans
        WHERE user_id = $1 AND NOT (plan_key = ANY($2::text[]))`,
      [userId, plans.map((p) => p.id)]
    );
    for (const [position, p] of plans.entries()) {
      const career = p.career === "any" ? null : p.career;
      await db.query(
        `INSERT INTO futures_student_plans
           (user_id, position, plan_key, career_id, career_label, career_is_any,
            exam_id, exam_label, college_id, college_label, branch)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (user_id, plan_key) DO UPDATE SET
           position = EXCLUDED.position,
           career_id = EXCLUDED.career_id,
           career_label = EXCLUDED.career_label,
           career_is_any = EXCLUDED.career_is_any,
           exam_id = EXCLUDED.exam_id,
           exam_label = EXCLUDED.exam_label,
           college_id = EXCLUDED.college_id,
           college_label = EXCLUDED.college_label,
           branch = EXCLUDED.branch,
           updated_at = now()`,
        [
          userId,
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
        ]
      );
    }
  });
}

/** The career quiz: the answers (so the results page can be rebuilt) and the outcome. */
export function cleanQuiz(q) {
  if (!q || typeof q !== "object") return null;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  const ratings = {};
  for (const [k, v] of Object.entries(q.answers?.ratings || {}))
    if (/^\w{1,40}$/.test(k) && num(v) !== null) ratings[k] = num(v);
  // quiz subjects are names ("Economics / Accountancy")
  const ids = (v, n) =>
    (Array.isArray(v) ? v : [])
      .map(String)
      .filter((x) => /^[A-Za-z][A-Za-z /&.-]{0,40}$/.test(x))
      .slice(0, n);
  const tiePicks = {};
  for (const [k, v] of Object.entries(q.answers?.tiePicks || {}))
    if (/^\d{1,4}$/.test(k) && isRefId(String(v))) tiePicks[k] = String(v);
  const profile = {};
  for (const [k, v] of Object.entries(q.profile || {}))
    if (/^[RIASEC]$/.test(k) && num(v) !== null) profile[k] = num(v);
  return {
    quiz_version: cleanText(String(q.quiz_version || ""), 20),
    answers: {
      ratings,
      tieIds: (Array.isArray(q.answers?.tieIds) ? q.answers.tieIds : [])
        .map(num)
        .filter((x) => x !== null)
        .slice(0, 20),
      tiePicks,
      picked: ids(q.answers?.picked, 10),
      ranked: ids(q.answers?.ranked, 10),
    },
    profile,
    top_careers: (Array.isArray(q.top_careers) ? q.top_careers : [])
      .filter((c) => c && isRefId(c.id))
      .slice(0, 10)
      .map((c) => ({ id: c.id, label: cleanText(c.label) })),
  };
}

export async function saveQuiz(userId, quiz) {
  await query(
    `INSERT INTO futures_student_career_quiz_results
       (user_id, quiz_version, answers, interest_profile, top_careers)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id) DO UPDATE SET
       quiz_version = EXCLUDED.quiz_version,
       answers = EXCLUDED.answers,
       interest_profile = EXCLUDED.interest_profile,
       top_careers = EXCLUDED.top_careers,
       updated_at = now()`,
    [
      userId,
      quiz.quiz_version,
      JSON.stringify(quiz.answers),
      JSON.stringify(quiz.profile),
      JSON.stringify(quiz.top_careers),
    ]
  );
}

/** Get started: the answers that shape the homepage plan. */
export { cleanAnswers as cleanOnboarding } from "../onboarding";

// Saved when the student finishes Get started (`answered`) or skips it. The
// answers are replaced, with one exception: a skip with nothing answered
// never replaces answers already saved (it can only come from a page that
// had not loaded them). `used` only ever adds: an action stays done (and
// keeps the date it was first done) even if a later save leaves it out.
export async function saveOnboarding(
  userId,
  answers,
  { answered = false } = {}
) {
  await transaction(userId, async (db) => {
    await db.query(
      `INSERT INTO futures_student_profiles
         (user_id, student_class, stream, state, target_exams, skipped, answered_at)
       VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7 THEN now() END)
       ON CONFLICT (user_id) DO UPDATE SET
         student_class = EXCLUDED.student_class,
         stream = EXCLUDED.stream,
         state = EXCLUDED.state,
         target_exams = EXCLUDED.target_exams,
         skipped = EXCLUDED.skipped,
         answered_at = coalesce(EXCLUDED.answered_at, futures_student_profiles.answered_at),
         updated_at = now()
       WHERE NOT (EXCLUDED.skipped AND EXCLUDED.student_class IS NULL
                  AND futures_student_profiles.student_class IS NOT NULL)`,
      [
        userId,
        answers.cls || null,
        answers.stream || null,
        answers.state || null,
        answers.exams || [],
        answers.skipped === true,
        answered === true,
      ]
    );
    if (answers.used?.length)
      await db.query(
        `INSERT INTO futures_student_activity (user_id, action, first_done_at, last_done_at)
         SELECT $1, action, now(), now() FROM unnest($2::text[]) AS action
         ON CONFLICT (user_id, action) DO NOTHING`,
        [userId, answers.used]
      );
  });
}

// the same format as answers.used (utils/onboarding.js) and the table's CHECK
const ACTION_RE = /^[a-z-]{1,20}(:[A-Za-z0-9 .-]{1,100})?$/;
export const isAction = (v) => typeof v === "string" && ACTION_RE.test(v);

/**
 * Something the student did ("career:doctor"), once per page visit: added
 * the first time, its last_done_at moved on after that. It never creates a
 * profile row, so a student who has not been through Get started (or has no
 * class) is still counted.
 */
export async function recordUse(userId, action) {
  await query(
    `INSERT INTO futures_student_activity (user_id, action, first_done_at, last_done_at)
     VALUES ($1, $2, now(), now())
     ON CONFLICT (user_id, action) DO UPDATE SET last_done_at = now()`,
    [userId, action]
  );
}

/** "Delete my saved data": every row the student has. */
export async function deleteAll(userId) {
  await transaction(userId, async (db) => {
    for (const table of [
      "futures_student_profiles",
      "futures_student_activity",
      "futures_student_bookmarks",
      "futures_student_plans",
      "futures_student_career_quiz_results",
    ])
      await db.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
  });
}
