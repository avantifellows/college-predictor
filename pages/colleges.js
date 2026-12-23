import StarButton from "../components/StarButton";
import React, { useEffect, useMemo, useRef, useState } from "react";
import Head from "next/head";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/router";
import { ChevronRight, Info, Search } from "lucide-react";
import { matchesQuery, plainText } from "../utils/search";
import { liveOptions } from "../utils/filterOptions";
import useUrlParams from "../utils/useUrlParams";
import BackLink from "../components/BackLink";
import {
  Dash,
  NirfCell,
  fmtSalary,
  nirfSortRank,
} from "../components/collegeShared";
import { loadColleges, slugMap, slugify } from "../utils/collegesData";
import { loadCareers } from "../components/careerShared";
import { rememberList, rememberTyped, wasTyped } from "../utils/listReturn";
import { markForward } from "../utils/navHistory";

// The app's shared react-select wrapper — searchable, so a 30-state list can be
// narrowed by typing. A native <select> only jumps on the first letter, which is
// unusable at this length.
const Dropdown = dynamic(() => import("../components/dropdown"), {
  ssr: false,
});

// The College tab: one row per college with the basics a student scans for
// (where, NIRF, salary, placed); the whole row opens that college's own page
// (/colleges/<name>) with everything else. Not a cutoff tool: that is the
// College Predictor's job.

const PAGE_SIZE = 25;
// An IIM's figure for its 2-year MBA (NIRF Management): shown greyed and
// tagged when the college has no figure for a programme joined after Class
// 12, and never used for sorting (SORTS reads c.placement only), so MBA pay
// does not lift IIMs above colleges a Class 12 student can join.
const MbaFigure = ({ children }) => (
  <span
    className="whitespace-nowrap text-[#8a7570]"
    title="For the IIM's 2-year MBA (NIRF), joined after a bachelor's degree. Not a figure for a programme you join after Class 12."
  >
    {children} <span className="text-[11px]">· MBA</span>
  </span>
);
/** One college in the list; the whole row opens its page. */
const CollegeListRow = ({ c, index, href, onOpen, starCol }) => {
  const pl = c.placement;
  const mba = pl ? null : c.mba_placement;
  return (
    <tr
      onClick={onOpen}
      className={`cursor-pointer border-b border-[#eaded8] text-xs transition hover:bg-[#fbeeec] sm:text-sm ${
        index % 2 === 0 ? "bg-[#fffdfa]" : "bg-white"
      }`}
    >
      {starCol ? (
        <td
          className="w-10 py-2 pl-2 align-top"
          onClick={(e) => e.stopPropagation()}
        >
          <StarButton
            compact
            kind="college"
            id={c.college_id}
            label={c.display_name}
            extra={{
              aishe_code: c.aishe_code,
              meta: [c.district, c.state].filter(Boolean).join(", "),
            }}
          />
        </td>
      ) : null}
      <td className="px-3 py-3 align-top">
        <Link
          href={href}
          onClick={(e) => e.stopPropagation()}
          className="font-semibold text-[#332724] hover:text-[#8f2e31]"
        >
          {c.display_name}
        </Link>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#6d5550]">
          {c.entrance_exams.map((e) => (
            <span
              key={e}
              className="rounded-full border border-[#e3d1cb] bg-white px-1.5 py-0.5"
            >
              {e}
            </span>
          ))}
          {c.ownership ? (
            <span
              className={`rounded-full px-1.5 py-0.5 font-semibold ${
                c.ownership === "Private"
                  ? "bg-[#FFB763]/20 text-[#8a5209]"
                  : "bg-[#1F9E8F]/10 text-[#166f64]"
              }`}
            >
              {c.ownership}
            </span>
          ) : null}
        </div>
      </td>
      <td className="px-3 py-3 align-top text-[#5b3a34]">
        {c.state ? (
          <>
            {c.district ? `${c.district}, ` : ""}
            {c.state}
          </>
        ) : (
          <Dash />
        )}
      </td>
      <td className="px-3 py-3 align-top tabular-nums">
        {c.nirf ? <NirfCell nirf={c.nirf} /> : <Dash />}
      </td>
      <td className="px-3 py-3 align-top tabular-nums">
        {pl?.median_salary ? (
          <span className="font-semibold text-[#332724]">
            {fmtSalary(pl.median_salary)}
          </span>
        ) : mba?.median_salary ? (
          <MbaFigure>{fmtSalary(mba.median_salary)}</MbaFigure>
        ) : (
          <Dash />
        )}
      </td>
      <td className="px-3 py-3 align-top tabular-nums">
        {pl?.percentage_with_outcome != null ? (
          `${pl.percentage_with_outcome}%`
        ) : mba?.percentage_with_outcome != null ? (
          <MbaFigure>{`${mba.percentage_with_outcome}%`}</MbaFigure>
        ) : (
          <Dash />
        )}
      </td>
      <td className="px-2 py-3 align-top text-[#b9a8a2]">
        <ChevronRight size={18} />
      </td>
    </tr>
  );
};

