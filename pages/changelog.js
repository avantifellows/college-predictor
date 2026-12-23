import Head from "next/head";
import { useRouter } from "next/router";
import { Account, Gate, Logo, useStaffData } from "../components/StaffShell";
import { COUNTS, GROUPS } from "../utils/futuresCounts.mjs";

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
// "2026-09-30" -> "30 Sep 2026"
const dayName = (d) => {
  const [y, mm, dd] = d.split("-");
  return `${Number(dd)} ${MONTH_NAMES[Number(mm) - 1].slice(0, 3)} ${y}`;
};
const prevMonth = (m) => {
  const [y, mm] = m.split("-").map(Number);
  return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, "0")}`;
};
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const fmt = (n) => n.toLocaleString("en-IN");
const signed = (n) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : "0");
// months before this fold into one "Earlier" section
const FOLD_BEFORE = "2026-08";

// A month's counts at its end: its month-end snapshot, or the live counts
// for the month still running. null when there is nothing to show.
function countsAt(numbers, month) {
  const snap = numbers.snapshots.find((s) => s.month === month);
  if (snap) return snap;
  const last = numbers.snapshots[numbers.snapshots.length - 1];
  return last && month > last.month ? numbers.now : null;
}

// what grew in a month: its end counts less the month before's
function growth(numbers, month) {
  if (!numbers) return null;
  const end = countsAt(numbers, month);
  const start = numbers.snapshots.find((s) => s.month === prevMonth(month));
  if (!end || !start) return null;
  const parts = COUNTS.map((c) => [
    c,
    end[c.key].total - start[c.key].total,
  ]).filter(([, d]) => d !== 0);
  return parts.length ? parts : null;
}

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
  const recent = months.filter((m) => m.month >= FOLD_BEFORE);
  const earlier = months.filter((m) => m.month < FOLD_BEFORE);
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
        {data.numbers && <Numbers numbers={data.numbers} />}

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

        {recent.map((m) => (
          <Month key={m.month} month={m} numbers={data.numbers} />
        ))}

        {earlier.length > 0 && (
          <details className="rounded-2xl border border-[#eaded8] px-5 py-3">
            <summary className="cursor-pointer text-[15px] font-bold text-[#8f2e31]">
              Earlier: {monthName(earlier[earlier.length - 1].month)} to{" "}
              {monthName(earlier[0].month)}
            </summary>
            <div className="mt-2 flex flex-col gap-6 pb-2">
              {earlier.map((m) => (
                <Month key={m.month} month={m} small />
              ))}
            </div>
          </details>
        )}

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

// what is on the site now, by kind of course, with this month's growth
// under each number and the growth since the first count under each total
function Numbers({ numbers }) {
  const snaps = numbers.snapshots;
  if (!snaps.length) return null;
  const first = snaps[0];
  const last = snaps[snaps.length - 1];
  const now = thisMonth();
  // "this month" only when last month's count is in; else say from when
  const recentLabel =
    last.month === prevMonth(now)
      ? `added in ${MONTH_NAMES[Number(now.slice(5)) - 1]}`
      : `added since ${dayName(last.date)}`;
  const cols = [...GROUPS, { key: "total", label: "Total" }];
  const delta = (c, g) => {
    const d = numbers.now[c.key][g] - last[c.key][g];
    return d === 0 ? null : (
      <div
        className={`text-[11.5px] font-semibold tabular-nums ${
          d > 0 ? "text-[#2f7a4b]" : "text-[#a04a3c]"
        }`}
      >
        {signed(d)}
      </div>
    );
  };
  return (
    <section aria-labelledby="numbers">
      <h2
        id="numbers"
        className="text-[13px] font-bold uppercase tracking-wide text-[#8f2e31]"
      >
        Futures in numbers
      </h2>
      <div className="mt-2 overflow-x-auto rounded-2xl border border-[#eaded8] bg-white">
        <table className="w-full text-[13px] sm:text-[14px]">
          <thead>
            <tr className="border-b border-[#eaded8] text-left text-[12px] text-[#6d5550]">
              <th className="px-2 py-1.5 sm:px-3 sm:py-2 font-semibold"></th>
              {cols.map((g) => (
                <th
                  key={g.key}
                  className={`px-2 py-1.5 sm:px-3 sm:py-2 text-right font-semibold ${
                    g.key === "total" ? "bg-[#f8efec] text-[#8f2e31]" : ""
                  }`}
                >
                  {g.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {COUNTS.map((c) => (
              <tr
                key={c.key}
                className="border-b border-[#f3ebe7] last:border-0"
              >
                <th
                  scope="row"
                  className={`px-2 py-1.5 sm:px-3 sm:py-2 text-left font-semibold text-[#3d2f2b] ${
                    c.key === "collegesWithRanks"
                      ? "pl-4 font-normal sm:pl-6"
                      : ""
                  }`}
                >
                  {c.label}
                </th>
                {cols.map((g) => (
                  <td
                    key={g.key}
                    className={`px-2 py-1.5 sm:px-3 sm:py-2 text-right align-top tabular-nums ${
                      g.key === "total" ? "bg-[#f8efec] font-bold" : ""
                    }`}
                  >
                    {fmt(numbers.now[c.key][g.key])}
                    {delta(c, g.key)}
                    {g.key === "total" && (
                      <div className="whitespace-nowrap text-[11px] font-normal text-[#8c7570]">
                        {signed(numbers.now[c.key].total - first[c.key].total)}{" "}
                        since {dayName(first.date).slice(0, -5)}
                      </div>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 text-[12px] text-[#6d5550]">
        <span className="font-semibold text-[#2f7a4b]">Green</span>:{" "}
        {recentLabel}. Grey: since the first count on {dayName(first.date)}. A
        college counts where most of its courses are; UG includes five-year
        integrated degrees joined after Class 12.
      </p>
    </section>
  );
}

function Month({ month, numbers, small = false }) {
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
        className={`border-b border-[#eaded8] pb-1.5 font-extrabold ${
          small ? "text-base" : "text-xl"
        }`}
      >
        {monthName(month.month)}
      </h2>
      <Growth parts={growth(numbers, month.month)} />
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

// "+232 college pages · +1,148 with closing ranks · …" under a month
function Growth({ parts }) {
  if (!parts) return null;
  return (
    <p className="mt-2 flex flex-wrap gap-1.5 text-[12.5px]">
      {parts.map(([c, d]) => (
        <span
          key={c.key}
          className="rounded-full bg-[#eef6f0] px-2 py-0.5 text-[#2f5d3f]"
        >
          <span className="font-bold tabular-nums">{signed(d)}</span> {c.short}
        </span>
      ))}
    </p>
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
