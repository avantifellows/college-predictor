import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  clearProfile,
  takePendingStar,
  useStudentProfile,
} from "./portalSession";

// What a signed-in student has saved (stars, plans, quiz result, Get
// started answers), loaded
// once from /api/me and shared by every page. Changes show at once and are
// rolled back if the save fails. Signed out, every helper is a no-op and
// `signedIn` is false, so pages render exactly as before.

const EMPTY_STARS = { college: [], career: [], exam: [], scholarship: [] };
const EMPTY = {
  loaded: false,
  failed: false, // the load gave up (after retries); `reload` tries again
  stars: EMPTY_STARS,
  quiz: null,
  onboarding: null,
  plans: [],
  used: [],
};
// a failed load is tried again after these waits, then given up
const RETRY_MS = [1000, 3000];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const Ctx = createContext(null);

async function post(body) {
  const r = await fetch("/api/me", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.status === 401) {
    clearProfile(); // the session is gone: show the student as signed out
    throw new Error("signed-out");
  }
  if (!r.ok)
    throw new Error((await r.json().catch(() => ({}))).error || "save failed");
  return r.json();
}

export function StudentDataProvider({ children }) {
  const profile = useStudentProfile();
  const userId = profile?.user_id || null;
  const [data, setData] = useState(EMPTY);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0); // bumped by reload()
  // actions already sent this visit: each is recorded once per page load
  const sent = useRef(new Set());

  useEffect(() => {
    setData(EMPTY);
    sent.current = new Set();
    if (!userId) return;
    let live = true;
    (async () => {
      for (let i = 0; i <= RETRY_MS.length && live; i++) {
        if (i) await wait(RETRY_MS[i - 1]);
        if (!live) return;
        try {
          const r = await fetch("/api/me");
          if (r.status === 401) {
            clearProfile();
            return;
          }
          if (r.ok) {
            const d = await r.json();
            if (!live) return;
            setData({
              loaded: true,
              failed: false,
              stars: { ...EMPTY_STARS, ...d.stars },
              quiz: d.quiz,
              onboarding: d.onboarding || null,
              plans: d.plans || [],
              used: d.used || d.onboarding?.used || [],
            });
            return;
          }
        } catch {
          // offline or the server failed: try again
        }
      }
      if (live) setData({ ...EMPTY, failed: true });
    })();
    return () => {
      live = false;
    };
  }, [userId, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  const isStarred = useCallback(
    (kind, id) => (data.stars[kind] || []).some((s) => s.id === id),
    [data.stars]
  );

  const toggleStar = useCallback(
    async (kind, id, label, extra = null) => {
      if (!userId) return;
      const on = !(data.stars[kind] || []).some((s) => s.id === id);
      const before = data.stars;
      setData((d) => ({
        ...d,
        stars: {
          ...d.stars,
          [kind]: on
            ? [
                { id, label, extra, saved_at: new Date().toISOString() },
                ...d.stars[kind],
              ]
            : d.stars[kind].filter((s) => s.id !== id),
        },
      }));
      try {
        await post({ action: "star", kind, id, label, extra, on });
        setError(null);
      } catch (e) {
        setData((d) => ({ ...d, stars: before }));
        if (e.message !== "signed-out") setError(e.message);
      }
    },
    [userId, data.stars]
  );

  // what a guest starred before signing up: saved once their saves load
  useEffect(() => {
    if (!data.loaded) return;
    const star = takePendingStar();
    if (star && !(data.stars[star.kind] || []).some((s) => s.id === star.id))
      toggleStar(star.kind, star.id, star.label, star.extra);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.loaded]);

  const saveQuiz = useCallback(
    async (quiz) => {
      if (!userId) return false;
      try {
        const out = await post({ action: "quiz", quiz });
        setData((d) => ({
          ...d,
          quiz: { ...out.quiz, saved_at: new Date().toISOString() },
        }));
        return true;
      } catch (e) {
        if (e.message !== "signed-out") setError(e.message);
        return false;
      }
    },
    [userId]
  );

  // shown at once; kept even if the save fails (it is only the homepage
  // plan), so the student is never sent back through the questions.
  // `answered`: the student finished the questions (not a skip).
  const saveOnboarding = useCallback(
    async (onboarding, { answered = false } = {}) => {
      if (!userId) return;
      setData((d) => ({ ...d, onboarding }));
      try {
        await post({ action: "onboarding", onboarding, answered });
      } catch {
        // offline or signed out: this visit keeps the answers
      }
    },
    [userId]
  );

  // something the student did (a plan step's `uses`): sent once per page
  // load, so a repeat on a later visit moves its last_done_at on; shown as
  // done at once
  const recordUse = useCallback(
    (use) => {
      if (!userId || sent.current.has(use)) return;
      sent.current.add(use);
      setData((d) =>
        d.used.includes(use) ? d : { ...d, used: [...d.used, use] }
      );
      post({ action: "use", use }).catch(() => {
        sent.current.delete(use); // try again next time it happens
      });
    },
    [userId]
  );

  // the whole ordered list each time (reorder, add, remove, fill a link);
  // shown at once, put back if the save fails
  const savePlans = useCallback(
    async (plans) => {
      // the whole list replaces what is saved: never before it has loaded
      if (!userId || !data.loaded) return;
      const before = data.plans;
      setData((d) => ({ ...d, plans }));
      try {
        const out = await post({ action: "plans", plans });
        setData((d) => ({ ...d, plans: out.plans }));
        setError(null);
      } catch (e) {
        setData((d) => ({ ...d, plans: before }));
        if (e.message !== "signed-out") setError(e.message);
      }
    },
    [userId, data.plans, data.loaded]
  );

  const deleteEverything = useCallback(async () => {
    if (!userId) return;
    const r = await fetch("/api/me", { method: "DELETE" });
    if (r.ok) setData({ ...EMPTY, loaded: true });
  }, [userId]);

  const value = useMemo(
    () => ({
      signedIn: Boolean(userId),
      profile,
      loaded: data.loaded,
      loadFailed: data.failed,
      reload,
      used: data.used,
      stars: data.stars,
      quiz: data.quiz,
      onboarding: data.onboarding,
      plans: data.plans,
      error,
      isStarred,
      toggleStar,
      saveQuiz,
      saveOnboarding,
      recordUse,
      savePlans,
      deleteEverything,
    }),
    [
      userId,
      profile,
      data,
      error,
      reload,
      isStarred,
      toggleStar,
      saveQuiz,
      saveOnboarding,
      recordUse,
      savePlans,
      deleteEverything,
    ]
  );
  return React.createElement(Ctx.Provider, { value }, children);
}

export function useStudentData() {
  return (
    useContext(Ctx) || {
      signedIn: false,
      loaded: false,
      loadFailed: false,
      reload: () => {},
      used: [],
      stars: EMPTY_STARS,
      quiz: null,
      onboarding: null,
      plans: [],
      isStarred: () => false,
      toggleStar: () => {},
      saveQuiz: async () => false,
      saveOnboarding: () => {},
      recordUse: () => {},
      savePlans: () => {},
      deleteEverything: () => {},
    }
  );
}

/** Scholarships have no id in their sheet: a slug of the name stands in. */
export const scholarshipId = (name) =>
  String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
