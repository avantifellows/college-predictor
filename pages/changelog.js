import Head from "next/head";
import { useRouter } from "next/router";
import { Account, Gate, Logo, useStaffData } from "../components/StaffShell";

// What's new on Futures, for the Avanti team: what changed on the site,
// month by month, in plain words. Same login as the staff dashboard
// (utils/server/staff.js). The entries are content/changelog.json, served
// only through pages/api/changelog.js; a PR that changes what students see
// adds its line there.

const REPO = "https://github.com/avantifellows/college-predictor";
// the order a month's lines are grouped in; any other theme comes last
const THEMES = ["Data", "Colleges", "Exams & careers", "Tools", "Fixes"];
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
// "2026-12" -> "December 2026"
const monthName = (m) => {
  const [y, mm] = m.split("-");
  return `${MONTH_NAMES[Number(mm) - 1]} ${y}`;
};

const GATE = {
  title: "What's new on Futures",
  blurb: "What has changed on the site, month by month, for the Avanti team.",
  loading: "Loading…",
  what: "this page",
  failed: "The page didn't load",
};

export default function ChangelogPage() {
  const { query } = useRouter();
  const state = useStaffData("/api/changelog");
  return (
    <>
      <Head>
        <title>futures · what's new</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      <div className="min-h-screen bg-[#fffdfa] text-[#2f2320]">
        {state.status === "ready" ? (
          <Changelog data={state.data} />
        ) : (
          <Gate state={state} authError={query.error} copy={GATE} />
        )}
      </div>
    </>
  );
}

function Changelog({ data }) {
  const months = [...(data.months || [])].sort((a, b) =>
    b.month.localeCompare(a.month)
  );
  return (
    <>
      <header className="border-b border-[#eaded8] bg-white">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Logo />
            <div>
              <div className="text-[15px] font-bold leading-tight text-[#8f2e31]">
                What's new
              </div>
              <div className="text-[12.5px] text-[#6d5550]">
                What changed on the site, newest first
              </div>
            </div>
          </div>
          <Account
            name={data.me.name}
            other={{ href: "/dashboard", label: "Staff dashboard" }}
            back="/changelog"
          />
        </div>
      </header>

      <main className="mx-auto flex max-w-[820px] flex-col gap-8 px-4 pb-16 pt-6 sm:px-5">
        {data.upcoming?.length > 0 && (
          <section
            aria-labelledby="upcoming"
            className="rounded-2xl border border-[#eaded8] bg-[#f8efec] px-5 py-4"
          >
            <h2
              id="upcoming"
              className="text-[13px] font-bold uppercase tracking-wide text-[#8f2e31]"
            >
              In progress
            </h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px] text-[#3d2f2b]">
              {data.upcoming.map((u) => (
                <li key={u}>{u}</li>
              ))}
            </ul>
          </section>
        )}

        {months.map((m) => (
          <Month key={m.month} month={m} />
        ))}

        <p className="text-sm text-[#6d5550]">
          Every line links to its change on{" "}
          <a
            href={`${REPO}/pulls?q=is%3Apr+is%3Amerged`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#8f2e31] underline"
          >
            GitHub
          </a>
          .
        </p>
      </main>
    </>
  );
}

function Month({ month }) {
  const rank = (t) => {
    const i = THEMES.indexOf(t);
    return i < 0 ? THEMES.length : i;
  };
  const themes = [...new Set(month.items.map((i) => i.theme))].sort(
    (a, b) => rank(a) - rank(b)
  );
  return (
    <section aria-labelledby={`m-${month.month}`}>
      <h2
        id={`m-${month.month}`}
        className="border-b border-[#eaded8] pb-1.5 text-xl font-extrabold"
      >
        {monthName(month.month)}
      </h2>
      {themes.map((t) => (
        <div key={t} className="mt-3">
          <h3 className="text-[12px] font-bold uppercase tracking-wide text-[#8f2e31]">
            {t}
          </h3>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-[15px] leading-snug">
            {month.items
              .filter((i) => i.theme === t)
              .map((i) => (
                <li key={i.text}>
                  {i.text} <Refs prs={i.prs} commits={i.commits} />
                </li>
              ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

// the change's PRs (#391) and commits merged without one (2b8f9d9)
function Refs({ prs = [], commits = [] }) {
  const links = [
    ...prs.map((n) => [`#${n}`, `${REPO}/pull/${n}`]),
    ...commits.map((c) => [c.slice(0, 7), `${REPO}/commit/${c}`]),
  ];
  if (!links.length) return null;
  return (
    <span className="whitespace-normal text-[12px] text-[#8c7570]">
      {links.map(([label, href], k) => (
        <span key={label}>
          {k > 0 && " "}
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#8f2e31] hover:underline"
          >
            {label}
          </a>
        </span>
      ))}
    </span>
  );
}
