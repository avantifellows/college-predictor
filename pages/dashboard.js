import Head from "next/head";
import { useRouter } from "next/router";
import { useMemo, useState } from "react";
import {
  ArrowDown,
  ChevronRight,
  Download,
  HelpCircle,
  Search,
} from "lucide-react";
import { Account, Gate, Logo, useStaffData } from "../components/StaffShell";

// Staff dashboard: how students use Futures, from All India down to one
// school. Google sign-in (pages/api/auth/[...nextauth].js); the numbers come
// from utils/server/dashboard.js (rebuilt at most once an hour) through
// pages/api/dashboard/data.js, which also decides whose names a person sees.

const fmt = (n) => Number(n || 0).toLocaleString("en-IN");
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
// "2026-12-14" -> "14 Dec"
const dayName = (d) => {
  const [, m, day] = d.split("-");
  return `${Number(day)} ${MONTHS[Number(m) - 1]}`;
};
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "–");

const RULES = {
  1: {
    tag: "Backups",
    color: "bg-[#B52326]",
    text: "Class 12, saw their college predictor results, hasn't looked at backup exams",
  },
  2: {
    tag: "Stuck",
    color: "bg-[#5b3a34]",
    text: "Came 3 or more times, hasn't done any homepage step",
  },
};

// the tools students use, as utils/server/dashboard.js toolsOf counts them
const TOOLS = {
  quiz: "Career quiz",
  scholarships: "Scholarships",
  predictor: "College predictor",
  backups: "Backup exam finder",
  exams: "Exam pages",
  careers: "Career pages",
  josaaMock: "JoSAA mock allotment",
  mhtcetMock: "MHT CET mock allotment",
  pathway: "Career goals (Student Corner)",
  starred: "Starred something",
  cv: "CV builder",
};
// what some tools split into (utils/server/dashboard.js toolsOf)
const SPLITS = {
  predictor: { prefix: "p:", what: "exams" },
  exams: { prefix: "e:", what: "exams" },
  careers: { prefix: "c:", what: "careers" },
  starred: { prefix: "s:", what: "kinds" },
};
const SPLIT_NAMES = {
  "p:JoSAA": "JoSAA (JEE Main)",
  "p:NEETUG": "NEET UG",
  "e:cuet": "CUET",
  "s:college": "Colleges",
  "s:career": "Careers",
  "s:exam": "Exams",
  "s:scholarship": "Scholarships",
};

const COLUMNS = [
  ["signedIn", "Signed in"],
  ["returned", "Came back"],
  ["s1", "Started the steps"],
  ["allButScholarships", "Steps done, except scholarships"],
  ["all", "All steps done"],
  ["predictor", "College predictor"],
  ["quiz", "Career quiz"],
  ["pathway", "Saved a career goal"],
];

// the same table for a recent period (utils/server/dashboard.js "recent")
const RECENT_COLUMNS = [
  ["signedIn", "Signed in"],
  ["new", "New to Futures"],
  ["back", "Came back"],
  ["predictor", "College predictor, 1st time"],
  ["quiz", "Career quiz, 1st time"],
  ["pathway", "Saved a first career goal"],
];

// All time, or a recent period against the one before it (the server's
// data.periods: 0 today, 1 yesterday, 2 last 7 days, 3 the 7 before)
const PERIODS = [
  { id: "all", label: "All time" },
  { id: "week", label: "Last 7 days", i: 2, prev: "the 7 days before" },
  { id: "today", label: "Today", i: 0, prev: "all of yesterday" },
];

// students of the region whose school has no counsellor on the list, or
// whose school isn't on record
const NO_COUNSELLOR = "No counsellor assigned";

const CLASSES = [
  ["all", "All classes"],
  ["11", "Class 11"],
  ["12", "Class 12"],
];

// what the sign-in, not-on-the-list and loading cards say here
const GATE = {
  title: "Staff dashboard",
  blurb: "How students are using Futures, for the Avanti team.",
  loading: "Loading the latest numbers…",
  what: "the dashboard",
  failed: "The numbers didn't load",
};

export default function DashboardPage() {
  const { query } = useRouter();
  const state = useStaffData("/api/dashboard/data");
  return (
    <>
      <Head>
        <title>futures · staff dashboard</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      <div className="min-h-screen bg-[#fffdfa] text-[#2f2320]">
        {state.status === "ready" ? (
          <Dashboard data={state.data} />
        ) : (
          <Gate state={state} authError={query.error} copy={GATE} />
        )}
      </div>
    </>
  );
}

// ------------------------------------------------------------ the dashboard

