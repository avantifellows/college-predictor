import { readSession } from "../../utils/server/session";
import {
  STAR_KINDS,
  cleanOnboarding,
  cleanPlans,
  cleanQuiz,
  deleteAll,
  isAction,
  isRefId,
  loadAll,
  recordUse,
  saveOnboarding,
  savePlans,
  saveQuiz,
  setStar,
} from "../../utils/server/saves";

// The signed-in student's saved things. The user id always comes from the
// session cookie, never from the request.
//   GET                                   { profile, stars, quiz, onboarding, plans }
//   POST { action: "star", kind, id, label, extra, on }
//   POST { action: "quiz", quiz }
//   POST { action: "onboarding", onboarding, answered }   Get started answers
//                                         (answered: the student finished it)
//   POST { action: "use", use }           something the student did ("career:doctor")
//   POST { action: "plans", plans }       Student Corner plans, in order
//   DELETE                                delete everything saved
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const profile = await readSession(req);
  if (!profile) return res.status(401).json({ error: "Sign in to save" });
  const uid = profile.user_id;

  try {
    if (req.method === "GET") {
      return res.status(200).json({ profile, ...(await loadAll(uid)) });
    }
    if (req.method === "DELETE") {
      await deleteAll(uid);
      return res.status(200).json({ ok: true });
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST, DELETE");
      return res.status(405).end();
    }

    const body = req.body || {};
    if (body.action === "star") {
      if (!STAR_KINDS.includes(body.kind) || !isRefId(body.id)) {
        return res.status(400).json({ error: "Unknown item" });
      }
      await setStar(uid, { ...body, on: body.on !== false });
      return res.status(200).json({ ok: true });
    }
    if (body.action === "quiz") {
      const quiz = cleanQuiz(body.quiz);
      if (!quiz) return res.status(400).json({ error: "Bad quiz result" });
      await saveQuiz(uid, quiz);
      return res.status(200).json({ quiz });
    }
    if (body.action === "onboarding") {
      const onboarding = cleanOnboarding(body.onboarding);
      if (!onboarding) return res.status(400).json({ error: "Bad answers" });
      await saveOnboarding(uid, onboarding, {
        answered: body.answered === true,
      });
      return res.status(200).json({ onboarding });
    }
    if (body.action === "use") {
      if (!isAction(body.use))
        return res.status(400).json({ error: "Unknown action" });
      await recordUse(uid, body.use);
      return res.status(200).json({ ok: true });
    }
    if (body.action === "plans") {
      const plans = cleanPlans(body.plans);
      if (!plans) return res.status(400).json({ error: "Bad plans" });
      await savePlans(uid, plans);
      return res.status(200).json({ plans });
    }
    return res.status(400).json({ error: "Unknown action" });
  } catch (e) {
    // what failed and why (Postgres code, constraint), never what was saved
    if (!e.status)
      console.error(
        `api/me ${req.method} ${req.body?.action || ""} failed: ${
          e.code || ""
        } ${e.constraint || ""} ${e.message}`
      );
    return res
      .status(e.status || 500)
      .json({ error: e.status ? e.message : "Could not save right now" });
  }
}