const SORTS = {
  nirf: {
    label: "NIRF rank",
    // band-only colleges sort at the band's top ("101-150" -> 101)
    fn: (a, b) => nirfSortRank(a) - nirfSortRank(b),
  },
  salary: {
    label: "Median salary",
    fn: (a, b) =>
      (b.placement?.median_salary ?? -1) - (a.placement?.median_salary ?? -1),
  },
  fees: {
    label: "Fees: low to high",
    fn: (a, b) => (a.fees?.annual_fee ?? 9e9) - (b.fees?.annual_fee ?? 9e9),
  },
  placed: {
    label: "% placed",
    // matches the column: the combined placed-or-higher-studies rate
    fn: (a, b) =>
      (b.placement?.percentage_with_outcome ?? -1) -
      (a.placement?.percentage_with_outcome ?? -1),
  },
  name: {
    label: "Name (A–Z)",
    fn: (a, b) => a.display_name.localeCompare(b.display_name),
  },
};

// Futures is for Class 11-12 students: a college with no programme to join
// after Class 12 (an MBA-only IIM, ug_route false) sorts after the rest,
// except A-Z, so its NIRF Management rank doesn't fill the top of the list
const sortFn = (key) =>
  key === "name"
    ? SORTS.name.fn
    : (a, b) =>
        (a.ug_route === false) - (b.ug_route === false) || SORTS[key].fn(a, b);

// Gujarat's nursing & allied colleges admit on Class 12 merit, no exam:
// a choice of its own, so the exam filter doesn't hide them all
const CLASS12 = "Class 12 marks";
// pg_exams: the after-a-degree test a card's master's admit on (GATE). Not
// a filter choice of its own, but a link in (an exam card's "Colleges
// accepting it", ?exam=GATE) lists those colleges
const admitsOn = (c, x) =>
  x === CLASS12
    ? !!c.class12_merit
    : c.entrance_exams.includes(x) || !!c.pg_exams?.includes(x);