function Dashboard({ data }) {
  const ix = useMemo(
    () => Object.fromEntries(data.metrics.map((m, i) => [m, i + 2])),
    [data.metrics]
  );
  const groups = data.groups;
  const counsellorGroup = groups.find((g) => g.counsellors);
  const sapGroup = groups.find((g) => g.udise);
  // schools whose every student is named: counsellors' schools and SAP's
  const listedKeys = useMemo(
    () =>
      new Set(
        groups.flatMap((g) => [
          ...Object.keys(g.counsellors || {}),
          ...(g.udise || []),
        ])
      ),
    [groups]
  );
  const counsellorOf = (k) => counsellorGroup?.counsellors?.[k] || "";

  // where a person starts: a counsellor on their own schools, Nida on hers
  const start = () => {
    if (data.me.role === "counsellor" && counsellorGroup)
      return { tab: counsellorGroup.id, counsellor: data.me.counsellor };
    if (data.me.role === "sap" && sapGroup) return { tab: sapGroup.id };
    return { tab: "india" };
  };
  const [nav, setNav] = useState(start);
  const [cls, setCls] = useState("all");
  const [period, setPeriod] = useState("all");
  const [sort, setSort] = useState("signedIn");
  const [q, setQ] = useState("");
  const [help, setHelp] = useState(false);
  const [list, setList] = useState("visit");
  const go = (n) => {
    setNav(n);
    setQ("");
    if (typeof window !== "undefined") window.scrollTo({ top: 0 });
  };

  const group = groups.find((g) => g.id === nav.tab);
  const sch = (k) => data.schools[k] || { name: k, region: "", district: "" };
  const inCls = (g) => cls === "all" || g === cls;

  // the rows (school x class) inside the current place
  const scopeRows = useMemo(() => {
    let rows = data.rows;
    if (group?.region)
      rows = rows.filter((r) => sch(r[0]).region === group.region);
    if (group?.udise) rows = rows.filter((r) => group.udise.includes(r[0]));
    if (nav.region) rows = rows.filter((r) => sch(r[0]).region === nav.region);
    if (nav.counsellor)
      rows = rows.filter(
        (r) => (group.counsellors[r[0]] || NO_COUNSELLOR) === nav.counsellor
      );
    if (nav.school) rows = rows.filter((r) => r[0] === nav.school);
    return rows;
  }, [data, nav, group]); // eslint-disable-line react-hooks/exhaustive-deps

  // totals of these rows, in the chosen class (or every class: anyCls)
  const sum = (rows, anyCls) => {
    const t = Object.fromEntries(data.metrics.map((m) => [m, 0]));
    t.signedInEnrolled = 0;
    for (const r of rows) {
      if (!anyCls && !inCls(r[1])) continue;
      for (const m of data.metrics) t[m] += r[ix[m]];
      if (r[1] !== "other") t.signedInEnrolled += r[ix.signedIn];
    }
    return t;
  };
  const total = sum(scopeRows);

  // a recent period: totals of these rows in it (pi: the period's index)
  const P = PERIODS.find((x) => x.id === period);
  const recent = P.i !== undefined && data.periods?.length > 0;
  const rsum = (rows, pi) => {
    const t = { signedIn: 0, new: 0, back: 0, tools: {} };
    for (const r of rows) {
      if (!inCls(r[1])) continue;
      const a = data.recent[`${r[0]}|${r[1]}`]?.[pi];
      if (!a) continue;
      t.signedIn += a.n[0];
      t.new += a.n[1];
      t.back += a.n[2];
      for (const [i, n] of Object.entries(a.tools)) {
        const k = data.toolKeys[i];
        t.tools[k] = (t.tools[k] || 0) + n;
      }
    }
    for (const k of ["predictor", "quiz", "pathway"]) t[k] = t.tools[k] || 0;
    return t;
  };
  const now = recent ? rsum(scopeRows, P.i) : null;
  const before = recent ? rsum(scopeRows, P.i + 1) : null;
  const columns = recent ? RECENT_COLUMNS : COLUMNS;
  const sortBy = columns.some(([k]) => k === sort) ? sort : "signedIn";

  // the table: what the current place splits into
  const level = nav.school
    ? null
    : nav.tab === "india" && !nav.region
    ? "region"
    : group?.counsellors && !nav.counsellor
    ? "counsellor"
    : "school";
  const keyOf = (r) =>
    level === "region"
      ? sch(r[0]).region || "No region"
      : level === "counsellor"
      ? group.counsellors[r[0]] || NO_COUNSELLOR
      : r[0];
  const items = useMemo(() => {
    if (!level) return [];
    const by = new Map();
    for (const r of scopeRows) {
      const k = keyOf(r);
      if (!by.has(k)) by.set(k, { rows: [], schools: new Set() });
      by.get(k).rows.push(r);
      by.get(k).schools.add(r[0]);
    }
    return [...by.entries()].map(([k, v]) => {
      const t = recent ? rsum(v.rows, P.i) : sum(v.rows);
      const s = level === "school" ? sch(k) : null;
      return {
        k,
        t,
        label: s ? s.name : k,
        sub: s
          ? s.district
          : `${v.schools.size} school${v.schools.size === 1 ? "" : "s"}`,
        open: () =>
          go(
            level === "region"
              ? { ...nav, region: k }
              : level === "counsellor"
              ? { ...nav, counsellor: k }
              : { ...nav, school: k }
          ),
      };
    });
  }, [scopeRows, level, cls, period]); // eslint-disable-line react-hooks/exhaustive-deps

  const needle = q.trim().toLowerCase();
  const shown = items
    .filter((i) => !needle || i.label.toLowerCase().includes(needle))
    .filter(
      (i) =>
        level !== "school" || recent || i.t.signedIn > 0 || i.t.enrolled > 0
    )
    .sort(
      (a, b) => b.t[sortBy] - a.t[sortBy] || a.label.localeCompare(b.label)
    );
  const zero =
    level === "school" && !recent
      ? shown.filter((i) => i.t.signedIn === 0)
      : [];
  // students under no counsellor: a line under the table, not a row
  const unassigned =
    level === "counsellor" ? shown.find((i) => i.k === NO_COUNSELLOR) : null;
  const tableRows =
    level === "school"
      ? shown.filter((i) => i.t.signedIn > 0)
      : shown.filter((i) => i !== unassigned);

  // sign-ins per day in this place
  const perDay = useMemo(() => {
    const out = new Array(data.days.length).fill(0);
    for (const r of scopeRows) {
      if (!inCls(r[1])) continue;
      const a = data.perDay[`${r[0]}|${r[1]}`];
      if (a) a.forEach((n, i) => (out[i] += n));
    }
    return out;
  }, [scopeRows, cls]); // eslint-disable-line react-hooks/exhaustive-deps

  // students who used each tool in this place
  const tools = useMemo(() => {
    const out = {};
    for (const r of scopeRows) {
      if (!inCls(r[1])) continue;
      const u = data.tools[`${r[0]}|${r[1]}`];
      if (u)
        for (const [i, n] of Object.entries(u)) {
          const t = data.toolKeys[i];
          out[t] = (out[t] || 0) + n;
        }
    }
    return out;
  }, [scopeRows, cls]); // eslint-disable-line react-hooks/exhaustive-deps

  // named students in this place (only those this person may see)
  const keys = new Set(scopeRows.map((r) => r[0]));
  const isSap = !!group?.udise;
  const inPlace = data.people.filter((p) => keys.has(p.k) && inCls(p.g));
  // the counsellors' and SAP schools list every student, signed in or not,
  // so they also get lists by pathway
  const listedHere = inPlace.filter((p) => listedKeys.has(p.k));
  const hasPathway = (p) => p.did.includes("pathway");
  const lists = {
    visit: isSap ? inPlace : inPlace.filter((p) => p.rule > 0),
    none: listedHere.filter((p) => !hasPathway(p)),
    built: listedHere.filter(hasPathway),
  };
  const kind = listedHere.length > 0 ? list : "visit";
  const people = lists[kind]
    // by school, to plan visits
    .sort(
      (a, b) =>
        sch(a.k).name.localeCompare(sch(b.k).name) ||
        (kind === "none"
          ? // signed in but no pathway first, then those never signed in
            (b.visits > 0) - (a.visits > 0) ||
            (b.last || "").localeCompare(a.last || "") ||
            a.name.localeCompare(b.name)
          : kind === "built" || isSap
          ? b.done - a.done || a.name.localeCompare(b.name)
          : a.rule - b.rule || (b.last || "").localeCompare(a.last || ""))
    );
  const choices = [
    ["visit", isSap ? "Students" : "Meet on a school visit"],
    ...(listedHere.length > 0
      ? [
          ["none", "No career goal yet"],
          ["built", "Saved a career goal"],
        ]
      : []),
  ];

  // breadcrumbs
  const crumbs = [];
  const tabLabel = nav.tab === "india" ? "All India" : group?.label;
  crumbs.push({ label: tabLabel, go: { tab: nav.tab } });
  if (nav.region)
    crumbs.push({
      label: nav.region,
      go: { tab: nav.tab, region: nav.region },
    });
  if (nav.counsellor)
    crumbs.push({
      label:
        nav.counsellor === NO_COUNSELLOR
          ? NO_COUNSELLOR
          : `${nav.counsellor}'s schools`,
      go: { tab: nav.tab, counsellor: nav.counsellor },
    });
  if (nav.school) crumbs.push({ label: sch(nav.school).name, go: nav });

  const built = new Date(data.builtAt);
  const asOf = built.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });

  return (
    <>
      <header className="border-b border-[#eaded8] bg-white">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Logo />
            <div>
              <div className="text-[15px] font-bold leading-tight text-[#8f2e31]">
                Staff dashboard
              </div>
              <div className="text-[12.5px] text-[#6d5550]">
                Updated every hour · as of{" "}
                <strong className="text-[#2f2320]">{asOf} IST</strong>
              </div>
            </div>
          </div>
          <Account
            name={data.me.name}
            other={{ href: "/changelog", label: "What's new" }}
            back="/dashboard"
          />
        </div>
      </header>

      <main className="mx-auto flex max-w-[1240px] flex-col gap-5 px-4 pb-16 pt-5 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav
            aria-label="Which students"
            className="flex flex-wrap gap-1 rounded-xl bg-[#f8efec] p-1"
          >
            {[{ id: "india", label: "All India" }, ...groups].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() =>
                  go(
                    t.id === counsellorGroup?.id &&
                      data.me.role === "counsellor"
                      ? { tab: t.id, counsellor: data.me.counsellor }
                      : { tab: t.id }
                  )
                }
                className={`min-h-[42px] rounded-lg px-4 text-[14.5px] font-bold ${
                  nav.tab === t.id
                    ? "bg-white text-[#8f2e31] shadow-sm"
                    : "text-[#5b4a45] hover:text-[#2f2320]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>
          <div className="flex flex-wrap items-center gap-2">
            {CLASSES.map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCls(id)}
                aria-pressed={cls === id}
                className={`min-h-[40px] rounded-full border px-4 text-[13.5px] font-semibold ${
                  cls === id
                    ? "border-[#B52326] bg-[#B52326] text-white"
                    : "border-[#eaded8] bg-white text-[#2f2320] hover:border-[#c9b6ae]"
                }`}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setHelp(!help)}
              aria-expanded={help}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#eaded8] bg-white px-4 text-[13.5px] font-semibold text-[#8f2e31]"
            >
              <HelpCircle size={15} aria-hidden /> What do these mean?
            </button>
          </div>
        </div>

        {help && <Glossary />}

        {data.periods?.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <div
              role="group"
              aria-label="When"
              className="flex gap-1 rounded-xl bg-[#f8efec] p-1"
            >
              {PERIODS.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  onClick={() => setPeriod(x.id)}
                  aria-pressed={period === x.id}
                  className={`min-h-[38px] rounded-lg px-3.5 text-[13.5px] font-bold ${
                    period === x.id
                      ? "bg-white text-[#8f2e31] shadow-sm"
                      : "text-[#5b4a45] hover:text-[#2f2320]"
                  }`}
                >
                  {x.label}
                </button>
              ))}
            </div>
            {recent && (
              <span className="text-[13px] text-[#6d5550]">
                {period === "today"
                  ? `Today so far, up to ${asOf} IST`
                  : `${dayName(
                      data.periods[2].from
                    )} – today, up to ${asOf} IST`}
                , against {P.prev}
              </span>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          {crumbs.map((c, i) =>
            i < crumbs.length - 1 ? (
              <span key={i} className="inline-flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => go(c.go)}
                  className="py-1 text-[15px] text-[#8f2e31] underline underline-offset-4"
                >
                  {c.label}
                </button>
                <ChevronRight
                  size={15}
                  className="text-[#c9b6ae]"
                  aria-hidden
                />
              </span>
            ) : (
              <h1 key={i} className="text-[26px] font-extrabold tracking-tight">
                {c.label}
              </h1>
            )
          )}
          {nav.school && (
            <span className="ml-1 text-[13.5px] text-[#6d5550]">
              {[
                sch(nav.school).district,
                sch(nav.school).region,
                group?.counsellors?.[nav.school] &&
                  `Counsellor: ${group.counsellors[nav.school]}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
        </div>

        {recent ? (
          <RecentTiles t={now} was={before} prev={P.prev} />
        ) : (
          <Tiles
            t={total}
            who={cls === "all" ? "Class 11–12" : `Class ${cls}`}
            schools={
              new Set(
                scopeRows
                  .filter((r) => inCls(r[1]) && r[ix.enrolled] > 0)
                  .map((r) => r[0])
              ).size
            }
          />
        )}

        <div className="flex flex-wrap gap-4">
          {!recent && <Steps t={total} />}
          <Daily
            days={data.days}
            counts={perDay}
            hi={recent ? (period === "week" ? 7 : 1) : 1}
          />
        </div>

        {recent ? (
          <Tools
            used={now.tools}
            n={now.signedIn}
            names={data.toolNames}
            recent
          />
        ) : (
          <Tools used={tools} n={total.signedIn} names={data.toolNames} />
        )}

        {!recent && data.plans?.rows?.length > 0 && (
          <Plans
            plans={data.plans}
            keys={new Set(scopeRows.map((r) => r[0]))}
            inCls={inCls}
          />
        )}

        {nav.tab === "india" && !nav.region && !recent && (
          <Ranks ranks={data.site?.ranks} />
        )}

        {nav.tab === "india" && !nav.region && (
          <Site site={data.site} period={period} />
        )}

        {level && (
          <section className="overflow-hidden rounded-2xl border border-[#eaded8] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eaded8] px-5 py-3.5">
              <h2 className="text-[17px] font-bold">
                {level === "region"
                  ? "Regions"
                  : level === "counsellor"
                  ? "Counsellors"
                  : "Schools"}
                <span className="ml-2 text-sm font-normal text-[#6d5550]">
                  click a row to zoom in · click a column to sort
                </span>
              </h2>
              {level === "school" && items.length > 8 && (
                <label className="relative">
                  <span className="sr-only">Find a school</span>
                  <Search
                    size={15}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6d5550]"
                    aria-hidden
                  />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Find a school"
                    className="min-h-[40px] w-56 rounded-full border border-[#eaded8] bg-[#fffdfa] pl-9 pr-3 text-sm outline-none focus:border-[#B52326]"
                  />
                </label>
              )}
            </div>
            <Table
              rows={tableRows}
              sort={sortBy}
              setSort={setSort}
              first={level}
              columns={columns}
              recent={recent}
            />
            {unassigned && unassigned.t.signedIn > 0 && (
              <p className="border-t border-[#f0e6e1] px-5 py-3 text-[13px] text-[#6d5550]">
                Not under any counsellor: {fmt(unassigned.t.signedIn)} signed-in
                student{unassigned.t.signedIn === 1 ? "" : "s"} whose school
                isn't on Avanti's records or has no counsellor on the list.
              </p>
            )}
            {zero.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 bg-[#fbeeec] px-5 py-3 text-sm">
                <strong className="text-[#8f2e31]">No sign-ins yet:</strong>
                {zero.map((z) => (
                  <span
                    key={z.k}
                    className="rounded-full border border-[#eaded8] bg-white px-2.5 py-0.5"
                  >
                    {z.label}
                    {z.t.enrolled > 0 && (
                      <span className="text-[#6d5550]">
                        {" "}
                        · {fmt(z.t.enrolled)} students
                      </span>
                    )}
                  </span>
                ))}
              </div>
            )}
          </section>
        )}

        {nav.school && !recent && <ByClass rows={scopeRows} sum={sum} />}

        {(people.length > 0 || isSap || listedHere.length > 0) &&
          data.me.role !== "viewer" && (
            <People
              people={people}
              sap={isSap}
              sch={sch}
              oneSchool={!!nav.school}
              oneCounsellor={!!nav.counsellor}
              kind={kind}
              choices={choices}
              setKind={setList}
              counsellorOf={counsellorOf}
            />
          )}

        <p className="text-[12.5px] text-[#6d5550]">
          Each student is counted once, under the school they are enrolled in (
          {data.ay}). “Other” classes (past students, Class 13) are in “All
          classes” only. Logins come from the portal; steps and tools from
          Futures itself.
        </p>
      </main>
    </>
  );
}

