import React, { useEffect, useMemo, useState } from "react";
import Head from "next/head";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/router";
import { Plus, X } from "lucide-react";
import { selectFilter } from "../utils/search";
import BackLink from "../components/BackLink";
import StarButton from "../components/StarButton";
import { previousPage } from "../utils/navHistory";

const Dropdown = dynamic(() => import("../components/dropdown"), {
  ssr: false,
});

// College & Course Comparison — the standalone's tool, rebuilt on hard data
// only. No priority-ranking wizard and no scores for campus culture or
// alumni pull: those would be our opinion, not data. Every row is a fact
// with a source and a year; the greener cell just marks the better NUMBER,
// the decision stays with the student.

const DATA_URL = "/data/colleges/colleges.json";
// the branch slot of a college with no course list: its college-level rows
// (NIRF, placements, fees) still compare
const WHOLE = "all";
const MAX_OPTIONS = 3;

const fmtMoney = (n) =>
  n == null
    ? null
    : n >= 100000
    ? `₹${(n / 100000).toFixed(1)} L`
    : `₹${Math.round(n / 1000)}k`;

const pct = (n) => (n == null ? null : `${n}%`);

// one comparison row: label, how to read the value, which direction wins
const ROWS = [
  {
    key: "closing",
    label: "Rank band",
    sub: (o) =>
      o.program?.rank_scale
        ? `${o.program.rank_scale}, open category`
        : o.college.counselling === "JoSAA"
        ? "JoSAA opening to closing, open category"
        : `${
            o.college.entrance_exams?.[0] || "State"
          } closing rank, open category`,
    get: (o) => o.program?.indicative_closing_rank ?? null,
    // a JoSAA rank and an MHT-CET rank are different number lines — never
    // crown a winner across them; nor an AIIMS nursing rank and an MBBS
    // seat's NEET rank, which share AIIMS cards; nor a rank on a list of
    // its own (rank_scale: Bihar's UGEAC rank) and a JEE rank
    space: (o) =>
      o.program?.rank_scale
        ? o.program.rank_scale
        : o.program?.rank_label === "AIIMS nursing"
        ? "AIIMS nursing"
        : o.college.counselling,
    fmt: (v) => v.toLocaleString("en-IN"),
    display: (o) => {
      const open = o.program?.indicative_opening_rank;
      const close = o.program?.indicative_closing_rank;
      if (close == null) return null;
      return open != null
        ? `${open.toLocaleString("en-IN")} – ${close.toLocaleString("en-IN")}`
        : close.toLocaleString("en-IN");
    },
    betterLow: true,
  },
  {
    key: "nirf",
    label: "NIRF rank",
    sub: (o) =>
      o.college.nirf?.ranking_year
        ? `${
            o.college.nirf.category === "College"
              ? "Degree colleges"
              : o.college.nirf.category || "Engineering"
          }, ${o.college.nirf.ranking_year}`
        : null,
    get: (o) => o.college.nirf?.rank ?? null,
    fmt: (v) => `#${v}`,
    // NIRF ranks only order institutes within one list (Engineering #40 vs
    // Pharmacy #40 says nothing)
    space: (o) => o.college.nirf?.category ?? null,
    betterLow: true,
  },
  {
    key: "salary",
    label: "Median package",
    sub: "whole college, not this branch (NIRF)",
    get: (o) => o.college.placement?.median_salary ?? null,
    fmt: fmtMoney,
    betterLow: false,
  },
  {
    // the house outcome metric: NIRF's placed-in-a-job alone understates
    // colleges whose students head to masters/PhD (settled on the
    // colleges tab — 'Placed or in higher studies' is the headline)
    key: "outcome",
    label: "Placed or in higher studies",
    sub: "whole college (NIRF)",
    get: (o) => o.college.placement?.percentage_with_outcome ?? null,
    fmt: pct,
    betterLow: false,
  },
  {
    key: "higher",
    label: "Went for higher studies",
    sub: "the research / masters path (NIRF)",
    // over the class's graduates, like the two rows above: "placed or in
    // higher studies" minus "placed". First-year intake is the wrong base
    // (it now includes 5-year dual-degree seats; higher studies is 4-year)
    get: (o) => {
      const p = o.college.placement;
      if (p?.percentage_with_outcome == null || p?.percentage_placed == null)
        return null;
      return Math.max(
        0,
        Math.round(p.percentage_with_outcome - p.percentage_placed)
      );
    },
    fmt: pct,
    betterLow: false,
  },
  {
    key: "fee",
    label: "Annual fee",
    sub: (o) =>
      o.college.fees?.cycle ? `institute fee, ${o.college.fees.cycle}` : null,
    get: (o) => o.college.fees?.annual_fee ?? null,
    fmt: fmtMoney,
    betterLow: true,
  },
  {
    key: "hostel",
    label: "Hostel + mess",
    sub: "per year",
    get: (o) => o.college.fees?.annual_hostel_mess ?? null,
    fmt: fmtMoney,
    betterLow: true,
  },
];