const Colleges = () => {
  const router = useRouter();
  const [all, setAll] = useState([]);
  const [error, setError] = useState(null);
  // Filters live in the URL, so a filtered list or an opened college can be
  // shared and Back returns to it. Links in use the same keys: a career's
  // college link (/colleges?q=IIT Delhi), an exam card's "colleges accepting
  // it" (/colleges?exam=JEE Advanced), a career's college list (?career=).
  // stream = what the college teaches (Engineering / Pharmacy / …); medical
  // rows carry no discipline badge (the NEET-UG chip says it), so they get
  // their stream here. college = the opened card.
  const [params, setParam, urlReady] = useUrlParams({
    q: "",
    state: "All",
    exam: "All",
    stream: "All",
    career: "",
    sort: "nirf",
    type: "public",
    college: "",
  });
  const { q, state, exam, stream, career } = params;
  const setQ = (v) => {
    rememberTyped("/colleges", v);
    setParam("q", v);
  };
  const setState = (v) => setParam("state", v);
  const setExam = (v) => setParam("exam", v);
  const setStream = (v) => setParam("stream", v);
  const setCareer = (v) => setParam("career", v || "");
  // ?career=: colleges with a programme mapped to it, plus the colleges the
  // career itself names (careers.json college_ids), which is all some
  // careers have (Dentistry, the MBBS specialties)
  const [careerInfo, setCareerInfo] = useState(null);
  useEffect(() => {
    if (!career) return setCareerInfo(null);
    loadCareers()
      .then((all) =>
        setCareerInfo(all.find((c) => c.career_id === career) || null)
      )
      .catch(() => setCareerInfo(null));
  }, [career]);
  const careerNamed = useMemo(
    () => new Set(careerInfo?.college_ids || []),
    [careerInfo]
  );
  // public vs private, public first; government-aided counts with public
  // (government-set fees on its aided seats) and the label says so.
  // ?type=private / ?type=all; public is the default and stays off the URL.
  const type = params.type;
  const setType = (v) => setParam("type", v);
  // a link that names a college, career or exam must not land on an empty
  // list because the college is private: those arrivals start on all
  const typeChecked = useRef(false);
  useEffect(() => {
    if (!urlReady || typeChecked.current) return;
    typeChecked.current = true;
    if (router.query.type) return;
    if (q || params.college || career || exam !== "All") setType("all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlReady]);
  const streamsOf = (c) =>
    c.disciplines?.length
      ? c.disciplines
      : String(c.counselling).startsWith("MCC")
      ? ["Medicine"]
      : [];
  const sortKey = SORTS[params.sort] ? params.sort : "nirf";
  const setSortKey = (v) => setParam("sort", v);
  // Same pattern as the predictor's salary ⓘ: a positioned card, not the
  // browser's native title box (which renders late, unstyled, and turns the
  // cursor into a question mark).
  const [placedTip, setPlacedTip] = useState(null);
  const showPlacedTip = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setPlacedTip({ top: rect.bottom + 10, left: rect.right - 280 });
  };
  const hidePlacedTip = () => setPlacedTip(null);
  // the search the student ARRIVED with; typing a search that narrows to
  // one college doesn't jump to its page
  const arrivedQ = useRef(null);
  useEffect(() => {
    if (urlReady && arrivedQ.current === null) arrivedQ.current = q;
  }, [urlReady, q]);
  const [shown, setShown] = useState(PAGE_SIZE);

  useEffect(() => {
    loadColleges()
      .then(setAll)
      .catch(() => setError("Could not load the college list right now."));
  }, []);
  const slugs = useMemo(() => (all.length ? slugMap(all) : {}), [all]);
  const hrefOf = (c) => `/colleges/${slugs[c.college_id]}`;

  // The filter dropdowns offer only what can still match the other
  // filters (utils/filterOptions): with Law picked, the tests Law colleges
  // admit on (not NEET); with NEET picked, the streams NEET colleges
  // teach; a state lists only the streams and tests found there. A current
  // pick always stays listed, so it never vanishes.
  const filters = {
    state: { value: state, test: (c, v) => v === "All" || c.state === v },
    exam: { value: exam, test: (c, v) => v === "All" || admitsOn(c, v) },
    stream: {
      value: stream,
      test: (c, v) => v === "All" || streamsOf(c).includes(v),
    },
    type: {
      value: type,
      test: (c, v) =>
        v === "public"
          ? ["Public", "Government-aided"].includes(c.ownership)
          : v === "private"
          ? c.ownership === "Private"
          : true,
    },
    career: {
      value: career,
      test: (c, v) =>
        !v ||
        c.programs.list.some((p) => p.career_id === v) ||
        careerNamed.has(c.college_id),
    },
  };
  // "All", then the values found (and the current pick, even one no
  // college carries: a link in with ?exam=…), less those that match nothing
  const live = (key, found, extra = []) => {
    const pick = filters[key].value;
    const values = Array.from(new Set(found.filter(Boolean)));
    if (pick !== "All" && !extra.includes(pick) && !values.includes(pick))
      values.push(pick);
    // Public / private doesn't narrow the other lists: under the default
    // "Public or govt-aided", BITSAT and Design (private colleges only)
    // would vanish from them, and a student looking for BITSAT would think
    // the site doesn't have it. Picking one shows "Include private
    // colleges" instead.
    const notType = Object.fromEntries(
      Object.entries(filters).filter(([k]) => k !== "type")
    );
    return liveOptions(
      all,
      key === "type" ? filters : notType,
      key,
      ["All", ...values.sort(), ...extra].map((v) => ({ value: v }))
    ).map((o) => o.value);
  };
  const states = useMemo(
    () =>
      live(
        "state",
        all.map((c) => c.state)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, state, exam, stream, type, career, careerNamed]
  );
  const streams = useMemo(
    () =>
      live(
        "stream",
        all.flatMap((c) => streamsOf(c))
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, state, exam, stream, type, career, careerNamed]
  );
  const exams = useMemo(
    () =>
      live(
        "exam",
        all.flatMap((c) => c.entrance_exams),
        all.some((c) => c.class12_merit) ? [CLASS12] : []
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, state, exam, stream, type, career, careerNamed]
  );
  // public / private / all: one that would empty the list is left out
  const types = useMemo(
    () =>
      liveOptions(all, filters, "type", [
        { value: "public", label: "Public or govt-aided" },
        { value: "private", label: "Private" },
        { value: "all", label: "All colleges" },
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, state, exam, stream, type, career, careerNamed]
  );

  const filtered = useMemo(() => {
    // shared site-wide search: punctuation-blind, word by word, and aware
    // of short forms (iiser, nit trichy, srcc) — see utils/search.js
    const raw = q.trim();
    const out = all.filter((c) => {
      if (state !== "All" && c.state !== state) return false;
      if (exam !== "All" && !admitsOn(c, exam)) return false;
      if (stream !== "All" && !streamsOf(c).includes(stream)) return false;
      if (
        type === "public" &&
        !["Public", "Government-aided"].includes(c.ownership)
      )
        return false;
      if (type === "private" && c.ownership !== "Private") return false;
      if (
        career &&
        !c.programs.list.some((p) => p.career_id === career) &&
        !careerNamed.has(c.college_id)
      )
        return false;
      if (!raw) return true;
      // Search the branch list too: "who teaches Aerospace" is a real question,
      // and the branch names are the richest text we hold.
      return (
        matchesQuery(
          [
            c.display_name,
            c.state || "",
            c.district || "",
            ...c.programs.list.map((p) => p.branch),
          ],
          raw
        ) || (c.aka || []).some((n) => matchesQuery(n, raw))
      );
    });
    // a query that names a college ("iit bombay") shows only name/place
    // matches; branch text is searched only when nothing matches by name
    // ("aerospace") — otherwise a branch mentioning Bombay leaks in
    if (raw) {
      // a link from a predictor row carries the card's exact name: show
      // that card alone ("Hindu College" also matches "Hindu College of
      // Engineering", "BITS Pilani, Pilani Campus" all three campuses)
      const exact = out.filter((c) =>
        [c.display_name, ...(c.aka || [])].some(
          (n) => plainText(n) === plainText(raw)
        )
      );
      if (exact.length === 1) return exact;
      // aka: a merged card's other spellings (see merge_duplicate_cards)
      const byName = out.filter(
        (c) =>
          matchesQuery(
            [c.display_name, c.state || "", c.district || ""],
            raw
          ) || (c.aka || []).some((n) => matchesQuery(n, raw))
      );
      if (byName.length) return byName.sort(sortFn(sortKey));
    }
    return out.sort(sortFn(sortKey));
  }, [all, q, state, exam, stream, type, career, careerNamed, sortKey]);

  // A link that names one college (a predictor result, a career's college,
  // a compare header: /colleges?q=IIT Delhi) or an older ?college= link goes
  // straight to that college's page. Replace, so Back skips this hop.
  const redirected = useRef(false);
  useEffect(() => {
    if (redirected.current || !urlReady || !all.length) return;
    let target = null;
    if (params.college) {
      target = all.find(
        (c) =>
          slugs[c.college_id] === params.college ||
          slugify(c.display_name) === params.college ||
          (c.former_slugs || []).includes(params.college)
      );
    } else if (
      q &&
      q === arrivedQ.current &&
      !wasTyped("/colleges", q) &&
      filtered.length === 1
    ) {
      target = filtered[0];
    }
    if (target) {
      redirected.current = true;
      markForward(hrefOf(target));
      router.replace(hrefOf(target));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlReady, all, filtered, params.college, q]);

  // so a college page's "All colleges" comes back to this list as it is;
  // not while the list is about to forward (/colleges?q=NALSAR), or the
  // back link would point at the hop and bounce straight back
  useEffect(() => {
    if (urlReady && all.length && !redirected.current)
      rememberList("/colleges");
  }, [urlReady, router.asPath, all.length]);

  useEffect(
    () => setShown(PAGE_SIZE),
    [q, state, exam, stream, type, career, sortKey]
  );

  const th = "px-3 py-2 text-left text-xs font-semibold text-[#5b1f20]";

  return (
    <>
      <Head>
        <title>Colleges - Futures</title>
        <meta
          name="description"
          content="Engineering and medical colleges — location, NIRF rank, MBBS seats, placement outcomes, and the programs each one offers."
        />
      </Head>

      <div className="mx-auto w-full max-w-6xl px-3 py-6 sm:px-4">
        <div className="mb-3">
          {/* arrived from a career's "See … that lead here": back to it */}
          {career ? (
            <BackLink href={`/careers/${encodeURIComponent(career)}`}>
              Back
            </BackLink>
          ) : (
            <BackLink />
          )}
        </div>
        <div className="rounded-2xl border border-[#eaded8] bg-white p-4 shadow-sm sm:p-6">
          <h1 className="text-center text-2xl font-bold text-[#332724] sm:text-3xl">
            Colleges
          </h1>
          <p className="mx-auto mt-2 max-w-xl text-center text-sm leading-6 text-[#6d5550]">
            Closing ranks here are indicative and open-category. For full
            cutoffs, use the{" "}
            <Link
              href="/predictor"
              className="font-semibold text-[#8f2e31] hover:underline"
            >
              College Predictor
            </Link>
            .
          </p>
          {/* ── controls ─────────────────────────────────────────────── */}
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative sm:col-span-2">
              <Search
                size={16}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#b9a8a2]"
              />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search a college, city, or branch"
                className="w-full rounded-xl border border-[#d8c7c1] bg-white py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-[#b52326] focus:ring-2 focus:ring-[#f4d5d6]"
              />
            </div>
            <div>
              <Dropdown
                className="text-sm"
                options={states.map((v) => ({
                  value: v,
                  label: v === "All" ? "All states" : v,
                }))}
                selectedValue={state}
                onChange={(o) => setState(o ? o.value : "All")}
                hideValueWhileSearching
              />
            </div>
            {/* the shared control, not a native select — the browser's gray
                option menu doesn't belong in this palette */}
            <div className="min-w-[13rem]">
              <Dropdown
                options={Object.entries(SORTS).map(([k, v]) => ({
                  value: k,
                  label: `Sort: ${v.label}`,
                }))}
                selectedValue={sortKey}
                onChange={(o) => setSortKey(o.value)}
              />
            </div>
          </div>

          {career ? (
            <div className="mt-3">
              <button
                type="button"
                onClick={() => {
                  setCareer(null);
                }}
                className="inline-flex items-center gap-2 rounded-full bg-[#fbeeec] px-3 py-1 text-sm font-semibold text-[#8f2e31]"
              >
                Lead to {careerInfo?.name || career.replace(/-/g, " ")}{" "}
                <span aria-hidden>×</span>
              </button>
            </div>
          ) : null}
          {/* a 14-exam chip row was clutter — two dropdowns instead */}
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Dropdown
              options={types}
              selectedValue={type}
              onChange={(o) => setType(o.value)}
            />
            <Dropdown
              options={streams.map((x) => ({
                value: x,
                label: x === "All" ? "Any stream" : x,
              }))}
              selectedValue={stream}
              onChange={(o) => setStream(o.value)}
            />
            <Dropdown
              options={exams.map((x) => ({
                value: x,
                label: x === "All" ? "Any entrance test" : x,
              }))}
              selectedValue={exam}
              onChange={(o) => setExam(o.value)}
              hideValueWhileSearching
            />
          </div>

          {error ? (
            <p className="py-10 text-center text-sm text-red-600">{error}</p>
          ) : !all.length ? (
            <p className="py-10 text-center text-sm text-[#6d5550]">
              Loading colleges…
            </p>
          ) : (
            <>
              <p className="mt-4 text-sm text-[#5b3a34]">
                Showing {Math.min(shown, filtered.length)} of {filtered.length}{" "}
                {filtered.length === 1 ? "college" : "colleges"}
              </p>

              <div className="mt-2 overflow-x-auto rounded-xl border border-[#eaded8]">
                <table className="w-full min-w-[760px] border-collapse">
                  <thead className="bg-[#f8efec]">
                    <tr>
                      {/* save stars (a guest is asked to sign up) */}
                      <th className={`${th} w-10`} />
                      <th className={th}>College</th>
                      <th className={th}>Location</th>
                      <th className={th}>NIRF</th>
                      <th className={th}>Median salary</th>
                      <th className={th}>
                        <span className="inline-flex items-center gap-1.5">
                          Placed
                          <button
                            type="button"
                            onMouseEnter={showPlacedTip}
                            onMouseLeave={hidePlacedTip}
                            onFocus={showPlacedTip}
                            onBlur={hidePlacedTip}
                            className="inline-flex items-center text-[#a4837b] hover:text-[#8f2e31]"
                            aria-label="What the Placed percentage means"
                          >
                            {/* the Info glyph is already a circled i — no
                                border ring around it, or it doubles up */}
                            <Info size={14} />
                          </button>
                        </span>
                      </th>
                      <th className={th} />
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.slice(0, shown).map((c, i) => (
                      <CollegeListRow
                        key={c.college_id}
                        c={c}
                        index={i}
                        href={hrefOf(c)}
                        onOpen={() => router.push(hrefOf(c))}
                        starCol
                      />
                    ))}
                  </tbody>
                </table>
              </div>

              {shown < filtered.length ? (
                <div className="mt-4 text-center">
                  <button
                    type="button"
                    onClick={() => setShown((s) => s + PAGE_SIZE)}
                    className="rounded-full border border-[#8f2e31] px-5 py-2 text-sm font-semibold text-[#8f2e31] transition hover:bg-[#f8efec]"
                  >
                    Show {Math.min(PAGE_SIZE, filtered.length - shown)} more
                  </button>
                </div>
              ) : null}

              {filtered.length === 0 ? (
                <p className="py-10 text-center text-sm text-[#6d5550]">
                  No colleges match. Try clearing the state or entrance-test
                  filter.
                  {type === "public" ? (
                    <>
                      {" "}
                      <button
                        type="button"
                        onClick={() => setType("all")}
                        className="font-semibold text-[#8f2e31] hover:underline"
                      >
                        Include private colleges
                      </button>
                    </>
                  ) : null}
                </p>
              ) : null}

              <p className="mt-6 border-t border-[#eaded8] pt-3 text-[11px] leading-5 text-[#6d5550]">
                Sources: AISHE 2024-25 (identity) · NIRF 2025 (rank, placement)
                · NAAC (accreditation) · JoSAA 2025 (branches) · NMC 2024-25
                (medical colleges, MBBS seats) · State CET Cell 2025
                (Maharashtra colleges, MHT-CET ranks). A dash means we do not
                have that figure.
              </p>
            </>
          )}
        </div>
      </div>
      {placedTip && (
        <div
          className="pointer-events-none fixed z-50 w-72 rounded-xl border border-[#decac3] bg-white p-3 text-left text-xs font-normal leading-5 text-[#5b3a34] shadow-lg"
          style={{
            top: `${Math.max(placedTip.top, 12)}px`,
            left: `${Math.max(placedTip.left, 12)}px`,
          }}
        >
          Share of graduates who got a job or joined higher studies. Open a
          college for the split.
        </div>
      )}
    </>
  );
};

export default Colleges;