// ------------------------------------------------------------ pieces

function Tiles({ t, who, schools }) {
  const n = t.signedIn;
  const tiles = [
    {
      label: "Signed in",
      value: fmt(n),
      // out of every student enrolled here this year, Futures or not
      sub: t.enrolled
        ? `${pct(t.signedInEnrolled, t.enrolled)} of all ${fmt(
            t.enrolled
          )} ${who} students${
            schools > 1 ? ` across ${fmt(schools)} schools` : ""
          }`
        : "no enrolment numbers for these students",
    },
    {
      label: "Came back another day",
      value: fmt(t.returned),
      sub: n
        ? `${pct(t.returned, n)} of signed in · ${fmt(t.regular)} on 3+ days`
        : "",
    },
    {
      label: "Started the homepage steps",
      value: fmt(t.s1),
      sub: `${pct(t.s1, n)} of signed in · 1+ step completed`,
    },
    {
      label: "Steps done, except scholarships",
      value: fmt(t.allButScholarships),
      sub: `${pct(t.allButScholarships, n)} of signed in`,
      hi: true,
    },
    {
      label: "All homepage steps done",
      value: fmt(t.all),
      sub: `${pct(t.all, n)} of signed in`,
    },
    {
      label: "Used the college predictor",
      value: fmt(t.predictor),
      sub: `${pct(t.predictor, n)} of signed in`,
    },
    {
      label: "Took the career quiz",
      value: fmt(t.quiz),
      sub: `${pct(t.quiz, n)} of signed in`,
    },
    {
      label: "Saved a career goal",
      value: fmt(t.pathway),
      sub: `${pct(t.pathway, n)} of signed in`,
    },
  ];
  return (
    <section
      aria-label="Headline numbers"
      className="grid grid-cols-2 gap-3 sm:grid-cols-4"
    >
      {tiles.map((x) => (
        <div
          key={x.label}
          className={`rounded-2xl border p-4 ${
            x.hi ? "border-[#e8c9c4] bg-[#fbeeec]" : "border-[#eaded8] bg-white"
          }`}
        >
          <div className="text-[13px] text-[#6d5550]">{x.label}</div>
          <div className="mt-1 text-[28px] font-extrabold leading-tight tracking-tight">
            {x.value}
          </div>
          <div className="mt-0.5 text-[12.5px] text-[#6d5550]">{x.sub}</div>
        </div>
      ))}
    </section>
  );
}

