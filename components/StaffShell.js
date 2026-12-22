import Link from "next/link";
import { useEffect, useState } from "react";
import { signIn, signOut } from "next-auth/react";
import { LogOut } from "lucide-react";

// What the staff pages (/dashboard, /changelog) share: loading their data
// from a signed-in API, the sign-in / not-on-the-list cards, the logo and the
// header's account buttons. Who gets in is decided on the server
// (utils/server/staff.js).

// GET an API that answers 401 signed-out / 403 not-on-list like
// pages/api/dashboard/data.js. { status: "loading" | "ready" | error, data }
export function useStaffData(url) {
  const [state, setState] = useState({ status: "loading" });
  useEffect(() => {
    let live = true;
    fetch(url)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!live) return;
        if (r.ok) setState({ status: "ready", data: body });
        else
          setState({
            status: body.error || `error-${r.status}`,
            email: body.email,
          });
      })
      .catch(() => live && setState({ status: "load-failed" }));
    return () => {
      live = false;
    };
  }, [url]);
  return state;
}

// signed out, not on the list, loading, or failed. `copy` names the page:
// { title, blurb, loading, what (e.g. "the dashboard"), failed }
export function Gate({ state, authError, copy }) {
  const card =
    "mx-auto mt-24 max-w-md rounded-2xl border border-[#eaded8] bg-white p-8 text-center";
  const btn =
    "mt-6 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-[#B52326] px-6 font-semibold text-white hover:bg-[#8f2e31]";
  if (state.status === "loading")
    return <p className="pt-32 text-center text-[#6d5550]">{copy.loading}</p>;
  if (state.status === "signed-out")
    return (
      <div className={card}>
        <Logo center />
        <h1 className="mt-6 text-2xl font-extrabold">{copy.title}</h1>
        <p className="mt-2 text-[#5b4a45]">{copy.blurb}</p>
        {authError && (
          <p className="mt-4 rounded-lg bg-[#fbeeec] px-3 py-2 text-sm text-[#8f2e31]">
            Please sign in with your avantifellows.org Google account.
          </p>
        )}
        <button type="button" className={btn} onClick={() => signIn("google")}>
          Sign in with Google
        </button>
      </div>
    );
  if (state.status === "not-on-list")
    return (
      <div className={card}>
        <Logo center />
        <h1 className="mt-6 text-xl font-extrabold">Not on the list yet</h1>
        <p className="mt-2 text-[#5b4a45]">
          {state.email} can't open {copy.what}. Ask Surya to add you.
        </p>
        <button type="button" className={btn} onClick={() => signOut()}>
          Use another account
        </button>
      </div>
    );
  return (
    <div className={card}>
      <h1 className="text-xl font-extrabold">{copy.failed}</h1>
      <p className="mt-2 text-[#5b4a45]">Please try again in a minute.</p>
      <button
        type="button"
        className={btn}
        onClick={() => window.location.reload()}
      >
        Try again
      </button>
    </div>
  );
}

// the site's own brand, as in components/navbar.js: Avanti logo | futures
export function Logo({ center = false }) {
  return (
    <div
      className={`flex items-center gap-3 ${center ? "justify-center" : ""}`}
    >
      <img
        src="https://cdn.avantifellows.org/af_logos/avanti_logo_black_text.webp"
        alt="Avanti Fellows"
        className="h-8 w-28 object-contain md:h-9 md:w-32"
      />
      <span className="border-l border-[#eaded8] pl-3 text-xl font-black text-[#2f2320]">
        futures
      </span>
    </div>
  );
}

// the header's right side: a link to the other staff page, the person's
// name, and Sign out (back to this page's sign-in card)
export function Account({ name, other, back }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Link
        href={other.href}
        className="inline-flex min-h-[40px] items-center rounded-full border border-[#eaded8] px-3 font-semibold text-[#8f2e31] hover:bg-[#fbeeec]"
      >
        {other.label}
      </Link>
      <span className="text-[#5b4a45]">{name}</span>
      <button
        type="button"
        onClick={() => signOut({ callbackUrl: back })}
        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#eaded8] px-3 text-[#5b4a45] hover:bg-[#fbeeec]"
      >
        <LogOut size={15} aria-hidden /> Sign out
      </button>
    </div>
  );
}
