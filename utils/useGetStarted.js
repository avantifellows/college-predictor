import { useCallback, useEffect, useMemo, useState } from "react";
import { answersFromProfile, cleanAnswers, complete } from "./onboarding";
import { useStudentData } from "./studentData";

// The Get started answers for whoever is here (utils/onboarding.js). A
// guest's live in this browser; a signed-in student's in their account.

export const GET_STARTED_KEY = "futures_get_started_v1";
const CHANGE = "futures-get-started-change";

// cleaned on the way in too: answers saved by an older version of the site
// (or edited by hand) must not break the pages that read them
const readLocal = () => {
  try {
    const raw = window.localStorage.getItem(GET_STARTED_KEY);
    return raw ? cleanAnswers(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
};
const writeLocal = (a) => {
  try {
    if (a) window.localStorage.setItem(GET_STARTED_KEY, JSON.stringify(a));
    else window.localStorage.removeItem(GET_STARTED_KEY);
    window.dispatchEvent(new Event(CHANGE));
  } catch {
    // storage unavailable: the flow still works for this visit
  }
};

/**
 * The student's answers and how to change them. `answers` is null while
 * loading; `source` says where they came from: "saved" (answered here),
 * "profile" (signed in, not answered yet: their Avanti profile) or "none".
 */
export default function useGetStarted() {
  const {
    signedIn,
    profile,
    loaded,
    onboarding,
    used,
    saveOnboarding,
    recordUse,
  } = useStudentData();
  const [local, setLocal] = useState(undefined);

  useEffect(() => {
    const refresh = () => setLocal(readLocal());
    refresh();
    window.addEventListener(CHANGE, refresh);
    return () => window.removeEventListener(CHANGE, refresh);
  }, []);

  const fromProfile = useMemo(() => answersFromProfile(profile), [profile]);

  // one object per change (pages use it in effects)
  const { answers, source } = useMemo(() => {
    if (local === undefined || (signedIn && !loaded))
      return { answers: null, source: "none" };
    if (signedIn && onboarding)
      return { answers: { ...onboarding, used }, source: "saved" };
    if (local)
      // a guest's answers; a student who answered before signing in keeps them
      return {
        answers: signedIn
          ? {
              ...fromProfile,
              ...local,
              used: [...new Set([...used, ...(local.used || [])])],
            }
          : local,
        source: "saved",
      };
    if (signedIn && complete(fromProfile))
      return { answers: { ...fromProfile, used }, source: "profile" };
    return {
      answers: signedIn ? { ...fromProfile, used } : {},
      source: "none",
    };
  }, [local, signedIn, loaded, onboarding, used, fromProfile]);

  // `answered`: the student finished the questions (not a skip)
  const save = useCallback(
    (a, { answered = false } = {}) => {
      const clean = cleanAnswers(a);
      if (signedIn) {
        saveOnboarding(clean, { answered });
        writeLocal(null); // the account holds them now
      } else writeLocal(clean);
    },
    [signedIn, saveOnboarding]
  );

  // something the student really did (a plan step's `uses`). Kept only if
  // the cleaning keeps it: a use it would drop must not be retried, or
  // useRecordUse records it again on every render and the page freezes (no
  // way off it, not even Back). A signed-in student's is saved on its own,
  // class or not, once per page load; a guest's is kept with their answers,
  // only once they have a plan.
  const record = useCallback(
    (use) => {
      if (!(cleanAnswers({ used: [use] })?.used || []).includes(use)) return;
      if (signedIn) return recordUse(use);
      if (!answers || !answers.cls || (answers.used || []).includes(use))
        return;
      save({ ...answers, used: [...(answers.used || []), use] });
    },
    [signedIn, recordUse, answers, save]
  );

  return { answers, source, signedIn, save, record };
}

/**
 * On the page where it happens: record `use` once `when` is true (for a
 * signed-in student once per page load, even if done before).
 */
export function useRecordUse(use, when) {
  const { answers, signedIn, record } = useGetStarted();
  const has = !!answers && (answers.used || []).includes(use);
  useEffect(() => {
    if (when && use && answers && (signedIn || !has)) record(use);
  }, [when, use, answers, signedIn, has, record]);
}