// a recent period's numbers, each against the period before
function RecentTiles({ t, was, prev }) {
  const change = (a, b) =>
    a === b
      ? `same as ${prev}`
      : `${a > b ? "↑" : "↓"} ${fmt(Math.abs(a - b))} vs ${prev} (${fmt(b)})`;
  const tiles = [
    ["Signed in", "signedIn"],
    ["New to Futures", "new", "first time ever"],
    ["Came back", "back", "had signed in before"],
    ["Used the college predictor", "predictor", "for the first time"],
    ["Took the career quiz", "quiz", "for the first time"],
    ["Saved a career goal", "pathway", "their first"],
  ];
  return (
    <section
      aria-label="Headline numbers"
      className="grid grid-cols-2 gap-3 sm:grid-cols-3"
    >
      {tiles.map(([label, k, what]) => (
        <div
          key={k}
          className="rounded-2xl border border-[#eaded8] bg-white p-4"
        >
          <div className="text-[13px] text-[#6d5550]">
            {label}
            {what && <span> · {what}</span>}
          </div>
          <div className="mt-1 text-[28px] font-extrabold leading-tight tracking-tight">
            {fmt(t[k])}
          </div>
          <div className="mt-0.5 text-[12.5px] text-[#6d5550]">
            {change(t[k], was[k])}
          </div>
        </div>
      ))}
    </section>
  );
}

function Bar({ value, of, color }) {
  const w = of ? Math.max(value ? 1.5 : 0, (100 * value) / of) : 0;
  return (
    <div className="h-3.5 overflow-hidden rounded-full bg-[#f0e6e1]">
      <div
        className="h-full rounded-full"
        style={{ width: `${w}%`, background: color }}
      />
    </div>
  );
}

function Steps({ t }) {
  const n = t.signedIn;
  const rows = [
    ["One or more completed", t.s1, "#B52326"],
    ["Two or more completed", t.s2, "#B52326"],
    ["Three or more completed", t.s3, "#B52326"],
    ["All but scholarships", t.allButScholarships, "#5b3a34"],
    ["All completed", t.all, "#8f2e31"],
  ];
  return (
    <section className="flex min-w-0 flex-[1_1_420px] flex-col gap-3 rounded-2xl border border-[#eaded8] bg-white p-5">
      <div>
        <h2 className="text-[17px] font-bold">Homepage steps</h2>
        <p className="text-[13px] text-[#6d5550]">
          Every student's Futures homepage shows 3–4 steps (the box called “Your
          plan”), such as Predict your colleges, Plan backup options, Find
          scholarships. Steps completed, out of {fmt(n)} signed in.
        </p>
      </div>
      {rows.map(([label, v, color]) => (
        <div
          key={label}
          className="grid grid-cols-[minmax(120px,190px)_1fr_auto] items-center gap-3"
        >
          <span className="text-sm">{label}</span>
          <Bar value={v} of={n} color={color} />
          <span className="w-24 text-right text-sm tabular-nums">
            <strong>{fmt(v)}</strong>{" "}
            <span className="text-[#6d5550]">{pct(v, n)}</span>
          </span>
        </div>
      ))}
    </section>
  );
}

// everyone on the site, signed in or not (Google Analytics)
function Site({ site, period }) {
  // not connected, or Google Analytics couldn't be read this hour (or an
  // older build's shape)
  if (!site?.periods) return null;
  const m = site.periods[period] || site.periods.all;
  const was = site.prev[period]; // the period before, for week and today
  const P = PERIODS.find((x) => x.id === period);
  const when =
    period === "today"
      ? "today so far"
      : period === "week"
      ? "last 7 days"
      : "last 30 days";
  const change = (k) =>
    !was
      ? null
      : m[k] === was[k]
      ? `same as ${P.prev}`
      : `${m[k] > was[k] ? "↑" : "↓"} ${fmt(Math.abs(m[k] - was[k]))} vs ${
          P.prev
        } (${fmt(was[k])})`;
  const total = (l) => l.reduce((a, [, v]) => a + v, 0);
  // grow: sits in a row (a width to grow from); not when stacked in a column,
  // where a flex basis would become a height
  const List = ({ title, rows, of, unit, color = "#B52326", grow = true }) => (
    <div
      className={`flex min-w-0 flex-col gap-2 ${
        grow ? "flex-[1_1_260px]" : ""
      }`}
    >
      <h3 className="text-[15px] font-bold">{title}</h3>
      {rows.map(([name, v]) => (
        <div
          key={name}
          className="grid grid-cols-[minmax(90px,150px)_1fr_auto] items-center gap-2.5"
        >
          <span className="truncate text-[13.5px]" title={name}>
            {name}
          </span>
          <Bar value={v} of={of} color={color} />
          <span className="w-20 text-right text-[13px] tabular-nums">
            <strong>{fmt(v)}</strong>{" "}
            <span className="text-[#6d5550]">{pct(v, of)}</span>
          </span>
        </div>
      ))}
      {rows.length === 0 && (
        <p className="text-[13px] text-[#6d5550]">No data.</p>
      )}
      <p className="text-[12px] text-[#6d5550]">{unit}</p>
    </div>
  );
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const stats = [
    ["Visitors", "visitors", "phones and computers that opened it"],
    [
      "New visitors",
      "newVisitors",
      `${pct(m.newVisitors, m.visitors)} of visitors`,
    ],
    [
      "Visits",
      "visits",
      `${(m.visits / (m.visitors || 1)).toFixed(1)} per visitor`,
    ],
    [
      "Page views",
      "pageViews",
      `${(m.pageViews / (m.visits || 1)).toFixed(
        1
      )} per visit, each filter click counts`,
    ],
  ];
  return (
    <section className="flex flex-col gap-5 rounded-2xl border border-[#eaded8] bg-white p-5">
      <div>
        <h2 className="text-[17px] font-bold">
          Everyone on the site{" "}
          <span className="text-sm font-normal text-[#6d5550]">
            {site.host} · {when}
          </span>
        </h2>
        <p className="text-[13px] text-[#6d5550]">
          From Google Analytics: every visitor, signed in or not (most aren't).
          A visitor is one phone or computer, so it isn't the same count as
          students above.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map(([label, k, sub]) => (
          <div key={label} className="rounded-xl bg-[#fbf6f4] p-3.5">
            <div className="text-[13px] text-[#6d5550]">{label}</div>
            <div className="text-[24px] font-extrabold leading-tight tracking-tight">
              {fmt(m[k])}
            </div>
            <div className="text-[12px] text-[#6d5550]">{change(k) || sub}</div>
          </div>
        ))}
      </div>
      <Daily
        flat
        days={site.days}
        counts={site.daily}
        title="Visitors each day"
        unit="visitor"
        hi={period === "week" ? 7 : 1}
      />
      <div className="flex flex-wrap gap-x-8 gap-y-6">
        <List
          title="Parts of the site"
          rows={m.sections.slice(0, 10)}
          of={m.visitors}
          unit="people who opened it, % of all visitors"
        />
        <List
          title="States"
          rows={m.states.slice(0, 10)}
          of={m.visitors}
          unit="visitors from India, % of all visitors"
          color="#5b3a34"
        />
        <div className="flex min-w-0 flex-[1_1_220px] flex-col gap-6">
          <List
            title="New or returning"
            rows={m.kinds.map(([k, v]) => [cap(k), v])}
            of={total(m.kinds)}
            unit="visitors"
            color="#8f2e31"
            grow={false}
          />
          <List
            title="Device"
            rows={m.devices.map(([k, v]) => [cap(k), v])}
            of={total(m.devices)}
            unit="visitors"
            color="#8f2e31"
            grow={false}
          />
        </div>
      </div>
    </section>
  );
}

