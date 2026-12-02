import React, { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { josaaPaperOf } from "../examConfig";
import { categoryRankToMarks } from "../utils/jeeMainModel";
import { ADV_MAX_MARKS, advRankToMarks } from "../utils/jeeAdvMarks";
import { matchesCollege, shortCollegeName } from "../utils/collegeSearch";

const Dropdown = dynamic(() => import("./dropdown"), { ssr: false });

// "Cutoff for a specific college" (JoSAA): pick a college,
// then one of its branches, and see what it closed at for THIS student —
// the category rank, and the marks that reach it (the marks -> rank
// estimate run backwards: utils/jeeMainModel for JEE Main, utils/jeeAdvMarks
// for JEE Advanced).
//
// Rows come from the predictor's own full cutoff list (/api/exam-result
// view=full), so category, gender pool and home-state quota are already the
// student's. Where several seats of one branch are open to them (a girl's
// gender-neutral and female-only pools, AI and home-state quotas), the
// loosest closing rank is the one to beat.

const parseRank = (v) => {
  const s = String(v ?? "").trim();
  const n = parseInt(s.replace(/[^0-9]/g, ""), 10);
  return Number.isFinite(n) && n > 0
    ? { n, prep: s.toUpperCase().endsWith("P") }
    : null;
};

const fmt = (n) => Number(n).toLocaleString("en-IN");

// JEE Main marks for a rank move from shift to shift (99 percentile took
// ~148-203 across the 2025 shifts), so the JEE Main score is a range: the
// estimate to 10 above it, never past 300. Near the top the curve saturates
// (every rank of ~150 or better reads 300/300, where 2025's toppers scored
// ~270-285), so an estimate of 270 or more is shown as "270+".
const MAIN_RANGE = 10;
const MAIN_TOP = 270;
const MAIN_MAX = 300;

// some programme names carry stray spaces ("( Artificial Intelligence"),
// which sort them above their siblings: tidy them for the label and sort
const tidyName = (name) =>
  String(name)
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\s{2,}/g, " ")
    .trim();

// the results table's college search (utils/collegeSearch: aliases, even
// half-typed ones like "iit kg" or "mnn", short names like "NIT Trichy",
// and typos), plus the state, so "nit odisha" finds Rourkela
const collegeFilter = (option, input) =>
  matchesCollege(`${option.label} ${option.data?.keywords ?? ""}`, input) ||
  (!!option.data?.short && matchesCollege(option.data.short, input));