const OptionPicker = ({ idx, colleges, option, setOption, remove }) => {
  const college = colleges.find((c) => c.college_id === option.collegeId);
  // the after-Class-12 programmes; a card's M.Tech / MBA rows (postgrad)
  // only when it has nothing else. The value stays the index in the full
  // list, so saved links keep opening the same programme.
  const indexed = college
    ? college.programs.list.map((p, i) => ({ p, i }))
    : [];
  const ug = indexed.filter(({ p }) => !p.postgrad);
  const branches = !college
    ? []
    : indexed.length
    ? (ug.length ? ug : indexed).map(({ p, i }) => ({
        value: String(i),
        label: `${p.branch}${
          p.degree ? ` (${p.degree}${p.years ? `, ${p.years} yr` : ""})` : ""
        }`,
      }))
    : // no course list yet (a NIRF-only card): compare the college itself
      [{ value: WHOLE, label: "Whole college (no course list yet)" }];
  return (
    <div className="relative rounded-xl border border-[#eaded8] bg-white p-4 shadow-sm">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-black uppercase tracking-wide text-[#B52326]">
          Option {idx + 1}
        </span>
        {remove ? (
          <button
            type="button"
            onClick={remove}
            aria-label={`Remove option ${idx + 1}`}
            className="text-[#a89a94] transition hover:text-[#B52326]"
          >
            <X size={16} />
          </button>
        ) : null}
      </div>
      <Dropdown
        options={colleges.map((c) => ({
          value: c.college_id,
          label: c.display_name,
        }))}
        selectedValue={option.collegeId}
        onChange={(o) => setOption({ collegeId: o.value, branchIdx: null })}
        placeholder="Select a college…"
        hideValueWhileSearching
        filterOption={selectFilter}
      />
      <div className="mt-2">
        <Dropdown
          options={branches}
          selectedValue={option.branchIdx}
          onChange={(o) => setOption({ ...option, branchIdx: o.value })}
          placeholder={college ? "Select a branch…" : "Pick a college first"}
          isDisabled={!college}
          hideValueWhileSearching
        />
      </div>
    </div>
  );
};

// "Aerospace Engineering (4 Years, Bachelor of Technology)" -> its index in
// the college's programme list (predictor rows carry the full JoSAA string)
const slugify = (t) =>
  String(t)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const matchBranchIdx = (college, programName) => {
  const m = String(programName).match(/^(.*?)\s*\((\d+)\s*Years?,\s*(.*)\)$/);
  const base = m ? m[1].trim() : String(programName).trim();
  const years = m ? Number(m[2]) : null;
  const degree = m ? m[3].trim() : null;
  const list = college.programs.list;
  if (!list.length) return WHOLE;
  // a "Whole college" link saved before the college got its course list:
  // open its first programme instead of dropping the college
  if (base === WHOLE) return "0";
  let idx = list.findIndex(
    (p) => p.branch === base && p.years === years && p.degree === degree
  );
  if (idx < 0) idx = list.findIndex((p) => p.branch === base);
  // share links carry a slug, not the full degree string
  if (idx < 0) idx = list.findIndex((p) => slugify(p.branch) === base);
  // links minted before the nested-paren fix carry the years/degree tail in
  // the slug ("...-5-years-bachelor-and-master-of-technology-dual-degree");
  // a prefix match on the branch slug still identifies the programme
  if (idx < 0) {
    const slug = slugify(base);
    const hits = list
      .map((p, i) => ({ i, s: slugify(p.branch) }))
      .filter(({ s }) => slug === s || slug.startsWith(`${s}-`));
    // longest branch-slug wins ("computer-science-and-engineering-..." must
    // prefer CSE over a hypothetical shorter "computer-science")
    if (hits.length > 0) {
      hits.sort((a, b) => b.s.length - a.s.length);
      idx = hits[0].i;
    }
  }
  // the predictor's spelling without the card's punctuation ("Bpharm" is
  // the card's "B.Pharm")
  if (idx < 0) {
    const bare = (t) => slugify(t).replace(/-/g, "");
    idx = list.findIndex((p) => bare(p.branch) === bare(base));
  }
  return idx >= 0 ? String(idx) : null;
};

export default function Compare() {
  const router = useRouter();
  // came from predictor results: the way back keeps the student's inputs
  const [resultsPath, setResultsPath] = useState(null);
  useEffect(() => {
    // _app records where this page was opened from when the route change
    // completes, which is after this page mounts: read it then
    const check = () => {
      const from = previousPage();
      if (from && from.path.startsWith("/college_predictor"))
        setResultsPath(from.path);
    };
    const t = setTimeout(check, 0);
    router.events.on("routeChangeComplete", check);
    return () => {
      clearTimeout(t);
      router.events.off("routeChangeComplete", check);
    };
  }, [router.events]);
  const [all, setAll] = useState([]);
  const [error, setError] = useState(null);
  const [options, setOptions] = useState([
    { collegeId: null, branchIdx: null },
    { collegeId: null, branchIdx: null },
  ]);

  useEffect(() => {
    fetch(DATA_URL)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      // every college: a row with nothing to show reads "—", and each row's
      // `space` keeps a winner from being crowned across number lines (a
      // JoSAA rank vs a NEET rank, NIRF Engineering vs NIRF Medical), so a
      // DU college (CUET scores, no ranks) or a medical one still compares
      // on NIRF, placements and fees
      .then((rows) => setAll(rows))
      .catch(() => setError("Could not load colleges right now."));
  }, []);

  // arriving from predictor results: /compare?o=U-0306~<program>|U-0301~<program>
  useEffect(() => {
    if (!router.isReady || !router.query.o || all.length === 0) return;
    const parsed = String(router.query.o)
      .split(/[|,]/)
      .slice(0, MAX_OPTIONS)
      .map((part) => {
        const [cid, ...rest] = part.split("~");
        let college = all.find((c) => c.college_id === cid);
        if (!college && cid === "n" && rest.length >= 2) {
          // n~<college slug>~<branch slug>
          const [cslug, ...bslug] = rest;
          // aka: a merged card's other spellings (the predictor row's name)
          college = all.find((c) =>
            [c.display_name, ...(c.aka || [])].some((n) => slugify(n) === cslug)
          );
          if (!college) return null;
          return {
            collegeId: college.college_id,
            branchIdx: matchBranchIdx(college, bslug.join("~")),
          };
        }
        if (!college) return null;
        return {
          collegeId: cid,
          branchIdx: matchBranchIdx(college, rest.join("~")),
        };
      })
      .filter((o) => o && o.branchIdx != null);
    if (parsed.length >= 2) setOptions(parsed);
  }, [router.isReady, router.query.o, all]);

  const picked = useMemo(
    () =>
      options
        .map((o) => {
          const college = all.find((c) => c.college_id === o.collegeId);
          if (!college || o.branchIdx == null) return null;
          return {
            college,
            program: college.programs.list[Number(o.branchIdx)],
          };
        })
        .filter(Boolean),
    [all, options]
  );

  const ready = picked.length >= 2;

  // the comparison on screen is the link: same ?o= format the predictor's
  // compare button builds, so it can be shared or come back with Back
  useEffect(() => {
    if (!router.isReady || !ready) return;
    // only complete slots; a half-filled third one stays off the link
    const tokens = options.map((o) => {
      const college = all.find((c) => c.college_id === o.collegeId);
      if (!college || o.branchIdx == null) return undefined;
      if (o.branchIdx === WHOLE) return `${o.collegeId}~${WHOLE}`;
      const p = college.programs.list[Number(o.branchIdx)];
      // the short slug unless it would reopen a different programme
      const slug = slugify(p.branch);
      if (matchBranchIdx(college, slug) === String(o.branchIdx))
        return `${o.collegeId}~${slug}`;
      const full = `${p.branch} (${p.years} Years, ${p.degree})`;
      if (matchBranchIdx(college, full) === String(o.branchIdx))
        return `${o.collegeId}~${full}`;
      return null;
    });
    if (tokens.some((t) => t === null)) return;
    const o = tokens.filter(Boolean).join("|");
    if (String(router.query.o || "") === o) return;
    // built by hand so ~ and | stay readable instead of %7E / %7C
    const readable = encodeURIComponent(o)
      .replace(/%7C/gi, "|")
      .replace(/%7E/gi, "~")
      .replace(/%20/g, "+");
    router.replace(`/compare?o=${readable}`, undefined, {
      shallow: true,
      scroll: false,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options, all, ready, router.isReady]);

  // every cell holding the best value highlights — two options that tie
  // and jointly beat a third both deserve the mark. Only a row where all
  // values are equal (or fewer than two exist) says nothing.
  const bestSet = (row) => {
    const vals = picked.map((o) => row.get(o));
    const nums = vals.filter((v) => v != null);
    if (nums.length < 2 || nums.every((v) => v === nums[0])) return new Set();
    if (row.space) {
      // mixed number lines (JoSAA vs MHT-CET rank, Engineering vs Pharmacy
      // NIRF): show the numbers, crown nobody
      const spaces = new Set(
        picked
          .map((o, i) => (vals[i] == null ? null : row.space(o)))
          .filter(Boolean)
      );
      if (spaces.size > 1) return new Set();
    }
    const best = row.betterLow ? Math.min(...nums) : Math.max(...nums);
    return new Set(
      vals.map((v, i) => (v === best ? i : -1)).filter((i) => i >= 0)
    );
  };

  return (
    <>
      <Head>
        <title>Compare Colleges - Futures</title>
        <meta
          name="description"
          content="Compare college and branch combinations side by side: closing ranks, NIRF rank, fees, placements and the higher-studies path."
        />
      </Head>
      <div className="min-h-screen px-3 py-6 sm:px-6">
        <div className="mx-auto mb-3 max-w-6xl">
          {resultsPath ? (
            <BackLink href={resultsPath}>My predictor results</BackLink>
          ) : (
            <BackLink />
          )}
        </div>
        <div className="mx-auto max-w-6xl rounded-2xl border border-[#eee1d7] bg-white p-4 shadow-sm sm:p-8">
          <h1 className="text-center text-3xl font-bold text-[#332724]">
            College &amp; Course Comparison
          </h1>
          <p className="mt-2 text-center text-sm text-[#6d5550]">
            Pick your college and branch options, and see them side by side.
          </p>

          {error ? (
            <p className="py-10 text-center text-sm text-[#8f2e31]">{error}</p>
          ) : all.length === 0 ? (
            <p className="py-10 text-center text-sm text-[#6d5550]">
              Loading colleges…
            </p>
          ) : (
            <>
              <div className="mt-6 grid gap-4 md:grid-cols-3">
                {options.map((o, i) => (
                  <OptionPicker
                    key={i}
                    idx={i}
                    colleges={all}
                    option={o}
                    setOption={(next) =>
                      setOptions(options.map((x, j) => (j === i ? next : x)))
                    }
                    remove={
                      options.length > 2
                        ? () => setOptions(options.filter((_, j) => j !== i))
                        : null
                    }
                  />
                ))}
                {options.length < MAX_OPTIONS ? (
                  <button
                    type="button"
                    onClick={() =>
                      setOptions([
                        ...options,
                        { collegeId: null, branchIdx: null },
                      ])
                    }
                    className="flex min-h-[10rem] items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#e0cdc6] text-sm font-semibold text-[#7a635d] transition hover:border-[#B52326]/50 hover:text-[#B52326]"
                  >
                    <Plus size={16} /> Add a third option
                  </button>
                ) : null}
              </div>

              {ready ? (
                <>
                  <div className="mt-8 overflow-hidden rounded-xl border border-[#eaded8]">
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[560px] border-collapse text-sm">
                        <thead>
                          <tr className="border-b-2 border-[#e3d1cb] bg-[#f8efec] text-left">
                            <th className="w-[26%] px-3 py-2.5" />
                            {picked.map((o, i) => (
                              <th key={i} className="px-3 py-2.5 align-top">
                                <div className="font-bold text-[#2f2320]">
                                  {o.college.display_name}
                                </div>
                                <div className="mt-0.5 text-xs font-semibold text-[#8f2e31]">
                                  {o.program?.branch || "Whole college"}
                                </div>
                                <div className="mt-0.5 text-[11px] font-normal text-[#7a635d]">
                                  {[o.college.district, o.college.state]
                                    .filter(Boolean)
                                    .join(", ")}
                                  {o.college.ownership
                                    ? ` · ${o.college.ownership}`
                                    : ""}
                                </div>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {ROWS.map((row) => {
                            const win = bestSet(row);
                            // a row's note can differ per option (SRCC's NIRF
                            // rank is in the College list, NLU Delhi's in Law):
                            // then each cell carries its own note
                            const subs = picked.map((o) =>
                              typeof row.sub === "function"
                                ? row.sub(o)
                                : row.sub
                            );
                            const vals = picked.map((o) => row.get(o));
                            // only the options with a value decide (an all-blank
                            // row keeps the first option's note)
                            const noted = subs.filter(
                              (x, k) => vals[k] != null
                            );
                            const shared = noted.every((x) => x === noted[0]);
                            const note = noted.length ? noted[0] : subs[0];
                            return (
                              <tr
                                key={row.key}
                                className="border-b border-[#eaded8]"
                              >
                                <td className="px-3 py-3 align-top">
                                  <div className="font-semibold text-[#2f2320]">
                                    {row.label}
                                  </div>
                                  <div className="text-[11px] leading-4 text-[#a89a94]">
                                    {shared ? note : "differs by option"}
                                  </div>
                                </td>
                                {picked.map((o, i) => {
                                  const v = vals[i];
                                  return (
                                    <td
                                      key={i}
                                      className={`px-3 py-3 align-top tabular-nums ${
                                        win.has(i)
                                          ? "bg-[#fbeeec] font-bold text-[#8f2e31]"
                                          : "text-[#2f2320]"
                                      }`}
                                    >
                                      {v == null ? (
                                        <span className="text-[#b9a8a2]">
                                          —
                                        </span>
                                      ) : row.display ? (
                                        row.display(o)
                                      ) : (
                                        row.fmt(v)
                                      )}
                                      {!shared && v != null && subs[i] ? (
                                        <div className="text-[11px] font-normal leading-4 text-[#a89a94]">
                                          {subs[i]}
                                        </div>
                                      ) : null}
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                          })}
                          <tr>
                            <td className="px-3 py-3" />
                            {picked.map((o, i) => (
                              <td key={i} className="px-3 py-3">
                                <div className="flex flex-wrap items-center gap-3">
                                  <StarButton
                                    kind="college"
                                    id={o.college.college_id}
                                    label={o.college.display_name}
                                    extra={{
                                      meta: [
                                        o.college.district,
                                        o.college.state,
                                      ]
                                        .filter(Boolean)
                                        .join(", "),
                                    }}
                                  />
                                  <Link
                                    href={`/colleges?q=${encodeURIComponent(
                                      o.college.display_name
                                    )}`}
                                    className="text-xs text-[#8f2e31] underline hover:text-[#B52326]"
                                  >
                                    Full college details
                                  </Link>
                                </div>
                              </td>
                            ))}
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <p className="mt-3 text-xs leading-5 text-[#9b8a82]">
                    Highlighted cells have the better number. Based on NIRF data
                    and each college&apos;s own fee circular.
                  </p>
                  {/* what next: save the ones you like, or go back for more */}
                  <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-[#eaded8] bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-sm text-[#5c4a45]">
                      Liked one? Save it with the star, then look for more.
                    </p>
                    <Link
                      href={resultsPath || "/predictor"}
                      className="inline-flex shrink-0 items-center justify-center rounded-[10px] bg-[#B52326] px-4 py-2.5 text-sm font-black text-white transition hover:bg-[#9E1F22]"
                    >
                      {resultsPath
                        ? "Back to my results"
                        : "Find colleges for my rank"}
                    </Link>
                  </div>
                </>
              ) : (
                <p className="mt-8 text-center text-sm text-[#6d5550]">
                  Pick a college and branch for at least two options to see the
                  comparison.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