function Tools({ used, n, names, recent = false }) {
  const rows = Object.entries(TOOLS)
    .map(([id, label]) => [id, label, used[id] || 0])
    .filter(([, , v]) => v > 0)
    .sort((a, b) => b[2] - a[2]);
  const parts = (id) => {
    const p = SPLITS[id]?.prefix;
    if (!p) return [];
    return Object.entries(used)
      .filter(([k]) => k.startsWith(p))
      .map(([k, v]) => [k, SPLIT_NAMES[k] || names[k] || k.slice(p.length), v])
      .sort((a, b) => b[2] - a[2]);
  };
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-[#eaded8] bg-white p-5">
      <div>
        <h2 className="text-[17px] font-bold">
          {recent
            ? "Tools students tried for the first time"
            : "Tools students use"}
        </h2>
        <p className="text-[13px] text-[#6d5550]">
          {recent
            ? "Students who used each tool for the first time in this period, most first."
            : `Students who used each tool at least once, most used first; % of ${fmt(
                n
              )} signed in.`}{" "}
          Under some tools: which ones, most used first.
        </p>
      </div>
      {rows.length === 0 && (
        <p className="text-sm text-[#6d5550]">
          {recent
            ? "No first-time use here in this period."
            : "No tool used here yet."}
        </p>
      )}
      {rows.map(([id, label, v]) => (
        <div key={id} className="flex flex-col gap-1.5">
          <div className="grid grid-cols-[minmax(120px,210px)_1fr_auto] items-center gap-3">
            <span className="text-sm">{label}</span>
            <Bar value={v} of={recent ? rows[0][2] : n} color="#B52326" />
            <span className="w-24 text-right text-sm tabular-nums">
              <strong>{fmt(v)}</strong>{" "}
              {!recent && <span className="text-[#6d5550]">{pct(v, n)}</span>}
            </span>
          </div>
          <Split parts={parts(id)} what={SPLITS[id]?.what} />
        </div>
      ))}
    </section>
  );
}

// The pathway explorer: what students saved in Student Corner (career → exam
// → college → branch). Each pick narrows the others; every count is students.
const FACETS = [
  ["career", 3, "Career", "careers", "Any career is fine"],
  ["exam", 4, "Exam", "exams"],
  ["college", 5, "College", "colleges"],
  ["branch", 6, "Branch / course", "branches", "Any branch is fine"],
];
const NO_PICK = { career: null, exam: null, college: null, branch: null };