const JosaaTargetCutoff = ({ formData, labelClass }) => {
  const { category, gender, program, homeState, qualifiedJeeAdv } = formData;
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [collegeId, setCollegeId] = useState("");
  const [branch, setBranch] = useState("");

  const queryString = new URLSearchParams({
    exam: "JoSAA",
    view: "full",
    category,
    gender,
    program,
    homeState,
    qualifiedJeeAdv,
  }).toString();

  useEffect(() => {
    let live = true;
    setRows(null);
    setError("");
    fetch(`/api/exam-result?${queryString}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data) => {
        if (!live) return;
        // IIT seats only for students who qualified JEE Advanced
        setRows(
          (Array.isArray(data) ? data : []).filter(
            (r) => qualifiedJeeAdv === "Yes" || r.Exam !== "JEE Advanced"
          )
        );
      })
      .catch(() => live && setError("Couldn't load the cutoffs right now."));
    return () => {
      live = false;
    };
  }, [queryString, qualifiedJeeAdv]);

  // a new profile can drop the chosen college or branch from the list
  useEffect(() => {
    setCollegeId("");
    setBranch("");
  }, [queryString]);

  const collegeOptions = useMemo(() => {
    const byId = new Map();
    for (const r of rows || []) {
      if (!byId.has(r["College ID"]))
        // the state too, so "nit odisha" finds Rourkela
        byId.set(r["College ID"], {
          value: r["College ID"],
          label: r.Institute,
          keywords: r.State || "",
          short: shortCollegeName(r.Institute),
        });
    }
    return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [rows]);

  const branchOptions = useMemo(() => {
    const names = new Set(
      (rows || [])
        .filter((r) => r["College ID"] === collegeId)
        .map((r) => r["Academic Program Name"])
    );
    return [...names]
      .map((b) => ({ value: b, label: tidyName(b) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [rows, collegeId]);

  const result = useMemo(() => {
    if (!collegeId || !branch) return null;
    const seats = (rows || [])
      .filter(
        (r) =>
          r["College ID"] === collegeId && r["Academic Program Name"] === branch
      )
      .map((r) => ({ row: r, rank: parseRank(r["Closing Rank"]) }))
      .filter((s) => s.rank);
    if (!seats.length) return null;
    const best = seats.reduce((a, b) => (b.rank.n > a.rank.n ? b : a));
    const exam = best.row.Exam === "JEE Advanced" ? "JEE Advanced" : "JEE Main";
    const paper = josaaPaperOf(program);
    let score = null;
    let scoreNote = "";
    if (best.rank.prep) {
      scoreNote = "Preparatory-course ranks have no marks estimate.";
    } else if (exam === "JEE Main" && paper) {
      scoreNote = `This seat is filled on the JEE Main Paper ${paper} rank, which has no marks estimate.`;
    } else {
      const est =
        exam === "JEE Advanced"
          ? advRankToMarks(category, best.rank.n)
          : categoryRankToMarks(category, best.rank.n);
      if (est && exam === "JEE Advanced") score = `~${est.marks}`;
      else if (est)
        score =
          est.marks >= MAIN_TOP
            ? `${MAIN_TOP}+`
            : `${est.marks}–${Math.min(est.marks + MAIN_RANGE, MAIN_MAX)}`;
      else
        scoreNote = /pwd/i.test(category)
          ? "Marks estimates aren't available for PwD categories."
          : "This rank is past the range the marks estimate covers.";
    }
    return {
      exam,
      rank: best.rank,
      score,
      scoreNote,
      maxMarks: exam === "JEE Advanced" ? ADV_MAX_MARKS : MAIN_MAX,
      female: best.row.Gender === "Female-only (including Supernumerary)",
      quota: best.row.Quota,
    };
  }, [rows, collegeId, branch, category, program]);

  const quotaLabel = { AI: "All India", HS: "Home State", OS: "Out of State" };

  return (
    <div className="flex flex-col gap-4 text-left">
      <div className="grid w-full grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelClass}>Select college</label>
          <Dropdown
            key={`college-${queryString}`}
            options={collegeOptions}
            onChange={(o) => {
              setCollegeId(o.value);
              setBranch("");
            }}
            selectedValue={collegeId}
            placeholder={rows ? "Type to search…" : "Loading…"}
            isDisabled={!rows}
            hideValueWhileSearching
            filterOption={collegeFilter}
            className="w-full"
          />
        </div>
        <div>
          <label className={labelClass}>Select branch</label>
          <Dropdown
            key={`branch-${collegeId}`}
            options={branchOptions}
            onChange={(o) => setBranch(o.value)}
            selectedValue={branch}
            placeholder={collegeId ? "Select…" : "Choose a college first"}
            isDisabled={!collegeId}
            hideValueWhileSearching
            className="w-full"
          />
        </div>
      </div>

      {error && <p className="text-sm text-[#8f2e31]">{error}</p>}

      {result && (
        <div className="rounded-2xl border border-[#eaded8] bg-[#fffdfa] p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-[#eaded8] bg-white p-4">
              <p className="text-xs font-bold uppercase tracking-[0.06em] text-[#7a6159]">
                {result.exam} score needed
              </p>
              {result.score !== null ? (
                <p className="mt-1 font-['Lato',sans-serif] text-[32px] font-black leading-tight text-[#B52326]">
                  {result.score}
                  <span className="text-lg font-bold text-[#7a6159]">
                    {" "}
                    / {result.maxMarks}
                  </span>
                </p>
              ) : (
                <p className="mt-2 text-sm text-[#6d5550]">
                  {result.scoreNote}
                </p>
              )}
            </div>
            <div className="rounded-xl border border-[#eaded8] bg-white p-4">
              <p className="text-xs font-bold uppercase tracking-[0.06em] text-[#7a6159]">
                {result.exam} {category} rank needed
              </p>
              <p className="mt-1 font-['Lato',sans-serif] text-[32px] font-black leading-tight text-[#2f2320]">
                {fmt(result.rank.n)}
                {result.rank.prep ? "P" : ""}
              </p>
            </div>
          </div>
          <p className="mt-3 text-xs leading-5 text-[#6d5550]">
            The rank is last year&apos;s JoSAA closing rank for your category
            {result.female ? ", female-only seats" : ""}
            {quotaLabel[result.quota]
              ? `, ${quotaLabel[result.quota]} quota`
              : ""}
            . The score is our estimate of the marks that reached that rank —
            treat it as a guide, since cutoffs move every year.
            {result.exam === "JEE Main" &&
              result.score !== null &&
              " JEE Main marks for the same rank vary with how hard your shift's paper is, so it's shown as a range."}
          </p>
        </div>
      )}

      {collegeId && branch && !result && rows && (
        <p className="text-sm text-[#6d5550]">
          No closing rank is published for this branch for your category.
        </p>
      )}
    </div>
  );
};

export default JosaaTargetCutoff;