function Plans({ plans, keys, inCls }) {
  const [pick, setPick] = useState(NO_PICK);
  const [firstOnly, setFirstOnly] = useState(false);
  const [open, setOpen] = useState({});
  const label = (f, v) => (v === -2 ? f[4] : plans[f[3]][v]);

  // the pathways of students in this place
  const base = useMemo(() => {
    const ok = plans.cells.map((c) => {
      const [k, g] = c.split("|");
      return keys.has(k) && inCls(g);
    });
    return plans.rows.filter((r) => ok[r[0]] && (!firstOnly || r[2]));
  }, [plans, keys, inCls, firstOnly]);
  const students = (rows) => new Set(rows.map((r) => r[1])).size;
  const fits = (r, skip) =>
    FACETS.every(
      ([id, col]) => id === skip || pick[id] === null || r[col] === pick[id]
    );
  const matching = base.filter((r) => fits(r));
  const picked = FACETS.filter(([id]) => pick[id] !== null);

  // per facet: students per choice, given the other picks
  const counts = FACETS.map((f) => {
    const [id, col] = f;
    const by = new Map();
    for (const r of base) {
      if (r[col] === -1 || !fits(r, id)) continue;
      if (!by.has(r[col])) by.set(r[col], new Set());
      by.get(r[col]).add(r[1]);
    }
    // a pick the other picks rule out still shows, at 0
    if (pick[id] !== null && !by.has(pick[id])) by.set(pick[id], new Set());
    return [...by]
      .map(([v, set]) => [v, label(f, v), set.size])
      .sort((a, b) => b[2] - a[2] || a[1].localeCompare(b[1]));
  });
  const toggle = (id, v) =>
    setPick((p) => ({ ...p, [id]: p[id] === v ? null : v }));

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-[#eaded8] bg-white p-5">
      <div>
        <h2 className="text-[17px] font-bold">Career goals students saved</h2>
        <p className="text-[13px] text-[#6d5550]">
          {fmt(students(base))} students here saved {fmt(base.length)}{" "}
          {firstOnly ? "first-choice " : ""}career goals in Student Corner
          (career → exam → college). Pick from a list or click a bar to narrow
          the rest; every number is students.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        {FACETS.map((f, i) => (
          <label
            key={f[0]}
            className="flex min-w-[150px] flex-[1_1_180px] flex-col gap-1 text-[12.5px] font-semibold text-[#6d5550]"
          >
            {f[2]}
            <select
              value={pick[f[0]] ?? ""}
              onChange={(e) =>
                setPick((p) => ({
                  ...p,
                  [f[0]]: e.target.value === "" ? null : Number(e.target.value),
                }))
              }
              className="min-h-[40px] w-full rounded-lg border border-[#eaded8] bg-white px-2 text-[14px] font-normal text-[#3a2c28] focus:outline-none focus:ring-2 focus:ring-[#B52326]/30"
            >
              <option value="">Any {f[2].toLowerCase()}</option>
              {counts[i].map(([v, name, n]) => (
                <option key={v} value={v}>
                  {name} ({fmt(n)})
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
        <div
          role="group"
          aria-label="Which career goals"
          className="inline-flex rounded-full border border-[#eaded8] p-0.5"
        >
          {[
            [false, "All their goals"],
            [true, "First choice only"],
          ].map(([v, name]) => (
            <button
              key={name}
              type="button"
              aria-pressed={firstOnly === v}
              onClick={() => setFirstOnly(v)}
              className={`min-h-[32px] rounded-full px-3 font-semibold ${
                firstOnly === v
                  ? "bg-[#B52326] text-white"
                  : "text-[#5b4a45] hover:bg-[#fbeeec]"
              }`}
            >
              {name}
            </button>
          ))}
        </div>
        {picked.length > 0 && (
          <>
            <span className="text-[#3a2c28]">
              <strong className="tabular-nums">
                {fmt(students(matching))}
              </strong>{" "}
              students picked{" "}
              {picked.map((f) => label(f, pick[f[0]])).join(" → ")}
            </span>
            <button
              type="button"
              onClick={() => setPick(NO_PICK)}
              className="min-h-[32px] font-semibold text-[#8f2e31] underline underline-offset-2"
            >
              Clear
            </button>
          </>
        )}
      </div>

      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
        {FACETS.map((f, i) => {
          const list = counts[i];
          const LIMIT = 8;
          const shown = open[f[0]] ? list : list.slice(0, LIMIT);
          const max = list[0]?.[2] || 0;
          return (
            <div key={f[0]} className="flex min-w-0 flex-col gap-1.5">
              <h3 className="text-[14px] font-bold">
                {f[2]}{" "}
                <span className="font-normal text-[#6d5550]">
                  · {fmt(list.length)} different
                </span>
              </h3>
              {list.length === 0 && (
                <p className="text-[13px] text-[#6d5550]">None saved.</p>
              )}
              {shown.map(([v, name, n]) => {
                const on = pick[f[0]] === v;
                return (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(f[0], v)}
                    title={on ? "Click again to clear" : `Only ${name}`}
                    className={`grid min-h-[30px] grid-cols-[minmax(0,1fr)_minmax(60px,35%)_auto] items-center gap-3 rounded-md px-1.5 text-left text-[13.5px] ${
                      on ? "bg-[#fbeeec] font-semibold" : "hover:bg-[#fffaf7]"
                    }`}
                  >
                    <span className="truncate" title={name}>
                      {name}
                    </span>
                    <Bar
                      value={n}
                      of={max}
                      color={on ? "#8f2e31" : "#B52326"}
                    />
                    <span className="w-12 text-right tabular-nums">
                      {fmt(n)}
                    </span>
                  </button>
                );
              })}
              {list.length > LIMIT && (
                <button
                  type="button"
                  onClick={() => setOpen((o) => ({ ...o, [f[0]]: !o[f[0]] }))}
                  className="self-start px-1.5 text-[12.5px] font-semibold text-[#8f2e31] underline underline-offset-2"
                >
                  {open[f[0]] ? "fewer" : `all ${fmt(list.length)}`}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// Ranks typed into the college predictor (utils/server/siteUsage.js): the
// whole site, last 30 days, by exam and category
const RANK_CATS = ["All", "General", "OBC", "EWS", "SC", "ST", "Other"];

function Ranks({ ranks }) {
  const [exam, setExam] = useState(0);
  const [cat, setCat] = useState("All");
  if (!ranks?.exams?.length) return null;
  const e = ranks.exams[Math.min(exam, ranks.exams.length - 1)];
  const cats = RANK_CATS.filter((c) => e.cats[c]?.n > 0);
  const m = e.cats[cat] || e.cats.All;
  const max = Math.max(1, ...m.bands);
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-[#eaded8] bg-white p-5">
      <div>
        <h2 className="text-[17px] font-bold">
          Ranks students enter in the college predictor
        </h2>
        <p className="text-[13px] text-[#6d5550]">
          Whole site, last 30 days. Futures doesn&apos;t save ranks; these are
          read from the predictor&apos;s results address in Google Analytics, so
          they can&apos;t be split by school or tied to a career goal. Ranks as
          students typed them (some type a category rank); each rank counted
          once however many filters they tried.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-[180px] flex-col gap-1 text-[12.5px] font-semibold text-[#6d5550]">
          Exam
          <select
            value={exam}
            onChange={(ev) => {
              setExam(Number(ev.target.value));
              setCat("All");
            }}
            className="min-h-[40px] rounded-lg border border-[#eaded8] bg-white px-2 text-[14px] font-normal text-[#3a2c28] focus:outline-none focus:ring-2 focus:ring-[#B52326]/30"
          >
            {ranks.exams.map((x, i) => (
              <option key={x.name} value={i}>
                {x.name} ({fmt(x.cats.All.n)})
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[140px] flex-col gap-1 text-[12.5px] font-semibold text-[#6d5550]">
          Category
          <select
            value={cats.includes(cat) ? cat : "All"}
            onChange={(ev) => setCat(ev.target.value)}
            className="min-h-[40px] rounded-lg border border-[#eaded8] bg-white px-2 text-[14px] font-normal text-[#3a2c28] focus:outline-none focus:ring-2 focus:ring-[#B52326]/30"
          >
            {cats.map((c) => (
              <option key={c} value={c}>
                {c === "All" ? "All categories" : c} ({fmt(e.cats[c].n)})
              </option>
            ))}
          </select>
        </label>
        <p className="pb-2 text-[13.5px] text-[#3a2c28]">
          {fmt(m.n)} ranks · middle rank{" "}
          <strong className="tabular-nums">{fmt(m.median)}</strong>
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        {ranks.bands.map((name, i) => (
          <div
            key={name}
            className="grid grid-cols-[minmax(110px,150px)_1fr_auto] items-center gap-3 text-[13.5px]"
          >
            <span>{name}</span>
            <Bar value={m.bands[i]} of={max} color="#B52326" />
            <span className="w-20 text-right tabular-nums">
              <strong>{fmt(m.bands[i])}</strong>{" "}
              <span className="text-[#6d5550]">{pct(m.bands[i], m.n)}</span>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

// the top few of a tool's parts as chips; more on request, never all 200
function Split({ parts, what }) {
  const [open, setOpen] = useState(false);
  if (parts.length < 2) return null;
  const FEW = 5;
  const MANY = 20;
  const shown = parts.slice(0, open ? MANY : FEW);
  const rest = parts.length - shown.length;
  return (
    <div className="flex flex-wrap items-center gap-1.5 sm:pl-4">
      {shown.map(([k, name, c]) => (
        <span
          key={k}
          className="rounded-full border border-[#eaded8] bg-[#fffdfa] px-2.5 py-0.5 text-[12.5px]"
        >
          {name} <strong className="tabular-nums">{fmt(c)}</strong>
        </span>
      ))}
      {parts.length > FEW && (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="min-h-[28px] px-1 text-[12.5px] font-semibold text-[#8f2e31] underline underline-offset-2"
        >
          {open ? "fewer" : `+${parts.length - FEW} more ${what}`}
        </button>
      )}
      {open && rest > 0 && (
        <span className="text-[12.5px] text-[#6d5550]">
          and {fmt(rest)} more with fewer students
        </span>
      )}
    </div>
  );
}

function Daily({
  days,
  counts,
  title = "Students signed in each day",
  unit = "student",
  flat = false,
  hi = 1, // the last days, in the darker colour
}) {
  const max = Math.max(1, ...counts);
  const label = dayName;
  const Box = flat ? "div" : "section";
  return (
    <Box
      className={`flex min-w-0 flex-col gap-3 ${
        flat
          ? ""
          : "flex-[1_1_420px] rounded-2xl border border-[#eaded8] bg-white p-5"
      }`}
    >
      <div>
        <h2
          className={flat ? "text-[15px] font-bold" : "text-[17px] font-bold"}
        >
          {title}
        </h2>
        <p className="text-[13px] text-[#6d5550]">
          Last {days.length} days · most on one day: {fmt(max)} · hover a bar
        </p>
      </div>
      <div
        className="flex h-[150px] items-end gap-[2px] border-b border-[#eaded8]"
        role="img"
        aria-label={`${title}, last ${days.length} days, most on one day ${max}`}
      >
        {counts.map((n, i) => (
          <div
            key={days[i]}
            title={`${label(days[i])}: ${fmt(n)} ${unit}${n === 1 ? "" : "s"}`}
            className="flex-1 rounded-t-sm"
            style={{
              height: `${(100 * n) / max}%`,
              minHeight: n ? 2 : 0,
              background: i >= counts.length - hi ? "#B52326" : "#d9a7a3",
            }}
          />
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-[#6d5550]">
        <span>{label(days[0])}</span>
        <span>{label(days[Math.floor(days.length / 2)])}</span>
        <span>Today</span>
      </div>
    </Box>
  );
}

function Table({ rows, sort, setSort, first, columns, recent }) {
  const grid = recent
    ? "grid grid-cols-[minmax(190px,2fr)_repeat(6,minmax(82px,1fr))] gap-2"
    : "grid grid-cols-[minmax(190px,2fr)_repeat(8,minmax(82px,1fr))] gap-2";
  return (
    <div className="overflow-x-auto">
      <div className={recent ? "min-w-[760px]" : "min-w-[940px]"}>
        <div
          className={`${grid} items-end border-b border-[#f0e6e1] px-5 py-2`}
        >
          <span className="py-1.5 text-[12.5px] text-[#6d5550]">
            {first === "region"
              ? "Region"
              : first === "counsellor"
              ? "Counsellor"
              : "School"}
          </span>
          {columns.map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSort(k)}
              className={`inline-flex min-h-[36px] items-center gap-1 text-left text-[12.5px] ${
                sort === k
                  ? "font-extrabold text-[#8f2e31]"
                  : "font-semibold text-[#6d5550] hover:text-[#2f2320]"
              }`}
            >
              {label}
              {sort === k && <ArrowDown size={12} aria-hidden />}
            </button>
          ))}
        </div>
        {rows.map((r) => (
          <button
            key={r.k}
            type="button"
            onClick={r.open}
            className={`${grid} min-h-[52px] w-full items-center border-b border-[#f0e6e1] px-5 py-2.5 text-left hover:bg-[#fbeeec]`}
          >
            <span className="flex flex-col">
              <span className="text-[14.5px] font-semibold">{r.label}</span>
              {r.sub && (
                <span className="text-[12.5px] text-[#6d5550]">{r.sub}</span>
              )}
            </span>
            {columns.map(([k]) => (
              <span
                key={k}
                className="flex flex-col gap-1 text-[14.5px] tabular-nums"
              >
                <span>
                  {fmt(r.t[k])}{" "}
                  {!recent && (
                    <span className="text-[12px] text-[#6d5550]">
                      {k === "signedIn"
                        ? r.t.enrolled
                          ? pct(r.t.signedInEnrolled, r.t.enrolled)
                          : ""
                        : pct(r.t[k], r.t.signedIn)}
                    </span>
                  )}
                </span>
              </span>
            ))}
          </button>
        ))}
        {rows.length === 0 && (
          <p className="px-5 py-6 text-sm text-[#6d5550]">
            {recent
              ? "Nobody signed in here in this period."
              : "Nobody signed in here yet."}
          </p>
        )}
      </div>
    </div>
  );
}

function ByClass({ rows, sum }) {
  const by = ["11", "12", "other"].map((g) => [
    g,
    sum(
      rows.filter((r) => r[1] === g),
      true
    ),
  ]);
  return (
    <section className="overflow-hidden rounded-2xl border border-[#eaded8] bg-white">
      <h2 className="border-b border-[#eaded8] px-5 py-3.5 text-[17px] font-bold">
        By class
      </h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-[14.5px] tabular-nums">
          <thead>
            <tr className="text-left text-[12.5px] text-[#6d5550]">
              {[
                "Class",
                "Students",
                "Signed in",
                "Came back",
                "Started the steps",
                "Steps done, except scholarships",
                "All steps done",
                "College predictor",
                "Career quiz",
              ].map((h) => (
                <th key={h} scope="col" className="px-5 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {by
              .filter(([g, t]) => g !== "other" || t.signedIn > 0)
              .map(([g, t]) => (
                <tr key={g} className="border-t border-[#f0e6e1]">
                  <th scope="row" className="px-5 py-2.5 text-left">
                    {g === "other" ? "Other" : `Class ${g}`}
                  </th>
                  <td className="px-5">{t.enrolled ? fmt(t.enrolled) : "–"}</td>
                  <td className="px-5">
                    {fmt(t.signedIn)}{" "}
                    <span className="text-[12px] text-[#6d5550]">
                      {t.enrolled ? pct(t.signedIn, t.enrolled) : ""}
                    </span>
                  </td>
                  <td className="px-5">{fmt(t.returned)}</td>
                  <td className="px-5">{fmt(t.s1)}</td>
                  <td className="px-5">{fmt(t.allButScholarships)}</td>
                  <td className="px-5">{fmt(t.all)}</td>
                  <td className="px-5">{fmt(t.predictor)}</td>
                  <td className="px-5">{fmt(t.quiz)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// what each list is, under its name
const LIST_NOTES = {
  none: "Class 11–12 students who haven't saved a career goal (career → exam → college): those who signed in first, then those who never did",
  built:
    "Students who saved at least one career goal (career → exam → college) in Student Corner",
};

function People({
  people,
  sap,
  sch,
  oneSchool,
  oneCounsellor,
  kind = "visit",
  choices = [],
  setKind,
  counsellorOf = () => "",
}) {
  const [all, setAll] = useState(false);
  const visitList = kind === "visit" && !sap;
  const showCounsellor =
    kind !== "visit" &&
    !oneSchool &&
    !oneCounsellor &&
    people.some((p) => counsellorOf(p.k));
  const title =
    (choices.find((c) => c[0] === kind) || [])[1] ||
    (sap ? "Students" : "Meet on a school visit");
  const LIMIT = 60;
  const list = all ? people : people.slice(0, LIMIT);
  const lastDay = (d) => {
    if (!d) return "never";
    const days = Math.round(
      (Date.now() - new Date(`${d}T12:00:00+05:30`)) / 86400e3
    );
    return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
  };
  const csv = () => {
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = [
      "Student",
      "Class",
      "School",
      "Counsellor",
      "Visits",
      "Last visit",
      "Steps done",
      "Steps",
      "Next step",
      "Saved a career goal",
      ...(visitList ? ["Reason"] : []),
    ];
    const lines = people.map((p) =>
      [
        p.name,
        p.g,
        sch(p.k).name,
        counsellorOf(p.k),
        p.visits,
        p.last || (p.visits ? "" : "Not signed in yet"),
        p.done,
        p.steps,
        p.next,
        p.did.includes("pathway") ? "Yes" : "No",
        ...(visitList ? [RULES[p.rule]?.text || ""] : []),
      ]
        .map(esc)
        .join(",")
    );
    const blob = new Blob([[head.map(esc).join(","), ...lines].join("\n")], {
      type: "text/csv",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download =
      kind === "none"
        ? "futures-no-career-goal-yet.csv"
        : kind === "built"
        ? "futures-saved-a-career-goal.csv"
        : sap
        ? "futures-sap-students.csv"
        : "futures-meet-on-a-visit.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <section className="overflow-hidden rounded-2xl border border-[#eaded8] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eaded8] px-5 py-3.5">
        <div>
          <h2 className="flex flex-wrap items-center gap-x-2 text-[17px] font-bold">
            {choices.length > 1 ? (
              <select
                aria-label="Which students to list"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value);
                  setAll(false);
                }}
                className="-ml-2 min-h-[40px] cursor-pointer rounded-lg border border-[#eaded8] bg-white py-1 pl-2 pr-8 text-[17px] font-bold text-[#3a2c28] hover:border-[#d8c6bf] focus:outline-none focus:ring-2 focus:ring-[#B52326]/30"
              >
                {choices.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            ) : (
              title
            )}
            <span className="text-sm font-normal text-[#6d5550]">
              {fmt(people.length)}
            </span>
          </h2>
          <p className="text-[13px] text-[#6d5550]">
            {LIST_NOTES[kind] ||
              (sap
                ? "Everyone in Class 11–12 at these schools, signed in or not"
                : "Students with a strong reason to talk to them in school, by school")}
          </p>
        </div>
        {people.length > 0 && (
          <button
            type="button"
            onClick={csv}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#eaded8] px-4 text-[13.5px] font-semibold text-[#8f2e31] hover:bg-[#fbeeec]"
          >
            <Download size={15} aria-hidden /> Download list
          </button>
        )}
      </div>
      {visitList && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-[#f0e6e1] px-5 py-2.5 text-[12.5px] text-[#5b4a45]">
          {Object.values(RULES).map((r) => (
            <span key={r.tag} className="inline-flex items-center gap-1.5">
              <span
                className={`rounded-full px-2 py-0.5 text-[11.5px] font-bold text-white ${r.color}`}
              >
                {r.tag}
              </span>
              {r.text}
            </span>
          ))}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-[14px]">
          <thead>
            <tr className="text-left text-[12.5px] text-[#6d5550]">
              <th scope="col" className="px-5 py-2 font-semibold">
                Student
              </th>
              {!oneSchool && (
                <th scope="col" className="px-3 py-2 font-semibold">
                  School
                </th>
              )}
              {showCounsellor && (
                <th scope="col" className="px-3 py-2 font-semibold">
                  Counsellor
                </th>
              )}
              <th scope="col" className="px-3 py-2 font-semibold">
                Visits
              </th>
              <th scope="col" className="px-3 py-2 font-semibold">
                Last visit
              </th>
              <th scope="col" className="px-3 py-2 font-semibold">
                Steps
              </th>
              <th scope="col" className="px-3 py-2 font-semibold">
                Next step on their homepage
              </th>
              {visitList && (
                <th scope="col" className="px-5 py-2 font-semibold">
                  Reason
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {list.map((p, i) => (
              <tr
                key={`${p.k}-${p.name}-${i}`}
                className="border-t border-[#f0e6e1] align-top"
              >
                <td className="px-5 py-2.5">
                  <div className="font-semibold">{p.name}</div>
                  <div className="text-[12.5px] text-[#6d5550]">
                    Class {p.g === "other" ? "–" : p.g}
                  </div>
                </td>
                {!oneSchool && <td className="px-3 py-2.5">{sch(p.k).name}</td>}
                {showCounsellor && (
                  <td className="px-3 py-2.5">{counsellorOf(p.k) || "–"}</td>
                )}
                <td className="px-3 py-2.5 tabular-nums">{p.visits}</td>
                <td className="px-3 py-2.5 text-[#5b4a45]">
                  {p.visits ? lastDay(p.last) : "Not signed in yet"}
                </td>
                <td className="px-3 py-2.5 tabular-nums">
                  {p.steps ? `${p.done} of ${p.steps}` : "–"}
                </td>
                <td className="px-3 py-2.5 text-[#3a2c28]">
                  {p.next || (p.steps ? "All done" : "–")}
                </td>
                {visitList && (
                  <td className="px-5 py-2.5">
                    {RULES[p.rule] && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11.5px] font-bold text-white ${
                          RULES[p.rule].color
                        }`}
                      >
                        {RULES[p.rule].tag}
                      </span>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {people.length > LIMIT && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="min-h-[44px] w-full border-t border-[#f0e6e1] text-sm font-semibold text-[#8f2e31] hover:bg-[#fbeeec]"
        >
          {all ? "Show fewer" : `Show all ${fmt(people.length)}`}
        </button>
      )}
      {people.length === 0 && (
        <p className="px-5 py-6 text-sm text-[#6d5550]">Nobody to list here.</p>
      )}
    </section>
  );
}

function Glossary() {
  const items = [
    [
      "Signed in",
      "Students who opened Futures from the portal at least once. The % is out of every Class 11–12 student enrolled this year in the schools shown, whether or not Futures has been introduced there.",
    ],
    [
      "Came back another day",
      "Signed in to Futures on 2 or more different days. “3+ days”: on 3 or more different days. Several sign-ins on one day count as one day.",
    ],
    [
      "Homepage steps",
      "Every student's Futures homepage shows 3–4 steps (the box called “Your plan” there) picked for their class and exam (for example: see JEE cutoffs, find backup exams, find scholarships). A step is completed when the student actually does it, not when they open it.",
    ],
    [
      "Started the steps · Steps done · All steps done",
      "Started: one or more steps completed. Done, except scholarships: every step apart from the scholarship one (scholarships matter most after the exams). Fully done: every step.",
    ],
    [
      "Tools students use",
      "Students who used each tool at least once, out of those signed in: saw college predictor results, reached the career quiz result, opened a scholarship, got backup exam results, ran a mock allotment round, opened an exam or career page.",
    ],
    [
      "Career goal",
      "What a student saved in Student Corner (“My plans” there): a career → exam → college (→ branch) they are aiming for, e.g. Doctor → NEET → AIIMS Delhi. A student can save several; the first is their first choice. Nothing to do with the homepage steps.",
    ],
    [
      "Last 7 days · Today",
      "What happened in that period: students who signed in, of them new to Futures (first sign-in ever) or coming back, and students who used a tool for the first time. Each against the period before; today against all of yesterday, so early in the day today is lower. The homepage steps are all-time only.",
    ],
    [
      "Meet on a school visit",
      "Backups: Class 12, saw college predictor results, hasn't looked at backup exams. Stuck: came 3 or more times, no homepage step done. Only students of schools you look after.",
    ],
  ];
  return (
    <section
      aria-label="What the numbers mean"
      className="grid gap-x-8 gap-y-3 rounded-2xl border border-[#eaded8] bg-white p-5 text-sm sm:grid-cols-2 lg:grid-cols-3"
    >
      {items.map(([k, v]) => (
        <div key={k}>
          <strong>{k}</strong>
          <p className="text-[#5b4a45]">{v}</p>
        </div>
      ))}
    </section>
  );
}
