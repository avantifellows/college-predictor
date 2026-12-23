import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  Download,
  Info,
  SlidersHorizontal,
  X,
} from "lucide-react";
import PropTypes from "prop-types";
import examConfigs from "../examConfig";
import CoachMarks from "./CoachMarks";
import StarButton from "./StarButton";
import ChoiceBuilder from "./ChoiceBuilder";
import OrderNote from "./OrderNote";
import {
  BRANCH_FAMILIES,
  INTERESTS,
  PRIORITIES,
  WORKPLACES,
  buildOrder,
  compareKeys,
} from "../utils/choiceScore";
import { collegeFilterOption, shortCollegeName } from "../utils/collegeSearch";
import { dataSourceLine } from "../utils/dataSource";
import { liveOptions } from "../utils/filterOptions";
import Dropdown from "./dropdown";
import { fmtSalary } from "./collegeShared";

// Define fields for the expanded view
const expandedFields = {
  // TGEAPCET - Telangana Engineering, Agriculture and Pharmacy Common Entrance Test
  // year_of_establish and tuition_fee were dropped with the move to the 2025
  // source — the Convener's Last Rank Statement carries neither column, so
  // both rendered as "N/A" on every row. category_key is shown instead because
  // it is the real seat code (OC_BOYS / SC_II_GIRLS), which is what a student
  // sees on the allotment order.
  TGEAPCET: [
    { key: "inst_code", label: "Institute Code" },
    { key: "place", label: "Location" },
    { key: "dist_code", label: "District" },
    { key: "co_ed", label: "Co-Ed / Girls" },
    { key: "branch_name", label: "Branch Name" },
    { key: "category_key", label: "Seat Code" },
    { key: "college_type", label: "Institute Type" },
    { key: "affiliated_to", label: "Affiliated University" },
    { key: "Year", label: "Data Year" },
  ],
  // JoSAA / JEE Main / JEE Advanced
  JoSAA: [
    { key: "Opening Rank", label: "Opening Rank" },
    { key: "Closing Rank", label: "Closing Rank" },
    { key: "State", label: "State" },
    { key: "College Type", label: "College Type" },
    { key: "Management Type", label: "Management Type" },
    {
      key: "Median Salary",
      label: "Median Salary",
      format: (value) => fmtSalary(value) || "N/A",
    },
    {
      key: "Placed %",
      label: "Placed",
      format: (value) => (value != null ? `${value}%` : "N/A"),
    },
  ],
  "JEE Main-JOSAA": [
    { key: "Opening Rank", label: "Opening Rank" },
    { key: "Closing Rank", label: "Closing Rank" },
    { key: "State", label: "State" },
    { key: "College Type", label: "College Type" },
    { key: "Management Type", label: "Management Type" },
    {
      key: "Median Salary",
      label: "Median Salary",
      format: (value) => fmtSalary(value) || "N/A",
    },
    {
      key: "Placed %",
      label: "Placed",
      format: (value) => (value != null ? `${value}%` : "N/A"),
    },
  ],
  // JAC Delhi (latest year; JEE Main CRL ranks, loosest over the rounds)
  "JEE Main-JAC": [
    { key: "Year", label: "Data Year" },
    { key: "quota_label", label: "Seats" },
    { key: "Category", label: "Category" },
    { key: "Sub Category", label: "Seat pool" },
    { key: "Defence Priority", label: "Defence priority (last admitted)" },
    { key: "Round", label: "Round" },
  ],
  "JEE Advanced": [
    { key: "Opening Rank", label: "Opening Rank" },
    { key: "Closing Rank", label: "Closing Rank" },
    { key: "State", label: "State" },
    { key: "College Type", label: "College Type" },
    { key: "Management Type", label: "Management Type" },
    {
      key: "Median Salary",
      label: "Median Salary",
      format: (value) => fmtSalary(value) || "N/A",
    },
    {
      key: "Placed %",
      label: "Placed",
      format: (value) => (value != null ? `${value}%` : "N/A"),
    },
  ],
  // Default fallback
  DEFAULT: [
    { key: "Opening Rank", label: "Opening Rank" },
    { key: "Closing Rank", label: "Closing Rank" },
    { key: "State", label: "State" },
    { key: "College Type", label: "College Type" },
    { key: "Management Type", label: "Management Type" },
    {
      key: "Median Salary",
      label: "Median Salary",
      format: (value) => fmtSalary(value) || "N/A",
    },
    {
      key: "Placed %",
      label: "Placed",
      format: (value) => (value != null ? `${value}%` : "N/A"),
    },
  ],
  // GUJCET - Gujarat Common Entrance Test
  GUJCET: [
    { key: "AISHE Code", label: "AISHE Code" },
    { key: "District", label: "District" },
    { key: "Course", label: "Course" },
    { key: "Type of College", label: "Type of College" },
    {
      key: "Median Salary",
      label: "Median Salary",
      format: (value) =>
        value ? `₹${Number(value).toLocaleString("en-IN")}` : "N/A",
    },
    {
      key: "Avg Placement",
      label: "Average Placement %",
      format: (value) => (value ? `${value}%` : "N/A"),
    },
    { key: "Total Seats", label: "Total Seats" },
    {
      key: "Course Fees (per year)",
      label: "Course Fees (per year)",
      format: (value) =>
        value ? `₹${Number(value).toLocaleString("en-IN")}` : "N/A",
    },
  ],
  // KCET - Karnataka Common Entrance Test
  KCET: [
    // Data Year is per-ROW: every stream is 2025 Third Round now, but a stream
    // left on an older year must show it, never be inferred (the GUJCET
    // two-streams-two-years lesson).
    { key: "Year", label: "Data Year" },
    { key: "Course Type", label: "Course Type" },
    { key: "Pool", label: "Seat Pool" },
    { key: "Language", label: "Language" },
    { key: "Rural/Urban", label: "Region" },
    { key: "Closing Rank", label: "Closing Rank" },
  ],
  // OJEE - Odisha B.Tech (2025; ranks are JEE Main ranks)
  OJEE: [
    { key: "Year", label: "Data Year" },
    { key: "Quota", label: "Quota" },
    { key: "Seat Type", label: "Seat Pool" },
    { key: "Category", label: "Category" },
    { key: "Opening Rank", label: "Opening Rank (JEE Main)" },
  ],
  // JAC Chandigarh (2026; JEE Main ranks, loosest of Rounds 1-3 + Special)
  "JAC Chandigarh": [
    { key: "Year", label: "Data Year" },
    { key: "Quota", label: "Quota" },
    { key: "Category", label: "Category" },
    { key: "Round", label: "Round" },
    { key: "Opening Rank", label: "Opening Rank (JEE Main)" },
  ],
  // HBTU (2026; JEE Main CRL ranks, loosest over the rounds)
  HBTU: [
    { key: "Year", label: "Data Year" },
    { key: "Quota", label: "Quota" },
    { key: "Category", label: "Category" },
    { key: "Sub Category", label: "Special quota" },
    { key: "Round", label: "Round" },
    { key: "Opening Rank", label: "Opening Rank (JEE Main)" },
  ],
  // GGSIPU (latest year; JEE Main CRL ranks, loosest over the rounds)
  GGSIPU: [
    { key: "Year", label: "Data Year" },
    { key: "Institute Type", label: "Institute Type" },
    { key: "quota_label", label: "Seats" },
    { key: "Category", label: "Category" },
    { key: "Sub Category", label: "Special quota" },
    { key: "Category Code", label: "GGSIPU category code" },
    { key: "Round", label: "Round" },
    { key: "Opening Rank", label: "Opening Rank (JEE Main)" },
  ],
  // CSAB-NEUT (latest year; JEE Main CRL ranks, loosest over the rounds)
  "CSAB-NEUT": [
    { key: "Year", label: "Data Year" },
    { key: "State", label: "College's State" },
    { key: "Home State", label: "Seats for students of" },
    { key: "Category", label: "Category" },
    { key: "Seat Gender", label: "Seat Gender" },
    { key: "Round", label: "Round" },
    { key: "opening_rank", label: "Opening Rank (JEE Main)" },
  ],
  // MP DTE (latest year; JEE Main CRL ranks, loosest over three rounds)
  "MP DTE": [
    { key: "Year", label: "Data Year" },
    { key: "Institute Type", label: "Institute Type" },
    { key: "Quota", label: "Seats" },
    { key: "Seat Code", label: "DTE seat code" },
    { key: "Round", label: "Round" },
    { key: "Opening Rank", label: "Opening Rank (JEE Main)" },
  ],
  // Bihar UGEAC (latest year; UGEAC ranks, loosest over the regular rounds)
  "Bihar UGEAC": [
    { key: "Year", label: "Data Year" },
    { key: "District", label: "District" },
    { key: "rank_list_label", label: "Rank used" },
    { key: "Round", label: "Rounds" },
    { key: "Opening Rank", label: "Opening Rank (UGEAC)" },
  ],
  // UPTAC (2026; JEE Main ranks, loosest over the rounds open to you)
  UPTAC: [
    { key: "Year", label: "Data Year" },
    { key: "Category", label: "Category" },
    { key: "Sub Category", label: "Quota" },
    { key: "Round", label: "Round" },
    { key: "Opening Rank", label: "Opening Rank (JEE Main)" },
  ],
  // CCMT (M.Tech after B.Tech; GATE scores, lowest over the six rounds)
  CCMT: [
    { key: "Branch", label: "Branch" },
    { key: "Degree", label: "Degree" },
    { key: "round1_score", label: "Round 1 closing (GATE score)" },
    { key: "Previous Year", label: "Last year's closing (GATE score)" },
    { key: "Institute Type", label: "Institute type" },
    { key: "Year", label: "Data Year" },
  ],
  // BITSAT (latest year; one cut-off per campus and programme)
  BITSAT: [
    { key: "Previous Years", label: "Earlier years (of 390)" },
    { key: "Year", label: "Data Year" },
  ],
  // CUET - DU and BHU (2025; each course's own CUET score, lowest over rounds)
  CUET: [
    { key: "Papers Counted", label: "Papers counted" },
    { key: "Out Of", label: "Out of" },
    { key: "University", label: "University" },
    { key: "Category", label: "Category" },
    { key: "Round", label: "Round" },
    { key: "Year", label: "Data Year" },
  ],
  // ICAR-UG (2025; CUET marks, three subjects of 750, lowest over rounds)
  "ICAR-UG": [
    { key: "Year", label: "Data Year" },
    { key: "Category", label: "Category" },
    { key: "Round", label: "Round" },
  ],
  // AIIMS B.Sc. Nursing (2025; entrance overall ranks, loosest of 2 rounds)
  "AIIMS Nursing": [
    { key: "Year", label: "Data Year" },
    { key: "Round", label: "Round" },
    { key: "Opening Rank", label: "Opening Rank" },
  ],
  // IISER (2025; IAT overall ranks, loosest of 9 rounds)
  IAT: [
    { key: "Year", label: "Data Year" },
    { key: "Category", label: "Category" },
    { key: "Round", label: "Round" },
  ],
  // Gujarat ACPMEC (2025-26; final round / final list)
  "ACPMEC Nursing": [
    { key: "Year", label: "Data Year" },
    { key: "District", label: "District" },
    { key: "Category", label: "Category" },
  ],
  "ACPMEC AYUSH": [
    { key: "Year", label: "Data Year" },
    { key: "District", label: "District" },
    { key: "Category", label: "Category" },
    { key: "Closing NEET Rank", label: "Closing NEET Rank" },
  ],
  // AP EAPCET - Andhra Pradesh (2025 consolidated)
  "AP EAPCET": [
    { key: "Year", label: "Data Year" },
    { key: "College Code", label: "APSCHE College Code" },
    { key: "Branch Code", label: "Branch Code" },
    { key: "District", label: "District" },
    { key: "Region", label: "Region" },
    { key: "Category", label: "Category" },
    { key: "Gender", label: "Seat Pool" },
  ],
  // CLAT - NLU law admissions (2026, final allotment list)
  CLAT: [
    { key: "Year", label: "Data Year" },
    { key: "List", label: "Closed In" },
    { key: "Domicile State", label: "State Quota" },
    { key: "Seats", label: "Seats" },
    { key: "Category Rank Cutoff", label: "Closing Category Rank" },
  ],
  // KEAM - Kerala (2026 live cycle)
  KEAM: [
    { key: "Year", label: "Data Year" },
    { key: "Phase", label: "Closed In" },
    { key: "College Code", label: "CEE College Code" },
    { key: "Category", label: "Category" },
  ],
  // WBJEE - West Bengal Joint Entrance Examination (2026 live cycle)
  WBJEE: [
    { key: "Year", label: "Data Year" },
    { key: "Round", label: "Closed In" },
    { key: "Quota", label: "Quota" },
    { key: "College Type", label: "College Type" },
    { key: "Opening Rank", label: "Opening Rank (GMR)" },
  ],
  // WBJEEB's seats filled on JEE Main ranks (all All India / Open)
  "WBJEE JEE Main": [
    { key: "Year", label: "Data Year" },
    { key: "Round", label: "Closed In" },
    { key: "College Type", label: "College Type" },
    { key: "Opening Rank", label: "Opening Rank (JEE Main)" },
  ],
  // TNEA - Tamil Nadu Engineering Admissions
  TNEA: [
    { key: "Institute ID", label: "TNEA College Code" },
    { key: "Branch", label: "Branch (as published)" },
    { key: "District", label: "District" },
    { key: "College Type", label: "College Type" },
    { key: "Cutoff Marks", label: "Cutoff Marks (/200)" },
    { key: "State Rank", label: "State Merit Rank" },
    // (SS) = Self-Supporting section: a costlier self-financed stream INSIDE a
    // govt/aided college — same seat-vs-college distinction as NEET.
    { key: "Self Supporting", label: "Self-Supporting (SS)" },
  ],
  // MHT CET - Maharashtra Common Entrance Test
  "MHT CET": [
    { key: "Category_Key", label: "Seat Type (CET code)" },
    { key: "Category", label: "Category Group" },
    { key: "Gender", label: "Gender" },
    { key: "Defense", label: "Defense Quota" },
    { key: "PWD", label: "PWD Status" },
    { key: "Quota", label: "Quota Pool" },
    { key: "Home University", label: "Home University" },
    { key: "Closing Rank", label: "Closing Rank" },
    // N/A for B.Arch / B.Design (other exams) and a few TFWS cells. On All
    // India seats it is the JEE Main, NEET or MHT CET percentile of the last
    // student admitted, so the exam is named.
    {
      key: "Closing Percentile",
      label: "Closing Percentile",
      format: (value, item) => mhtCetPercentile(value, item),
    },
    { key: "Year", label: "Cutoff Year" },
    { key: "Round", label: "Round That Set Cutoff" },
  ],
  // NEETUG - National Eligibility cum Entrance Test for Undergraduate
  // The "Show More" panel. Program / State / Address / Round live HERE rather than in the main
  // table: the user already picked program and state in the form, so as columns they just
  // repeated the user's own input and crowded out the columns that actually vary.
  NEETUG: [
    { key: "Academic Program Name", label: "Program" },
    { key: "State", label: "State" },
    { key: "Address", label: "Address" },
    // College Type (Govt/Private) is DISTINCT from Seat Type (which seat POOL this cutoff is
    // for) — a government seat can sit inside a private college (441 such Karnataka rows across
    // 77 colleges). Both shown on request from Karnataka medical students (2026-07-29).
    { key: "College Type", label: "College Type" },
    { key: "Seat Type", label: "Seat Type" },
    { key: "Gender", label: "Seat Gender" },
    { key: "Category", label: "Category" },
    { key: "Category Label", label: "Category (expanded)" },
    { key: "Closing Rank", label: "Closing Rank" },
    { key: "Round", label: "Round" },
    { key: "Year", label: "Data Year" },
  ],
};

// College Type for rows whose source carries no per-row govt flag.
// We fill it ONLY where the SEAT TYPE settles it by definition — never by guessing from the college
// name. (Measured: fuzzy name-matching against the NMC/DCI roster is 87.5% accurate but every error
// is the dangerous direction — private shown as "Govt", e.g. "Jaipur Dental College" matched to
// "Govt. Dental College Jaipur". That is the exact error the Karnataka students reported.)
//
//   Deemed/Paid  -> Private. Deemed universities ARE private institutions, by definition; this is
//                   also the fee-based pool (Rs 20L+). Surya: "i think it should be private?" — yes.
//   NRI          -> Private. NRI quotas exist at private/deemed colleges.
//   ESI          -> Govt. Employees' State Insurance Corporation colleges are central-govt run.
//   DU / IP / Puducherry-domicile / AMU / Jamia -> Govt. All are central or state public
//                   universities (AMU and Jamia Millia Islamia are central universities).
//   "All India"  -> unknowable from the seat type: it spans 2,798 rows across both govt and private
//                   colleges. Left as "—" rather than guessed.
const neetCollegeTypeFromSeatType = (seatType) => {
  const s = String(seatType || "").toLowerCase();
  if (!s) return "—";
  if (/deemed|paid seats|non-resident indian|nri/.test(s)) return "Private";
  if (
    /employees state insurance|\besi\b|delhi university|ip university|puducherry ut domicile|aligarh muslim|amu|jamia/.test(
      s
    )
  ) {
    return "Govt";
  }
  return "—";
};

// The college card's figures (utils/collegeFacts.js), so they match the
// Colleges tab and Compare
const SALARY_HELP_TEXT =
  "Reported to NIRF for the whole college, not for individual branches";

// MHT CET closing percentile. State-quota seats print the MHT CET percentile;
// All India seats (students from outside Maharashtra) print the percentile of
// whichever exam the last admitted student was ranked on, so name it there.
const mhtCetPercentile = (value, item) => {
  if (value === null || value === undefined || value === "") return "N/A";
  const exam = item && item["Score Exam"];
  const n = Number(value).toFixed(2);
  return exam ? `${n} (${exam.replace("MHT-CET", "MHT CET")})` : n;
};

// New ExpandedRow component
const ExpandedRowComponent = ({ item, fields, exam, colSpan, asCard }) => {
  const getFieldValue = (item, field) => {
    const { key, format } = field;
    if (key in item) {
      const value = item[key];
      if (
        value !== null &&
        value !== undefined &&
        String(value).trim() !== ""
      ) {
        return format ? format(value, item) : String(value);
      }
      return "N/A";
    }
    return "N/A";
  };

  // Get the appropriate fields based on the exam type
  const fieldsToShow = fields[exam] || fields.DEFAULT;

  const list = (
    // w-0 min-w-full: long values wrap instead of widening columns
    <dl
      className={`grid gap-x-6 gap-y-2.5 text-sm ${
        asCard
          ? "grid-cols-2"
          : "w-0 min-w-full grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
      }`}
    >
      {fieldsToShow.map((field, idx) => (
        <div key={idx}>
          <dt className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#8f6f68]">
            {field.label}
          </dt>
          <dd className="text-[#332724]">{getFieldValue(item, field)}</dd>
        </div>
      ))}
    </dl>
  );
  if (asCard)
    return (
      <div className="mt-3 rounded-lg bg-[#fdf6f3] px-3 py-2.5">{list}</div>
    );
  // colSpan is the columns the table actually draws: a span wider than that
  // made the browser add a phantom column, and the table jumped sideways
  return (
    <tr>
      <td
        colSpan={colSpan}
        className="border-b border-[#eaded8] bg-[#fdf6f3] px-4 py-3"
      >
        {list}
      </td>
    </tr>
  );
};

// JAC Delhi / GGSIPU seat quotas in plain words
const DELHI_QUOTA_LABEL = {
  Delhi: "Delhi seats",
  "Outside Delhi": "Outside Delhi seats",
  "All India": "All India seats",
};
const delhiQuotaLabel = (quota) => DELHI_QUOTA_LABEL[quota] || quota;
// "OBC", "OBC · PwD", "General · Women's seats", "Kashmiri migrant"
const seatLabel = (item) =>
  [
    item.Category !== "Any" && item.Category,
    item["Sub Category"] !== "None" && item["Sub Category"],
  ]
    .filter(Boolean)
    .join(" · ");

const ROWS_PER_PAGE_INITIAL = 30; // Variable for initial rows
const getJeeExamType = (item) => item?.Exam || item?.exam_type || "";
const countJeeExamTypes = (items) =>
  items.reduce(
    (counts, item) => {
      const examType = getJeeExamType(item);
      if (examType === "JEE Advanced") {
        counts.advanced += 1;
      } else if (examType === "JEE Main") {
        counts.main += 1;
      }
      return counts;
    },
    { main: 0, advanced: 0 }
  );

const PredictedCollegesTable = ({
  data = [],
  fullData = [],
  exam = "",
  searchTerm = "",
  onSearchChange = null,
  // the full list of cutoffs: no rank, so no rank margin to mention
  isFullList = false,
  // the student's ranks, from the form (JoSAA)
  mainRank = "",
  advRank = "",
}) => {
  const [expandedRows, setExpandedRows] = useState({});
  const [showAllRows, setShowAllRows] = useState(false); // State for showing all rows
  const [sortConfig, setSortConfig] = useState({
    key: "closing_rank",
    order: "asc",
  });
  const [salaryTooltip, setSalaryTooltip] = useState(null);
  // "all" = JEE Main and JEE Advanced colleges in one list (the default)
  const [josaaCollegeGroup, setJosaaCollegeGroup] = useState("all");
  // JoSAA rows carry the Colleges tab's college_id, so results can hand off
  // straight into /compare — the standalone's star-and-compare flow, without
  // accounts (selection lives for this results view only)
  const [compareSel, setCompareSel] = useState([]);
  const compareKeyOf = (t) => `${compareIdOf(t)}~${t.academic_program_name}`;
  const toggleCompare = (t) => {
    const key = compareKeyOf(t);
    setCompareSel((prev) =>
      prev.some((x) => x.key === key)
        ? prev.filter((x) => x.key !== key)
        : prev.length >= 3
        ? prev
        : [
            ...prev,
            { key, cid: compareIdOf(t), program: t.academic_program_name },
          ]
    );
  };
  // NEET: which seat pool the results tab is showing — home-state vs All India.
  const [neetSeatTab, setNeetSeatTab] = useState("home");

  const toggleRowExpansion = (rowKey) => {
    setExpandedRows((prev) => ({
      ...prev,
      [rowKey]: !prev[rowKey],
    }));
  };

  // The row index is appended because these fields do not uniquely identify a
  // row in every exam — TNEA can list the same college+course+category+cutoff
  // twice (different branch codes), which produced duplicate React keys and the
  // "two children with the same key" warning, with rows liable to be omitted or
  // duplicated on re-render. The identifying fields stay in the key so it is
  // still stable for a given position rather than being a bare index.
  const getRowKey = (transformedItem, index) => {
    const parts = [
      transformedItem.institute,
      transformedItem.institute_name,
      transformedItem["Institute ID"],
      transformedItem.academic_program_name,
      transformedItem.branch_name,
      transformedItem.Branch,
      transformedItem.category || transformedItem.Category,
      transformedItem.closing_rank,
      index,
    ];
    return parts
      .filter((p) => p !== undefined && p !== null && p !== "")
      .join("-");
  };

  const showSalaryTooltip = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setSalaryTooltip({
      top: rect.bottom + 10,
      left: rect.right - 280,
    });
  };

  const hideSalaryTooltip = () => {
    setSalaryTooltip(null);
  };

  const commonTableClass = "w-full min-w-[720px] border-collapse text-sm";
  const commonHeaderClass =
    "bg-[#f8efec] text-[#5b1f20] font-semibold text-left text-xs sm:text-sm";
  const commonCellClass =
    "border-b border-[#eaded8] text-xs sm:text-sm text-[#332724]";

  const isJosaaExam =
    exam === "JoSAA" || exam === "JEE Main-JOSAA" || exam === "JEE Advanced";
  const isCombinedJosaaExam = exam === "JoSAA";
  const supportsExpandedView = !isJosaaExam;
  // MHT CET rows carry no college id, but their institute names are the
  // Colleges tab's own (same CET Cell source), so compare keys on the name
  // exams whose result rows share the Colleges tab's own names (same source)
  const NAME_LINK_EXAMS = new Set([
    "MHT CET",
    "KCET",
    "TNEA",
    "WBJEE",
    "WBJEE JEE Main",
    "KEAM",
    "AP EAPCET",
    "TGEAPCET",
    "OJEE",
    "JAC Chandigarh",
    "UPTAC",
    "HBTU",
    "AIIMS Nursing",
    "IAT",
    "ICAR-UG",
    "CLAT",
    "GUJCET",
    "BITSAT",
    "CUET",
    "ACPMEC Nursing",
    "ACPMEC AYUSH",
  ]);
  // AIIMS cards are MCC (medical) colleges, which /compare leaves out:
  // name links yes, compare boxes no
  // ICAR cutoffs are CUET marks, which /compare (ranks) can't line up
  // CUET and BITSAT are scores too
  const NO_COMPARE_EXAMS = new Set([
    "AIIMS Nursing",
    // IISERs aren't JoSAA colleges: /compare leaves them out
    "IAT",
    "ICAR-UG",
    "BITSAT",
    "CUET",
    // ACPMEC cards hold seats, not ranks: /compare leaves them out
    "ACPMEC Nursing",
    "ACPMEC AYUSH",
  ]);
  const supportsCompare =
    (isJosaaExam || NAME_LINK_EXAMS.has(exam)) && !NO_COMPARE_EXAMS.has(exam);
  const slugOf = (x) =>
    String(x || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  // the institute name as the Colleges tab prints it. KEA prefixes its code
  // ("E023  P E S College…") — strip it so the tab's search lands on one row.
  const INSTITUTE_KEYS = new Set([
    "institute",
    "College Name",
    "institute_name",
  ]);
  // a state counselling's colleges are that state's: a name two states
  // share (CBIT is in Proddatur and Hyderabad) lands on the right one.
  // JAC Chandigarh also fills a Punjab campus, so it has none.
  const LINK_STATE = {
    "MHT CET": "Maharashtra",
    KCET: "Karnataka",
    TNEA: "Tamil Nadu",
    WBJEE: "West Bengal",
    "WBJEE JEE Main": "West Bengal",
    KEAM: "Kerala",
    "AP EAPCET": "Andhra Pradesh",
    TGEAPCET: "Telangana",
    OJEE: "Odisha",
    UPTAC: "Uttar Pradesh",
    HBTU: "Uttar Pradesh",
    GUJCET: "Gujarat",
    "ACPMEC Nursing": "Gujarat",
    "ACPMEC AYUSH": "Gujarat",
  };
  const linkNameOf = (t) => {
    const raw =
      t.institute ||
      t["Institute"] ||
      t["College Name"] ||
      t.institute_name ||
      "";
    return exam === "KCET"
      ? String(raw).replace(/^[A-Z]\d{3}\s+/, "")
      : String(raw);
  };
  // GUJCET rows say themselves whether a card carries their name (`card`,
  // set by scripts/build_gujcet_predictor_data.py). KCET's pharmacy and
  // agriculture colleges have cards too (KEA's own lists, Nov 2026).
  const canLinkRow = (t) => (exam === "GUJCET" ? !!t.card : true);
  const compareIdOf = (t) =>
    t["College ID"] || (canLinkRow(t) ? `n~${slugOf(linkNameOf(t))}` : null);
  const supportsSalarySort = isJosaaExam;
  const salaryColumnKey = "median_salary";
  const rankColumnKey = "closing_rank";
  const nirfRankColumnKey = "nirf_rank";

  // Coach marks (design: futures tutorial artifact). Shown once per browser.
  // Each tip only where its column exists:
  // Compare on name-linked exams, sorting on JoSAA.
  // Help me choose has a phone and a desktop button: point at the one showing
  const choiceTarget =
    typeof window !== "undefined" && window.innerWidth >= 640
      ? '[data-tour="choice-cta-desktop"]'
      : '[data-tour="choice-cta"]';
  const onPhone = typeof window !== "undefined" && window.innerWidth < 640;
  const tourSteps = [
    supportsCompare && {
      targets: onPhone
        ? ['[data-tour="compare-card"]', '[data-tour="compare-card"]']
        : ['[data-tour="compare-head"]', '[data-tour="compare-end"]'],
      title: "Tick up to 3 colleges to compare",
      body: onPhone
        ? "Tick Compare on a college, then compare their fees, placements and cutoffs side by side."
        : "Pick colleges in this red column, then compare their fees, placements and cutoffs side by side.",
    },
    supportsSalarySort && {
      targets: onPhone
        ? ['[data-tour="sort-phone"]', '[data-tour="sort-phone"]']
        : ['[data-tour="sort-first"]', '[data-tour="sort-last"]'],
      title: onPhone ? "Sort the list" : "Tap a column name to sort",
      body: "Sort by Median Salary to see where graduates earn most, or by NIRF Rank to see the best-ranked colleges first.",
    },
    isCombinedJosaaExam && {
      targets: [choiceTarget, choiceTarget],
      title: "Not sure what to pick?",
      body: "Tap Help me choose. A few quick questions put this list in the order that suits you.",
    },
  ].filter(Boolean);
  const [tour, setTour] = useState(null); // { step, solo } while showing
  // after the first "Build my list": where to switch between the custom list
  // and the default one (once per browser)
  const VIEW_TIP_SEEN = "futures:viewTipSeen";
  const [viewTip, setViewTip] = useState(false);
  const viewTarget =
    typeof window !== "undefined" && window.innerWidth >= 640
      ? '[data-tour="view-toggle-desktop"]'
      : '[data-tour="view-toggle"]';
  const viewTipSteps = [
    {
      targets: [viewTarget, viewTarget],
      title: "Your custom list is on",
      body: "Switch between it and the default list (by closing rank) here.",
    },
  ];
  const closeViewTip = () => {
    setViewTip(false);
    try {
      window.localStorage.setItem(VIEW_TIP_SEEN, "1");
    } catch (e) {}
  };

  // after "Build my list": the picks bar comes into view and says so
  const [justUpdated, setJustUpdated] = useState(false);
  const picksRef = useRef(null);
  // College choice builder (JoSAA only): answers kept per browser
  const CHOICES_KEY = "futures:josaaChoices";
  const [choicePrefs, setChoicePrefs] = useState(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [branchParents, setBranchParents] = useState(null);
  useEffect(() => {
    if (!isCombinedJosaaExam) return;
    try {
      const saved = JSON.parse(window.localStorage.getItem(CHOICES_KEY));
      // answers saved by earlier versions of the quiz don't apply
      if (saved?.interest && saved.workplace) {
        setChoicePrefs({
          ...saved,
          states: saved.states || [],
          families: saved.families || [],
          branches: saved.branches || [],
        });
      }
    } catch (e) {}
    fetch("/data/JEE/josaa_branch_parents.json")
      .then((r) => (r.ok ? r.json() : {}))
      .then(setBranchParents)
      .catch(() => setBranchParents({}));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCombinedJosaaExam]);
  const applyChoices = (answers) => {
    const prefs = {
      ...answers,
      states: answers.states || [],
      families: answers.families || [],
      branches: answers.branches || [],
    };
    setChoicePrefs(prefs);
    setBuilderOpen(false);
    setJosaaCollegeGroup("all");
    setSortConfig({ key: "choice", order: "asc" });
    setShowAllRows(false);
    try {
      window.localStorage.setItem(CHOICES_KEY, JSON.stringify(answers));
      // after the picks bar has scrolled into view
      if (window.localStorage.getItem(VIEW_TIP_SEEN) !== "1")
        setTimeout(() => setViewTip(true), 900);
    } catch (e) {}
    setJustUpdated(true);
    setTimeout(() => setJustUpdated(false), 2500);
    setTimeout(
      () =>
        picksRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        }),
      60
    );
  };
  // the quiz's options: states and parent branches present in these results
  const builderStates = useMemo(
    () =>
      Array.from(
        new Set(fullData.map((r) => r["State"]).filter(Boolean))
      ).sort(),
    [fullData]
  );
  const builderBranches = useMemo(() => {
    if (!branchParents) return [];
    const seen = new Map();
    for (const r of fullData) {
      const p = branchParents[r["Academic Program Name"]];
      if (p) seen.set(p.id, p);
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [fullData, branchParents]);
  const tableScrollRef = useRef(null);
  // v2: the "Help me choose" step was added, so everyone sees the tips once more
  const TIPS_SEEN = "futures:predictorTipsSeen.v2";
  const readSeen = () => {
    try {
      return window.localStorage.getItem(TIPS_SEEN) === "1";
    } catch (e) {
      return false;
    }
  };
  const closeTour = () => {
    setTour(null);
    // the sort tip scrolls the table sideways to its column; put the
    // college and program columns back in view
    if (tableScrollRef.current)
      tableScrollRef.current.scrollTo({ left: 0, behavior: "smooth" });
    try {
      window.localStorage.setItem(TIPS_SEEN, "1");
    } catch (e) {}
  };
  const hasRows = data.length > 0;
  useEffect(() => {
    if (!hasRows || !tourSteps.length || readSeen()) return undefined;
    const t = setTimeout(() => setTour({ step: 0, solo: false }), 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasRows, tourSteps.length]);
  // scrolling the table sideways before the tour ran: show the sort tip alone
  const onTableScroll = (e) => {
    if (tour || readSeen() || !supportsSalarySort) return;
    if (e.currentTarget.scrollLeft > 40) {
      setTour({
        step: tourSteps.findIndex((t) => t.targets[0].includes("sort")),
        solo: true,
      });
    }
  };

  const fullDataExamCounts = useMemo(
    () => countJeeExamTypes(fullData),
    [fullData]
  );
  const searchedDataExamCounts = useMemo(() => countJeeExamTypes(data), [data]);

  const showJosaaCollegeGroupToggle =
    isCombinedJosaaExam &&
    fullDataExamCounts.main > 0 &&
    fullDataExamCounts.advanced > 0;

  useEffect(() => {
    // a group with no rows falls back to the combined list
    if (
      !isCombinedJosaaExam ||
      (josaaCollegeGroup === "advanced" && fullDataExamCounts.advanced === 0) ||
      (josaaCollegeGroup === "main" && fullDataExamCounts.main === 0)
    ) {
      setJosaaCollegeGroup("all");
    }
  }, [exam, fullDataExamCounts, isCombinedJosaaExam, josaaCollegeGroup]);

  useEffect(() => {
    setShowAllRows(false);
  }, [josaaCollegeGroup, searchTerm]);

  const formatPercentage = (value) => {
    // Guard the raw value first: Number(null) is 0 and Number.isFinite(0) is
    // true, so a genuinely-absent cutoff rendered as "0.00%" — which a student
    // reads as "cutoff is zero, I'm guaranteed in". Hit this on GUJCET's 8
    // pharmacy ESM rows, where the source PDF's percentile column is a
    // column-boundary artifact and is deliberately NULL upstream.
    if (value === null || value === undefined || value === "") return "N/A";
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) return "N/A";
    return `${numericValue.toFixed(2)}%`;
  };

  // ACPC's composite merit score is a 0-100 normalised figure, not a percentage
  // of anything, so it gets no "%" suffix — that suffix invited students to read
  // it as their Class 12 percentage, which is the confusion the corrected legend
  // exists to clear up. Kept separate from formatPercentage, which other exams
  // legitimately use for real percentages.
  const formatMeritScore = (value) => {
    if (value === null || value === undefined || value === "") return "N/A";
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) return "N/A";
    return numericValue.toFixed(2);
  };

  useEffect(() => {
    if (!supportsSalarySort) return;
    setSortConfig({
      key: choicePrefs ? "choice" : rankColumnKey,
      order: "asc",
    });
    // !!choicePrefs: saved answers load after the first render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    exam,
    data,
    josaaCollegeGroup,
    supportsSalarySort,
    rankColumnKey,
    !!choicePrefs,
  ]);

  const examColumnMapping = {
    TNEA: [
      { key: "institute_id", label: "Institute ID" },
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Course" },
      { key: "college_type", label: "Institute Type" },
      { key: "closing_rank", label: "Cutoff Marks" },
      { key: "quota", label: "Category" },
    ],
    JoSAA: [
      { key: "state", label: "State" },
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "closing_rank", label: "Closing Rank" },
      { key: "nirf_rank", label: "NIRF Rank" },
      {
        key: "median_salary",
        label: "Median Salary",
        format: (value) => fmtSalary(value) || "N/A",
      },
      {
        key: "placed_pct",
        label: "Placed",
        format: (value) => (value != null ? `${value}%` : "N/A"),
      },
      // present only when the results mix pools (a Female-only student's
      // view spans women-only and gender-neutral seats); the adaptive check
      // below removes it when every row is one pool
      { key: "seat_gender", label: "Seat Gender" },
    ],
    "JEE Main-JOSAA": [
      { key: "state", label: "State" },
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "closing_rank", label: "Closing Rank" },
      { key: "nirf_rank", label: "NIRF Rank" },
      {
        key: "median_salary",
        label: "Median Salary",
        format: (value) => fmtSalary(value) || "N/A",
      },
      {
        key: "placed_pct",
        label: "Placed",
        format: (value) => (value != null ? `${value}%` : "N/A"),
      },
    ],
    "JEE Main-JAC": [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "quota_label", label: "Seats" },
      { key: "seat_label", label: "Category" },
      { key: "closing_rank", label: "Closing Rank (JEE Main)" },
    ],
    "JEE Advanced": [
      { key: "state", label: "State" },
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "closing_rank", label: "Closing Rank" },
      { key: "nirf_rank", label: "NIRF Rank" },
      {
        key: "median_salary",
        label: "Median Salary",
        format: (value) => fmtSalary(value) || "N/A",
      },
      {
        key: "placed_pct",
        label: "Placed",
        format: (value) => (value != null ? `${value}%` : "N/A"),
      },
    ],
    TGEAPCET: [
      { key: "institute_name", label: "Institute Name" },
      { key: "branch_name", label: "Academic Program" },
      { key: "closing_rank", label: "Closing Rank" },
    ],
    GUJCET: [
      { key: "College Name", label: "College Name" },
      { key: "District", label: "District" },
      { key: "Course", label: "Course" },
      // Closing rank leads: it is the unit the student typed in, so the
      // comparison is direct. It is also the only cutoff for the 8 pharmacy
      // ESM rows, whose percentile is NULL upstream.
      { key: "closing_rank", label: "Closing Rank" },
      {
        key: "closing_marks",
        label: "Cutoff Merit Score",
        format: formatMeritScore,
      },
    ],
    KCET: [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "closing_rank", label: "Closing Rank" },
    ],
    OJEE: [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      // "(JEE Main)" is load-bearing here, not noise: the OJEE page takes a
      // JEE Main rank, and an unlabelled rank column would read as an OJEE
      // exam rank (which exists, for other courses).
      { key: "closing_rank", label: "Closing Rank (JEE Main)" },
    ],
    HBTU: [
      { key: "academic_program_name", label: "Program" },
      { key: "Quota", label: "Quota" },
      { key: "closing_rank", label: "Closing Rank (JEE Main)" },
    ],
    UPTAC: [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "closing_rank", label: "Closing Rank (JEE Main)" },
    ],
    GGSIPU: [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "quota_label", label: "Seats" },
      { key: "seat_label", label: "Category" },
      { key: "closing_rank", label: "Closing Rank (JEE Main)" },
    ],
    "CSAB-NEUT": [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "Category", label: "Category" },
      // "≈" marks a rank the counselling body printed rounded
      { key: "closing_rank", label: "Closing Rank (JEE Main)" },
    ],
    "MP DTE": [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "Quota", label: "Seats" },
      { key: "seat_label", label: "Category" },
      { key: "closing_rank", label: "Closing Rank (JEE Main)" },
    ],
    // the UGEAC rank, never a JEE rank: each row names the list it is on
    "Bihar UGEAC": [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "seat_label", label: "Seats" },
      { key: "closing_rank", label: "Closing Rank (UGEAC)" },
    ],
    // GATE scores, never ranks; "group" is CCMT's eligibility group
    CCMT: [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Programme" },
      { key: "group_label", label: "Group" },
      { key: "Seat", label: "Seat" },
      { key: "closing_score", label: "Closing GATE score" },
      { key: "margin_label", label: "Your score vs closing" },
    ],
    BITSAT: [
      { key: "institute", label: "Campus" },
      { key: "academic_program_name", label: "Programme" },
      { key: "cutoff_score", label: "Cutoff (BITSAT score)" },
    ],
    // "Your score" is per course: DU and BHU add up different papers for
    // each, so the student's score changes from row to row
    CUET: [
      { key: "institute", label: "College" },
      { key: "academic_program_name", label: "Course" },
      { key: "your_score", label: "Your score" },
      { key: "cutoff_score", label: "Cutoff" },
      { key: "seat", label: "Seat" },
    ],
    "ICAR-UG": [
      { key: "institute", label: "University" },
      { key: "academic_program_name", label: "Course" },
      { key: "cutoff_marks", label: "Cutoff (CUET marks)" },
    ],
    "AIIMS Nursing": [
      { key: "institute", label: "Institute" },
      { key: "seat_category", label: "Seat" },
      { key: "closing_rank", label: "Closing Rank" },
    ],
    IAT: [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Programme" },
      { key: "closing_rank", label: "Closing IAT Rank" },
    ],
    "ACPMEC Nursing": [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Course" },
      { key: "quota", label: "Quota" },
      { key: "closing_rank", label: "Closing Merit Rank" },
    ],
    "ACPMEC AYUSH": [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Course" },
      { key: "quota", label: "Quota" },
      { key: "closing_rank", label: "Closing NEET Score" },
    ],
    "JAC Chandigarh": [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "closing_rank", label: "Closing Rank (JEE Main)" },
    ],
    "AP EAPCET": [
      { key: "institute", label: "Institute" },
      // names from the official EAPCET course list; the code is in the
      // expanded view
      { key: "academic_program_name", label: "Branch" },
      // Plain "Closing Rank": the page is already the AP EAPCET page, so
      // repeating the exam name in the header is noise (user feedback).
      { key: "closing_rank", label: "Closing Rank" },
      { key: "college_type", label: "College Type" },
    ],
    KEAM: [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      // "KEAM Rank" spelt out: Kerala students also hold NEET/JEE ranks and
      // an unlabelled rank column invites the wrong comparison.
      { key: "closing_rank", label: "Closing Rank (KEAM Rank)" },
      { key: "college_type", label: "College Type" },
    ],
    CLAT: [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      // AIR spelt out: the table also shows a category-rank cutoff in the
      // expanded view, and an unlabelled rank invites the wrong comparison.
      { key: "closing_rank", label: "Closing Rank (CLAT AIR)" },
      { key: "Category", label: "Category" },
    ],
    WBJEE: [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      // GMR spelt out: WBJEEB's other rows rank on JEE Main
      { key: "closing_rank", label: "Closing Rank (GMR)" },
      { key: "college_type", label: "College Type" },
    ],
    "WBJEE JEE Main": [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "closing_rank", label: "Closing Rank (JEE Main)" },
      { key: "college_type", label: "College Type" },
    ],
    "MHT CET": [
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "closing_rank", label: "Closing Rank" },
      // The CET Cell prints the last admitted candidate's MHT CET percentile
      // under every engineering / pharmacy cutoff. Students get their result
      // as a percentile, so this is the number they can compare. B.Arch and
      // B.Design have none, and the empty-column rule drops it there.
      {
        key: "closing_percentile",
        label: "Closing Percentile",
        format: (value, item) => mhtCetPercentile(value, item),
      },
      // Seat code, not the collapsed bucket. One college+program legitimately
      // appears several times (GOBCS / LOBCS / GSEBCS ... all roll up to "OBC"),
      // so showing only the bucket made real rows look like duplicates.
      { key: "Category_Key", label: "Seat Type" },
      { key: "Round", label: "Round" },
    ],
    // Columns are chosen for what VARIES between rows. `Program` and `State` were dropped:
    // the user has just picked both in the form, so every row repeated their own input and
    // pushed the informative columns off the side. Both remain in the expanded "Show More"
    // panel (ExpandedRowComponent renders every field), so nothing is lost.
    // `Gender` was added because it is the reason a college can appear twice: UP/CG/MH/TG/AP
    // publish a SEPARATE closing rank per seat gender (e.g. KGMU OBC: female 4,345 vs
    // gender-neutral 5,207). Without this column those read as meaningless duplicates.
    NEETUG: [
      { key: "institute", label: "Institute" },
      // State is included so the ALL INDIA QUOTA tab shows where each college is — AIQ spans the
      // whole country, so it is the most useful column there. On a home-state view every row is
      // the same state, so the adaptive filter below hides it automatically.
      { key: "state", label: "State" },
      // College Type (is the COLLEGE govt or private) vs Seat Type (which seat POOL this
      // cutoff is for). They genuinely differ — 441 Karnataka rows across 77 colleges are
      // GOVT-quota seats inside PRIVATE colleges — which is what the students asked to see.
      { key: "college_type", label: "College Type" },
      { key: "seat_type", label: "Seat Type" },
      { key: "category", label: "Category" },
      { key: "gender", label: "Seat Gender" },
      { key: "closing_rank", label: "Closing Rank" },
      { key: "round", label: "Round" },
    ],
    DEFAULT: [
      { key: "state", label: "State" },
      { key: "institute", label: "Institute" },
      { key: "academic_program_name", label: "Program" },
      { key: "closing_rank", label: "Closing Rank" },
    ],
  };

  const isCombinedView =
    showJosaaCollegeGroupToggle && josaaCollegeGroup === "all";
  const predicted_colleges_table_column_all = (() => {
    const cols = examColumnMapping[exam] || examColumnMapping.DEFAULT;
    if (!isCombinedView) return cols;
    // Main and Advanced closing ranks are different scales: name the exam
    const at = cols.findIndex((c) => c.key === "closing_rank");
    return [
      ...cols.slice(0, at),
      { key: "exam_type", label: "Exam" },
      ...cols.slice(at),
    ];
  })();

  const transformData = (item) => {
    if (exam === "GUJCET") {
      return {
        ...item,
        institute: item["College Name"],
        academic_program_name: item["Course"],
        // Deliberately NOT overwriting closing_rank with closing_marks. The API
        // returns both — ACPC's merit rank and its percentile-equivalent score —
        // and they move in opposite directions (lower rank = harder, higher
        // percentile = harder). Aliasing the percentile onto closing_rank blanked
        // the real rank on the 8 pharmacy ESM rows, whose percentile is NULL
        // upstream, and made the default rank sort run on the wrong metric.
        state: item["District"],
      };
    }
    if (exam === "KCET") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
        category: item["Category"],
        "Course Type": item["Course Type"],
        "Pool": item["Pool"],
        "Language": item["Language"],
        "Rural/Urban": item["Rural/Urban"],
        "Category_Key": item["Category_Key"],
        "Closing Rank": item["Closing Rank"],
        // the seat quota a row is for, beside its rank: a Kannada-medium,
        // rural or Kalyana-Karnataka row of the same college and branch
        // otherwise looks like a repeat of the general one
        quota: [
          item["Language"] === "Kannada" && "Kannada medium",
          item["Rural/Urban"] === "Rural" && "Rural",
          item["Pool"] === "Kalyana-Karnataka" && "Kalyana-Karnataka",
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
    if (exam === "HBTU") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
      };
    }
    if (exam === "UPTAC") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
      };
    }
    // JAC Delhi and GGSIPU: Delhi / Outside Delhi / All India seats, and
    // the category with its special pool ("OBC · PwD")
    if (exam === "GGSIPU") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
        quota_label: delhiQuotaLabel(item.Quota),
        seat_label: seatLabel(item),
      };
    }
    if (exam === "CSAB-NEUT") {
      const approx = (v) => (item["Rank Approx"] ? `≈ ${v}` : v);
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: approx(item["Closing Rank"]),
        opening_rank: approx(item["Opening Rank"]),
      };
    }
    if (exam === "MP DTE") {
      const cat = { GEN: "UR", TFW: "Fee waiver" }[item.Category];
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
        seat_label: [
          cat || item.Category,
          item["Sub Category"] !== "None" && item["Sub Category"],
          item["Seat Gender"] === "Female" && "Women's seats",
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
    if (exam === "Bihar UGEAC") {
      const common = item["Rank List"] === "Common";
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
        seat_label: [
          item.Category,
          item["Seat Gender"] === "Female" && "Women's seats",
        ]
          .filter(Boolean)
          .join(" · "),
        rank_list_label: common
          ? "Common rank"
          : `${item.Category} category rank`,
      };
    }
    if (exam === "CCMT") {
      const m = item.Margin;
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        group_label:
          item.Groups > 1
            ? `Group ${item.Group} of ${item.Groups}`
            : "One group",
        closing_score: `${item["Closing Score"]} / 1000`,
        round1_score: item["Round 1 Score"],
        margin_label:
          m == null ? null : m >= 0 ? `${m} above` : `${-m} short (a stretch)`,
      };
    }
    if (exam === "BITSAT") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        cutoff_score: `${item["Cutoff Score"]} / ${item["Out Of"]}`,
      };
    }
    if (exam === "CUET") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        your_score: item["Your Score"],
        cutoff_score: item["Cutoff Note"]
          ? "All admitted"
          : item["Cutoff Score"] == null
          ? null
          : `${item["Cutoff Score"]} / ${item["Out Of"]}`,
        seat: item["Seat"],
      };
    }
    if (exam === "ICAR-UG") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        cutoff_marks:
          item["Cutoff Marks"] == null ? null : `${item["Cutoff Marks"]} / 750`,
      };
    }
    if (exam === "AIIMS Nursing") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: "B.Sc. (Hons.) Nursing",
        seat_category: item["Seat Category"],
        closing_rank: item["Closing Rank"],
      };
    }
    if (exam === "IAT") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
      };
    }
    // Gujarat ACPMEC: "Vacant" = seats left empty in the final round
    if (exam === "ACPMEC Nursing" || exam === "ACPMEC AYUSH") {
      const closing =
        exam === "ACPMEC Nursing"
          ? item["Closing Rank"]
          : item["Closing NEET Score"];
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Course"],
        quota: item["Quota"],
        closing_rank: item.Vacant ? "Vacant" : closing,
      };
    }
    if (exam === "JAC Chandigarh") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
      };
    }
    if (exam === "OJEE") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
        "Year": item["Year"],
        "Quota": item["Quota"],
        "Seat Type": item["Seat Type"],
        "Category": item["Category"],
        "Opening Rank": item["Opening Rank"],
        "Closing Rank": item["Closing Rank"],
      };
    }
    if (exam === "AP EAPCET") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
        college_type: item["College Type"],
        "Year": item["Year"],
        "College Code": item["College Code"],
        "Branch Code": item["Branch Code"],
        "District": item["District"],
        "Region": item["Region"],
        "Category": item["Category"],
        "Gender": item["Gender"],
        "College Type": item["College Type"],
        "Closing Rank": item["Closing Rank"],
      };
    }
    if (exam === "CLAT") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
        Category: item["Category"],
        "Category Code": item["Category Code"],
        "Domicile State": item["Domicile State"] || "All India",
        Seats: item["Seats"],
        "Category Rank Cutoff": item["Category Rank Cutoff"],
        Year: item["Year"],
        List: item["List"],
      };
    }
    if (exam === "KEAM") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
        college_type: item["College Type"],
        "Year": item["Year"],
        "Phase": item["Phase"],
        "College Code": item["College Code"],
        "Category": item["Category"],
        "College Type": item["College Type"],
        "Closing Rank": item["Closing Rank"],
      };
    }
    if (exam === "WBJEE" || exam === "WBJEE JEE Main") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
        college_type: item["College Type"],
        "Year": item["Year"],
        "Round": item["Round"],
        "Quota": item["Quota"],
        "College Type": item["College Type"],
        "Opening Rank": item["Opening Rank"],
        "Closing Rank": item["Closing Rank"],
      };
    }
    if (exam === "TNEA") {
      return {
        ...item,
        institute_id: item["Institute ID"],
        institute: item["Institute"],
        academic_program_name: item["Course"],
        college_type: item["College Type"],
        closing_rank: item["Cutoff Marks"],
        quota: item["Category"],
        Category: item["Category"],
        "Institute ID": item["Institute ID"],
        "District": item["District"],
        "College Type": item["College Type"],
        "Cutoff Marks": item["Cutoff Marks"],
      };
    }
    // Handle JoSAA, JEE Main-JOSAA, and JEE Advanced (uses JEE data with full fields)
    if (
      exam === "JoSAA" ||
      exam === "JEE Main-JOSAA" ||
      exam === "JEE Advanced"
    ) {
      return {
        ...item,
        institute: item["Institute"],
        state: item["State"],
        academic_program_name: item["Academic Program Name"],
        exam_type: item["Exam"],
        seat_gender:
          item["Gender"] === "Female-only (including Supernumerary)"
            ? "Women-only"
            : "Open to all",
        nirf_rank: item["NIRF Rank"],
        closing_rank: item["Closing Rank"],
        median_salary: item["Median Salary"],
        placed_pct: item["Placed %"],
        "Seat Type": item["Seat Type"],
        "State": item["State"],
        "Quota": item["Quota"] || "AI",
        "Closing Rank": item["Closing Rank"],
        "Opening Rank": item["Opening Rank"],
        "College Type": item["College Type"],
        "Management Type": item["Management Type"],
        "Median Salary": item["Median Salary"],
        "Placed %": item["Placed %"],
        "NIRF Rank": item["NIRF Rank"],
        "Exam": item["Exam"],
        Category: item["Seat Type"] || item["Category"] || "",
      };
    }
    // JAC Delhi (jacdelhi_data.json)
    if (exam === "JEE Main-JAC") {
      return {
        ...item,
        institute: item["Institute"],
        academic_program_name: item["Academic Program Name"],
        closing_rank: item["Closing Rank"],
        quota_label: delhiQuotaLabel(item.Quota),
        seat_label: seatLabel(item),
      };
    }
    if (exam === "NEETUG") {
      return {
        ...item,
        institute: item["Institute"] || "",
        state: item["State"] || "",
        seat_type: item["Seat Type"] || "",
        gender: item["Gender"] || "Gender-Neutral",
        // College Type is explicit only where the source carries a per-row govt flag (Karnataka,
        // Rajasthan, Haryana, Odisha). Ten other sources have no such field.
        // ★ WE DO NOT GUESS IT. Two inference attempts were measured against the 3,720 rows where
        //   the answer IS known:
        //     - from Seat Type: useless, because "State Quota" seats exist at BOTH govt and private
        //       colleges (Rajasthan: 217 govt / 134 private under that same label).
        //     - from the college NAME: 64% accurate with 153 FALSE POSITIVES — it labels private
        //       colleges "Govt" (e.g. "GMC, Alwar" is private in Rajasthan's data). Showing a
        //       private college as government is precisely the error the Karnataka students
        //       reported, so a wrong label is worse than none.
        //   Hence "—" where we genuinely do not know. Adding the flag upstream per state is the
        //   real fix; see docs/NEET_DATA_BUGS_BACKPROP.md.
        college_type:
          item["College Type"] ||
          neetCollegeTypeFromSeatType(item["Seat Type"]),
        academic_program_name: item["Academic Program Name"] || "",
        closing_rank: item["Closing Rank"] || "",
        // a rank on another scale than the NEET AIR names it (Jharkhand)
        rank_scale_label:
          item.rank_space && item.rank_space !== "NEET AIR"
            ? item.rank_space.replace(/ \(CML\)$/, "")
            : "",
        category: item["Category"] || "",
        round: item["Round"] || "",
        "State": item["State"],
        "Seat Type": item["Seat Type"],
        // Only Karnataka carries an explicit fee-derived College Type so far. For
        // every other source, infer it from the seat pool rather than render an
        // empty cell: AIQ/state-quota/govt pools sit in govt colleges, and the
        // Private/Management/NRI pools are private-college seats. "—" where we
        // genuinely cannot say.
        "College Type":
          item["College Type"] ||
          neetCollegeTypeFromSeatType(item["Seat Type"]),
        "Gender": item["Gender"] || "Gender-Neutral",
        "Category": item["Category"],
        "Closing Rank": item["Closing Rank"],
      };
    }
    if (exam === "MHT CET") {
      return {
        ...item,
        institute: item["Institute"] || "",
        academic_program_name: item["Academic Program Name"] || "",
        closing_rank: item["Closing Rank"] || "",
        closing_percentile: item["Closing Percentile"] ?? null,
        category: item["Category"] || "",
        "Category": item["Category"],
        "Gender": item["Gender"],
        "Defense": item["Defense"],
        "PWD": item["PWD"],
        "State": item["State"],
        "Category_Key": item["Category_Key"],
        "Closing Rank": item["Closing Rank"],
      };
    }
    if (exam === "TGEAPCET") {
      // Pass the row through untouched. It used to coerce every field with
      // `|| "N/A"`, which defeats the adaptive-column rule below: a literal
      // "N/A" string is non-empty, so a column that is genuinely absent on
      // every row could never be detected and dropped. The renderer already
      // shows "N/A" for a missing value.
      return { ...item };
    }
    return {
      institute: item["Institute"],
      state: item["State"],
      academic_program_name: item["Academic Program Name"],
      closing_rank: item["Closing Rank"],
      quota: item["Quota"] || item["Category"],
      Category: item["Category"] || "",
    };
  };

  const getSalaryValue = (item) => {
    const raw = item?.["Median Salary"] ?? item?.median_salary;
    const numericValue = Number(raw);
    return Number.isFinite(numericValue) ? numericValue : null;
  };

  const getClosingRankValue = (item) => {
    const raw =
      item?.["Closing Rank"] ??
      item?.closing_rank ??
      item?.["Cutoff Marks"] ??
      item?.closing_marks;
    // "" would become 0 via Number(), sorting a row with no cutoff to the very
    // top of an ascending rank sort — i.e. presenting it as the hardest seat.
    if (raw === null || raw === undefined || raw === "") return null;
    const numericValue = Number(raw);
    return Number.isFinite(numericValue) ? numericValue : null;
  };

  const getNirfRankValue = (item) => {
    const raw = item?.["NIRF Rank"] ?? item?.nirf_rank;
    const numericValue = Number(raw);
    return Number.isFinite(numericValue) ? numericValue : null;
  };

  // The combined JoSAA list's filters: one college, branch (parent) and
  // state each, or all
  const [pickCollege, setPickCollege] = useState(null);
  const [pickBranch, setPickBranch] = useState(null);
  const [pickState, setPickState] = useState(null);
  const collegeOptions = useMemo(
    () =>
      Array.from(new Set(fullData.map((r) => r["Institute"])))
        .filter(Boolean)
        .sort()
        // every college shown the same way, by its full JoSAA name; the
        // short name students use ("NIT Trichy") stays searchable
        .map((c) => ({ value: c, label: c, short: shortCollegeName(c) })),
    [fullData]
  );
  const pickedData = useMemo(() => {
    if (!isCombinedJosaaExam) return data;
    return data.filter(
      (r) =>
        (!pickCollege || r["Institute"] === pickCollege) &&
        (!pickState || r["State"] === pickState) &&
        (!pickBranch ||
          branchParents?.[r["Academic Program Name"]]?.id === pickBranch)
    );
  }, [
    data,
    isCombinedJosaaExam,
    pickCollege,
    pickBranch,
    pickState,
    branchParents,
  ]);

  // Each of those dropdowns offers only what can still match the other two
  // and the exam tab (utils/filterOptions): Rajasthan lists Rajasthan's
  // colleges and their branches; the IITs tab, IITs. A current pick stays.
  const tableFilters = {
    college: {
      value: pickCollege,
      test: (r, v) => !v || r["Institute"] === v,
    },
    branch: {
      value: pickBranch,
      test: (r, v) =>
        !v || branchParents?.[r["Academic Program Name"]]?.id === v,
    },
    state: { value: pickState, test: (r, v) => !v || r["State"] === v },
    group: {
      value: showJosaaCollegeGroupToggle ? josaaCollegeGroup : "all",
      test: (r, v) =>
        v === "all" ||
        getJeeExamType(r) === (v === "advanced" ? "JEE Advanced" : "JEE Main"),
    },
  };
  const tableOptions = useMemo(
    () =>
      isCombinedJosaaExam
        ? {
            college: liveOptions(
              fullData,
              tableFilters,
              "college",
              collegeOptions
            ),
            branch: liveOptions(
              fullData,
              tableFilters,
              "branch",
              builderBranches.map((b) => ({ value: b.id, label: b.name }))
            ),
            state: liveOptions(
              fullData,
              tableFilters,
              "state",
              builderStates.map((st) => ({ value: st, label: st }))
            ),
          }
        : { college: [], branch: [], state: [] },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      isCombinedJosaaExam,
      fullData,
      collegeOptions,
      builderBranches,
      builderStates,
      pickCollege,
      pickBranch,
      pickState,
      josaaCollegeGroup,
      showJosaaCollegeGroupToggle,
      branchParents,
    ]
  );

  const examFilteredData = useMemo(() => {
    if (!showJosaaCollegeGroupToggle) return pickedData;

    if (josaaCollegeGroup === "all") return pickedData;
    const activeExam =
      josaaCollegeGroup === "advanced" ? "JEE Advanced" : "JEE Main";
    return pickedData.filter((item) => getJeeExamType(item) === activeExam);
  }, [pickedData, josaaCollegeGroup, showJosaaCollegeGroupToggle]);

  // Choice-builder order (utils/choiceScore.js), worked out over the whole
  // result set, so a search or exam tab doesn't change it
  const choiceScore = useMemo(() => {
    if (!choicePrefs || !branchParents) return null;
    return buildOrder(fullData, choicePrefs, branchParents);
  }, [fullData, choicePrefs, branchParents]);
  // in the combined list a closing rank only compares within its exam
  const examOrder = (item) =>
    isCombinedView ? (getJeeExamType(item) === "JEE Advanced" ? 0 : 1) : 0;

  const sortedData = useMemo(() => {
    if (!supportsSalarySort) return examFilteredData;
    if (!examFilteredData.length) return examFilteredData;
    const { key, order } = sortConfig || {};
    const copy = [...examFilteredData];

    if (key === "choice" && choiceScore) {
      const keys = new Map(copy.map((r) => [r, choiceScore(r)]));
      copy.sort((a, b) => {
        const d = compareKeys(keys.get(a), keys.get(b));
        if (d) return d;
        // same key: harder seat first
        return (
          examOrder(a) - examOrder(b) ||
          (getClosingRankValue(a) ?? Infinity) -
            (getClosingRankValue(b) ?? Infinity)
        );
      });
      return copy;
    }

    copy.sort((a, b) => {
      let aVal = null;
      let bVal = null;
      if (key === rankColumnKey && examOrder(a) !== examOrder(b))
        return examOrder(a) - examOrder(b);

      if (key === salaryColumnKey) {
        aVal = getSalaryValue(a);
        bVal = getSalaryValue(b);
      } else if (key === nirfRankColumnKey) {
        aVal = getNirfRankValue(a);
        bVal = getNirfRankValue(b);
      } else {
        aVal = getClosingRankValue(a);
        bVal = getClosingRankValue(b);
      }

      if (aVal === null && bVal === null) return 0;
      if (aVal === null) return 1;
      if (bVal === null) return -1;
      return order === "desc" ? bVal - aVal : aVal - bVal;
    });

    return copy;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    examFilteredData,
    sortConfig,
    supportsSalarySort,
    choiceScore,
    isCombinedView,
  ]);

  // NEET: home-state seats and All-India-Quota seats live on different rank
  // scales, so instead of one list (where AIQ's tighter ranks bury the home-state
  // seats) we split them into two TABS. neetSeatCounts drives the tab labels;
  // displayData is the active tab's rows (all rank-sorted).
  const isNeet = exam === "NEETUG";
  // A row belongs on the HOME-STATE tab when it comes from a state counselling
  // file (any seat type it carries: State Quota / Government / Management / NRI /
  // HP Quota / Institute Quota / ...). AIQ-sourced rows — including the domicile-
  // restricted MCC pools (Delhi University / IP University / ...) — belong on the
  // All-India tab. Keying on Source (not the literal "State Quota" label) keeps a
  // state's Government/Management/NRI seats on the home tab instead of leaking
  // them onto the All-India tab where they'd read as national-quota seats.
  const isHomeStateRow = (r) => !String(r["Source"] || "").startsWith("aiq");
  const neetSeatCounts = useMemo(() => {
    if (!isNeet) return { home: 0, india: 0 };
    let home = 0,
      india = 0;
    for (const r of sortedData) {
      if (isHomeStateRow(r)) home += 1;
      else india += 1;
    }
    return { home, india };
  }, [isNeet, sortedData]);

  // In the custom view, the states the student picked in the choice builder
  // come first, as a stable re-ordering of the sort
  const preferredStates =
    isCombinedJosaaExam && sortConfig?.key === "choice"
      ? choicePrefs?.states || []
      : [];
  const stateOrdered = useMemo(() => {
    if (!preferredStates.length) return sortedData;
    const inState = (r) => preferredStates.includes(r["State"]);
    return [
      ...sortedData.filter(inState),
      ...sortedData.filter((r) => !inState(r)),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortedData, preferredStates.join("|")]);

  // how many rows show: the combined JoSAA list picks it (25/50/100/all);
  // other exams show 30 until "Show More"
  const [pageSize, setPageSize] = useState(50);

  // The table's controls (exam tab, college / branch / state filters,
  // entries shown) for this visit to the results, kept in the session under
  // the browser history entry: opening a college and coming back ("Your
  // results" is the browser's Back) restores them; a new search starts clean
  const TABLE_STATE = "futures:resultsTable";
  const [tableRestored, setTableRestored] = useState(false);
  useEffect(() => {
    try {
      const key = window.history.state?.key;
      const saved =
        key && JSON.parse(sessionStorage.getItem(TABLE_STATE))?.[key];
      if (saved) {
        setJosaaCollegeGroup(saved.group || "all");
        setPickCollege(saved.college ?? null);
        setPickBranch(saved.branch ?? null);
        setPickState(saved.state ?? null);
        setPageSize(saved.show === "all" ? Infinity : saved.show || 50);
      }
    } catch (e) {}
    setTableRestored(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!tableRestored) return;
    try {
      const key = window.history.state?.key;
      if (!key) return;
      const all = JSON.parse(sessionStorage.getItem(TABLE_STATE)) || {};
      delete all[key];
      all[key] = {
        group: josaaCollegeGroup,
        college: pickCollege,
        branch: pickBranch,
        state: pickState,
        show: pageSize === Infinity ? "all" : pageSize,
      };
      // the last 20 visits are plenty
      const keys = Object.keys(all);
      for (const k of keys.slice(0, Math.max(0, keys.length - 20)))
        delete all[k];
      sessionStorage.setItem(TABLE_STATE, JSON.stringify(all));
    } catch (e) {}
  }, [
    tableRestored,
    josaaCollegeGroup,
    pickCollege,
    pickBranch,
    pickState,
    pageSize,
  ]);
  const rowLimit = isCombinedJosaaExam
    ? pageSize
    : showAllRows
    ? Infinity
    : ROWS_PER_PAGE_INITIAL;

  const displayData = useMemo(() => {
    if (!isNeet) return stateOrdered;
    const wantState = neetSeatTab === "home";
    return stateOrdered.filter((r) => isHomeStateRow(r) === wantState);
  }, [isNeet, stateOrdered, neetSeatTab]);

  // ADAPTIVE COLUMNS (NEET). A column whose value is IDENTICAL on every visible row carries no
  // information — it is just the user's own filter echoed back, and it steals width from the
  // columns that do vary. e.g. filtering Karnataka / MBBS / 2AG made Category read "2AG" and
  // Seat Gender read "Gender-Neutral" on all 32 rows, while "Round" wrapped onto two lines.
  // Institute and Closing Rank are always kept (they are the answer), and everything dropped here
  // is still in the "Show More" panel.
  // Institute and Closing Rank are the answer. college_type and seat_type stay even when constant:
  // the Karnataka students explicitly asked to see them, and "every one of these is a Government
  // seat" is itself worth knowing — the point of the request was that students could not tell.
  const ALWAYS_KEEP = new Set([
    "institute",
    "closing_rank",
    "college_type",
    "seat_type",
  ]);
  const predicted_colleges_table_column = useMemo(() => {
    let cols = predicted_colleges_table_column_all;
    if (!displayData.length) return cols;

    // EMPTY COLUMNS (all exams). A column with no value on ANY row is pure
    // N/A — it cannot inform a choice and it steals width from the columns
    // that can. GUJCET is the live case: ACPC's closure PDFs carry no district
    // field, so District is null on all 2,487 engineering + pharmacy rows
    // (it is populated only for Medical, from a different source). Feedback
    // from Sakshi was exactly this: a District column that is "mostly N/A".
    // Kept deliberately narrower than the NEET rule below — this drops only
    // columns that are ENTIRELY absent, never ones that merely happen to be
    // constant on the current view.
    // Only the answer pair is exempt here. college_type/seat_type's
    // always-keep is about CONSTANT values (the Karnataka ask below) — a
    // column with NO value on any visible row (Maharashtra's source carries
    // no college type) is still an all-dash column and gets dropped.
    cols = cols.filter((col) => {
      // the full list has no score of the student's to show
      if (isFullList && col.key === "your_score") return false;
      if (col.key === "institute" || col.key === "closing_rank") return true;
      return displayData.some((row) => {
        const value = transformData(row)[col.key];
        return value !== null && value !== undefined && value !== "";
      });
    });

    const isConstant = (key) => {
      const seen = new Set();
      for (const row of displayData) {
        seen.add(String(transformData(row)[key] ?? ""));
        if (seen.size > 1) return false;
      }
      return true;
    };
    // JoSAA's one adaptive column: seat_gender only earns its place when the
    // results actually mix pools (a Female-only student's view). Decided on
    // fullData — `data` is just the visible page, and the tightest 30
    // closings are usually all gender-neutral even when women-only seats sit
    // further down the list.
    if (isJosaaExam) {
      const seen = new Set();
      for (const row of fullData.length ? fullData : displayData) {
        seen.add(String(transformData(row).seat_gender ?? ""));
        if (seen.size > 1) break;
      }
      if (seen.size <= 1) {
        cols = cols.filter((col) => col.key !== "seat_gender");
      }
    }
    if (!isNeet || displayData.length < 2) return cols;
    return cols.filter((col) => {
      if (ALWAYS_KEEP.has(col.key)) return true;
      return !isConstant(col.key);
    });
  }, [
    predicted_colleges_table_column_all,
    isNeet,
    displayData,
    isJosaaExam,
    fullData,
    isFullList,
  ]);

  // Which counselling round(s) the visible cutoffs come from. Surya asked for this to be stated
  // "more broadly somewhere... for the particular state this is what we are using" rather than
  // repeated on every row — round is a property of the STATE's data, not of a single college.
  // It matters because round depth is not comparable across states: a Round-1 state looks harsher
  // than a mop-up state even when reality is identical.
  const neetRoundNote = useMemo(() => {
    if (!isNeet || !displayData.length) return null;
    const rounds = new Set();
    for (const row of displayData) {
      const r = String(row["Round"] || "").trim();
      if (r) rounds.add(r);
    }
    if (!rounds.size) return null;
    // Year: derived from the Source string (every source is named "<state>_<year>_..."), never
    // hardcoded, so the label stays correct when 2026 counselling data lands. A round with no year
    // is ambiguous — "Round 1" of which cycle?
    const years = new Set();
    for (const row of displayData) {
      const m = String(row["Source"] || "").match(/(20\d\d)/);
      if (m) years.add(m[1]);
    }
    const yearLabel = years.size ? [...years].sort().join("/") + " " : "";
    return yearLabel + [...rounds].sort().join(" · ");
  }, [isNeet, displayData]);

  // If the student has no home-state seats (e.g. "Other" state, or the current
  // filters leave none), fall back to the All-India tab so they never see a
  // confusingly empty "home" tab.
  useEffect(() => {
    if (isNeet && neetSeatTab === "home" && neetSeatCounts.home === 0) {
      setNeetSeatTab("india");
    }
  }, [isNeet, neetSeatTab, neetSeatCounts.home]);

  const getDisplayValue = (column, transformedItem) => {
    // rows keep the counselling's own name (students type it into the MCC
    // or state portal); the link below goes to the matched college card
    const rawValue = transformedItem[column.key];
    if (column.format) {
      return column.format(rawValue, transformedItem);
    }
    if (rawValue === 0) return 0;
    return rawValue || "N/A";
  };

  const toggleSalarySort = () => {
    if (!supportsSalarySort) return;
    setSortConfig((prev) => {
      if (!prev || prev.key !== salaryColumnKey) {
        return { key: salaryColumnKey, order: "desc" };
      }
      return {
        key: salaryColumnKey,
        order: prev.order === "desc" ? "asc" : "desc",
      };
    });
  };

  const toggleRankSort = () => {
    setSortConfig((prev) => {
      if (!prev || prev.key !== rankColumnKey) {
        return { key: rankColumnKey, order: "asc" };
      }
      return {
        key: rankColumnKey,
        order: prev.order === "asc" ? "desc" : "asc",
      };
    });
  };

  const toggleNirfRankSort = () => {
    setSortConfig((prev) => {
      if (!prev || prev.key !== nirfRankColumnKey) {
        return { key: nirfRankColumnKey, order: "asc" };
      }
      return {
        key: nirfRankColumnKey,
        order: prev.order === "asc" ? "desc" : "asc",
      };
    });
  };

  const renderSortIcon = (key) => {
    if (!sortConfig || sortConfig.key !== key) {
      return <ArrowUpDown size={16} />;
    }
    if (sortConfig.order === "desc") {
      return <ArrowDown size={16} />;
    }
    return <ArrowUp size={16} />;
  };

  // the combined JoSAA list's college, branch and state filters
  const renderTableDropdowns = () => (
    <>
      <Dropdown
        options={tableOptions.college}
        selectedValue={pickCollege}
        onChange={(o) => setPickCollege(o?.value ?? null)}
        filterOption={collegeFilterOption}
        placeholder="All colleges"
        isClearable
        menuAtPageLevel
        hideValueWhileSearching
      />
      <Dropdown
        options={tableOptions.branch}
        selectedValue={pickBranch}
        onChange={(o) => setPickBranch(o?.value ?? null)}
        placeholder="All branches"
        isClearable
        menuAtPageLevel
        hideValueWhileSearching
      />
      <Dropdown
        options={tableOptions.state}
        selectedValue={pickState}
        onChange={(o) => setPickState(o?.value ?? null)}
        placeholder="All states"
        isClearable
        menuAtPageLevel
        hideValueWhileSearching
      />
    </>
  );
  // View: default (closing rank) or custom (the choice builder's order;
  // with no answers yet, choosing it opens the builder)
  const renderViewSelect = (tourId, dense = false) => (
    <label
      data-tour={tourId}
      className={`flex items-center whitespace-nowrap font-semibold ${
        dense ? "gap-1" : "gap-1.5"
      }`}
    >
      View
      <div className={dense ? "w-[82px]" : "w-[118px]"}>
        <Dropdown
          compact
          dense={dense}
          options={[
            { value: "default", label: "Default" },
            { value: "custom", label: "Custom" },
          ]}
          selectedValue={sortConfig?.key === "choice" ? "custom" : "default"}
          onChange={(o) => {
            if (o.value === "default")
              setSortConfig({ key: rankColumnKey, order: "asc" });
            else if (choicePrefs)
              setSortConfig({ key: "choice", order: "asc" });
            else setBuilderOpen(true);
          }}
          menuAtPageLevel
        />
      </div>
    </label>
  );
  // in the toolbar, not floating over the table
  const renderChoiceButton = (tourId) => (
    <button
      type="button"
      data-tour={tourId}
      onClick={() => setBuilderOpen(true)}
      className="inline-flex min-h-[32px] items-center whitespace-nowrap rounded-[10px] border-[1.5px] border-[#B52326] bg-[#fbeeec] px-2.5 text-xs font-extrabold text-[#B52326] transition hover:bg-[#f6dcd8] sm:min-h-[36px] sm:px-3 sm:text-sm"
    >
      {choicePrefs ? "Change picks" : "Help me choose"}
    </button>
  );
  // the custom view says which answers ordered it, with a way to change them
  const labelOf = (list, id) => list.find((x) => x.id === id)?.label;
  const picks =
    choicePrefs &&
    [
      choicePrefs.states?.length ? choicePrefs.states.join(", ") : null,
      labelOf(BRANCH_FAMILIES, choicePrefs.families?.[0]),
      choicePrefs.families?.length
        ? labelOf(PRIORITIES, choicePrefs.priority)
        : null,
      labelOf(INTERESTS, choicePrefs.interest),
      labelOf(WORKPLACES, choicePrefs.workplace),
    ].filter(Boolean);
  // Phones: every filter (exam, college, branch, state) sits in one window
  // behind a "Filter this table" button, to keep the page short
  const [filtersOpen, setFiltersOpen] = useState(false);
  // phones: the sort options sheet (JoSAA)
  const [sortOpen, setSortOpen] = useState(false);
  const activeFilters =
    (josaaCollegeGroup !== "all" ? 1 : 0) +
    (pickCollege ? 1 : 0) +
    (pickBranch ? 1 : 0) +
    (pickState ? 1 : 0);
  useEffect(() => {
    if (!filtersOpen) return undefined;
    const onKey = (e) => e.key === "Escape" && setFiltersOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [filtersOpen]);

  const renderJosaaCollegeGroupToggle = () => {
    if (!showJosaaCollegeGroupToggle) return null;

    const options = [
      {
        value: "all",
        label: "All colleges",
        detail: "JEE Main and Advanced",
        count: searchedDataExamCounts.main + searchedDataExamCounts.advanced,
      },
      {
        value: "main",
        label: "JEE Main colleges",
        detail: "NITs, IIITs, GFTIs",
        count: searchedDataExamCounts.main,
      },
      {
        value: "advanced",
        label: "JEE Advanced colleges",
        detail: "IITs",
        count: searchedDataExamCounts.advanced,
      },
    ];

    return (
      <div
        className="mb-4 rounded-xl border border-[#eaded8] bg-[#fffdfa] p-3 sm:p-4"
        aria-label="Choose JoSAA college group"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-sm font-semibold text-[#5b1f20]">
              Show colleges by exam
            </p>
          </div>
          <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-3 lg:w-auto">
            {options.map((option) => {
              const isActive = josaaCollegeGroup === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setJosaaCollegeGroup(option.value)}
                  className={`min-w-[210px] rounded-lg border px-4 py-3 text-left transition ${
                    isActive
                      ? "border-[#B52326] bg-[#B52326] text-white shadow-sm"
                      : "border-[#e3d1cb] bg-white text-[#5b3a34] hover:bg-[#f8efec]"
                  }`}
                  aria-pressed={isActive}
                >
                  <span className="flex items-center justify-between gap-3 text-sm font-semibold">
                    {option.label}
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        isActive
                          ? "bg-white/20 text-white"
                          : "bg-[#f8efec] text-[#8f2e31]"
                      }`}
                    >
                      {option.count.toLocaleString("en-IN")}
                    </span>
                  </span>
                  <span
                    className={`mt-0.5 block text-xs ${
                      isActive ? "text-white/85" : "text-[#6d5550]"
                    }`}
                  >
                    {option.detail}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const renderNeetSeatTabs = () => {
    if (!isNeet) return null;
    // Only offer the home tab when there are home-state seats to show.
    if (neetSeatCounts.home === 0 && neetSeatCounts.india === 0) return null;
    const homeState = (sortedData.find(
      (r) => r["Seat Type"] === "State Quota"
    ) || {})["State"];
    const tabs = [
      {
        value: "home",
        label: homeState ? `${homeState} state quota` : "Home-state quota",
        detail: "Seats reserved for your home state",
        count: neetSeatCounts.home,
        disabled: neetSeatCounts.home === 0,
      },
      {
        value: "india",
        label: "All India Quota",
        detail: "Open to students from every state",
        count: neetSeatCounts.india,
        disabled: neetSeatCounts.india === 0,
      },
    ];
    return (
      <div
        className="mb-4 rounded-xl border border-[#eaded8] bg-[#fffdfa] p-3 sm:p-4"
        aria-label="Choose NEET seat pool"
      >
        <p className="mb-2 text-sm font-semibold text-[#5b1f20]">
          Show seats by quota
        </p>
        <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
          {tabs.map((tab) => {
            const isActive = neetSeatTab === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                disabled={tab.disabled}
                onClick={() => setNeetSeatTab(tab.value)}
                className={`rounded-lg border px-4 py-3 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  isActive
                    ? "border-[#B52326] bg-[#B52326] text-white shadow-sm"
                    : "border-[#e3d1cb] bg-white text-[#5b3a34] hover:bg-[#f8efec]"
                }`}
                aria-pressed={isActive}
              >
                <span className="flex items-center justify-between gap-3 text-sm font-semibold">
                  {tab.label}
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs ${
                      isActive
                        ? "bg-white/20 text-white"
                        : "bg-[#f8efec] text-[#8f2e31]"
                    }`}
                  >
                    {tab.count.toLocaleString("en-IN")}
                  </span>
                </span>
                <span
                  className={`mt-1 block text-xs ${
                    isActive ? "text-white/80" : "text-[#8a6b64]"
                  }`}
                >
                  {tab.detail}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const downloadCsv = () => {
    if (!sortedData.length) return;
    const headers = predicted_colleges_table_column.map((column) =>
      column.label.replace(/"/g, '""')
    );
    const rows = sortedData.map((item) => {
      const transformedItem = transformData(item);
      return predicted_colleges_table_column.map((column) => {
        const value = getDisplayValue(column, transformedItem);
        const stringValue =
          value === null || value === undefined ? "" : String(value);
        return `"${stringValue.replace(/"/g, '""')}"`;
      });
    });

    const csvContent = [
      headers.map((h) => `"${h}"`).join(","),
      ...rows.map((r) => r.join(",")),
    ].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const groupSuffix = showJosaaCollegeGroupToggle
      ? `_${josaaCollegeGroup}`
      : "";
    link.download = `college_predictions_${
      exam || "results"
    }${groupSuffix}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const renderTableHeader = () => (
    <tr className={commonHeaderClass}>
      {supportsCompare && (
        // students didn't notice Compare in the Pune review: the column
        // wears the brand red header and a rose tint, in the site's palette
        <th
          data-tour="compare-head"
          className="whitespace-nowrap border-b border-[#9E1F22] bg-[#B52326] px-3 py-3 text-center text-white"
        >
          Compare
        </th>
      )}
      {predicted_colleges_table_column.map((column) => (
        <th
          key={column.key}
          data-tour={
            supportsSalarySort && column.key === rankColumnKey
              ? "sort-first"
              : supportsSalarySort && column.key === salaryColumnKey
              ? "sort-last"
              : undefined
          }
          className="px-4 py-3 border-b border-[#decac3] whitespace-nowrap"
        >
          {supportsSalarySort && column.key === rankColumnKey ? (
            <button
              type="button"
              onClick={toggleRankSort}
              className="font-semibold inline-flex items-center gap-1"
            >
              {column.label}
              {renderSortIcon(rankColumnKey)}
            </button>
          ) : supportsSalarySort && column.key === nirfRankColumnKey ? (
            <button
              type="button"
              onClick={toggleNirfRankSort}
              className="font-semibold inline-flex items-center gap-1"
            >
              {column.label}
              {renderSortIcon(nirfRankColumnKey)}
            </button>
          ) : supportsSalarySort && column.key === salaryColumnKey ? (
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                onClick={toggleSalarySort}
                className="font-semibold inline-flex items-center gap-1"
              >
                {column.label}
                {renderSortIcon(salaryColumnKey)}
              </button>
              <button
                type="button"
                onMouseEnter={showSalaryTooltip}
                onMouseLeave={hideSalaryTooltip}
                onFocus={showSalaryTooltip}
                onBlur={hideSalaryTooltip}
                className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-[#d6b8ae] text-[#8f2e31] hover:bg-[#f8efec]"
                aria-label="How expected salary is calculated"
              >
                <Info size={12} />
              </button>
            </div>
          ) : (
            column.label
          )}
        </th>
      ))}
      {supportsExpandedView && <th className="p-2">Actions</th>}
    </tr>
  );

  // the institute cell: a bookmark star (signed-in students, rows matched
  // to a college card) before the name
  const renderCellValue = (column, transformedItem) => {
    const cell = renderCellBody(column, transformedItem);
    const id = transformedItem["Facts Key"];
    if (
      !INSTITUTE_KEYS.has(column.key) ||
      !id ||
      String(id).startsWith("campus:")
    )
      return cell;
    return (
      <span className="flex items-start gap-1">
        <StarButton
          compact
          kind="college"
          id={id}
          label={transformedItem["Card Name"]}
          extra={{ meta: transformedItem["Card Place"] }}
          className="-ml-1.5 -mt-1.5"
        />
        <span className="min-w-0">{cell}</span>
      </span>
    );
  };
  // a cell's content: the institute links to its college card
  const renderCellBody = (column, transformedItem) =>
    INSTITUTE_KEYS.has(column.key) &&
    ((isJosaaExam && transformedItem["College ID"]) ||
      (NAME_LINK_EXAMS.has(exam) && canLinkRow(transformedItem)) ||
      transformedItem["Card Name"]) ? (
      <Link
        href={`/colleges?q=${encodeURIComponent(
          transformedItem["Card Name"] || linkNameOf(transformedItem)
        )}${
          LINK_STATE[exam] && !transformedItem["College ID"]
            ? `&state=${encodeURIComponent(LINK_STATE[exam])}`
            : ""
        }`}
        className="underline decoration-[#e3d1cb] underline-offset-2 transition hover:text-[#8f2e31] hover:decoration-[#8f2e31]"
      >
        {getDisplayValue(column, transformedItem)}
      </Link>
    ) : column.key === "Category" &&
      transformedItem["Category Label"] &&
      transformedItem["Category Label"] !== transformedItem["Category"] ? (
      <span
        title={transformedItem["Category Label"]}
        className="cursor-help underline decoration-dotted decoration-[#d8c7c1] underline-offset-2"
      >
        {getDisplayValue(column, transformedItem)}
      </span>
    ) : exam === "Bihar UGEAC" && column.key === "closing_rank" ? (
      // two scales in one list: each closing rank names its merit list
      <span>
        {getDisplayValue(column, transformedItem)}
        <span className="ml-1.5 whitespace-nowrap text-xs text-[#7a6a65]">
          {transformedItem.rank_list_label}
        </span>
      </span>
    ) : exam === "NEETUG" &&
      column.key === "closing_rank" &&
      transformedItem.rank_scale_label ? (
      <span>
        {getDisplayValue(column, transformedItem)}
        <span className="ml-1.5 whitespace-nowrap text-xs text-[#7a6a65]">
          {transformedItem.rank_scale_label}
        </span>
      </span>
    ) : exam === "KCET" &&
      column.key === "closing_rank" &&
      transformedItem.quota ? (
      <span>
        {getDisplayValue(column, transformedItem)}
        <span className="ml-1.5 whitespace-nowrap text-xs text-[#7a6a65]">
          {transformedItem.quota}
        </span>
      </span>
    ) : (
      getDisplayValue(column, transformedItem)
    );
  const renderCompareBox = (transformedItem) =>
    compareIdOf(transformedItem) ? (
      <input
        type="checkbox"
        aria-label={`Compare ${transformedItem.institute}`}
        checked={compareSel.some(
          (x) => x.key === compareKeyOf(transformedItem)
        )}
        disabled={
          compareSel.length >= 3 &&
          !compareSel.some((x) => x.key === compareKeyOf(transformedItem))
        }
        title={
          compareSel.length >= 3 &&
          !compareSel.some((x) => x.key === compareKeyOf(transformedItem))
            ? "3 picked already — untick one first"
            : "Pick to compare"
        }
        onChange={() => toggleCompare(transformedItem)}
        className="h-5 w-5 cursor-pointer accent-[#B52326] disabled:cursor-not-allowed disabled:opacity-30"
      />
    ) : null;

  // Phones: one card per row instead of a table too wide for the screen.
  // The institute heads the card, the programme under it, the other columns
  // as a two-column grid; the compare box sits top right.
  const isProgramColumn = (c) =>
    /program|course|branch/i.test(c.label) && !INSTITUTE_KEYS.has(c.key);
  const renderCards = () => {
    const rowsToRender = displayData.slice(0, rowLimit);
    const titleCol = predicted_colleges_table_column.find((c) =>
      INSTITUTE_KEYS.has(c.key)
    );
    const programCol = predicted_colleges_table_column.find(isProgramColumn);
    const rest = predicted_colleges_table_column.filter(
      (c) => c !== titleCol && c !== programCol
    );
    return rowsToRender.map((item, index) => {
      const t = transformData(item);
      const rowKey = getRowKey(t, index);
      return (
        <div
          key={rowKey}
          className="rounded-xl border border-[#eaded8] bg-white px-3.5 py-3 shadow-sm"
        >
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              {titleCol && (
                <div className="text-[15px] font-bold leading-snug text-[#2f2320]">
                  {renderCellValue(titleCol, t)}
                </div>
              )}
              {programCol && (
                <div className="mt-0.5 text-sm leading-snug text-[#5b3a34]">
                  {getDisplayValue(programCol, t)}
                </div>
              )}
            </div>
            {supportsCompare && (
              <label
                data-tour={index === 0 ? "compare-card" : undefined}
                className="flex flex-none flex-col items-center gap-0.5 rounded-lg bg-[#fbeae8] px-2 py-1.5 text-[10px] font-bold text-[#8f2e31]"
              >
                {renderCompareBox(t)}
                Compare
              </label>
            )}
          </div>
          <dl className="mt-2.5 grid grid-cols-3 gap-x-3 gap-y-1.5 text-[13px]">
            {rest.map((c) => (
              <div key={c.key} className="min-w-0">
                <dt className="text-[10px] font-bold uppercase leading-tight tracking-[0.04em] text-[#8f6f68]">
                  {c.label}
                </dt>
                <dd className="text-[#332724]">{renderCellValue(c, t)}</dd>
              </div>
            ))}
          </dl>
          {supportsExpandedView && (
            <>
              <button
                type="button"
                aria-expanded={!!expandedRows[rowKey]}
                onClick={() => toggleRowExpansion(rowKey)}
                className="mt-2.5 inline-flex items-center gap-1 text-sm font-bold text-[#8f2e31]"
              >
                {expandedRows[rowKey] ? "Less" : "More"}
                <ChevronDown
                  size={15}
                  className={`transition-transform ${
                    expandedRows[rowKey] ? "rotate-180" : ""
                  }`}
                />
              </button>
              {expandedRows[rowKey] && (
                <ExpandedRowComponent
                  item={t}
                  fields={expandedFields}
                  exam={exam}
                  asCard
                />
              )}
            </>
          )}
        </div>
      );
    });
  };
  // phones have no column headers to tap: sort from a dropdown (JoSAA)
  const PHONE_SORTS = [
    { value: "choice", label: "Custom order" },
    { value: rankColumnKey, label: "Closing rank", order: "asc" },
    { value: nirfRankColumnKey, label: "NIRF rank", order: "asc" },
    { value: salaryColumnKey, label: "Median salary", order: "desc" },
  ];
  const phoneSortOptions = PHONE_SORTS.filter(
    (o) => o.value !== "choice" || (choicePrefs && isCombinedJosaaExam)
  );
  const currentSortKey = sortConfig?.key || rankColumnKey;
  // the combined JoSAA list: an icon beside View and Show, opening a sheet
  const renderPhoneSortButton = () => (
    <button
      type="button"
      data-tour="sort-phone"
      onClick={() => setSortOpen(true)}
      aria-label={`Sort: ${
        phoneSortOptions.find((o) => o.value === currentSortKey)?.label ||
        "Closing rank"
      }`}
      className="flex h-8 w-8 flex-none items-center justify-center rounded-[10px] border-[1.5px] border-[#B52326] bg-[#fbeeec] text-[#B52326] hover:bg-[#f6dcd8]"
    >
      <ArrowUpDown size={15} />
    </button>
  );
  const renderPhoneSort = () => (
    <label
      data-tour="sort-phone"
      className="mb-2 flex items-center justify-end gap-1.5 text-xs font-semibold text-[#2f2320]"
    >
      Sort by
      <select
        value={sortConfig?.key || rankColumnKey}
        onChange={(e) => {
          const o = PHONE_SORTS.find((x) => x.value === e.target.value);
          setSortConfig({ key: o.value, order: o.order || "asc" });
        }}
        className="rounded-lg border border-[#d8c7c1] bg-white px-1.5 py-1 text-xs font-bold text-[#2f2320] focus:border-[#B52326] focus:outline-none"
      >
        {phoneSortOptions.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );

  const renderTableBody = () => {
    const rowsToRender = displayData.slice(0, rowLimit);

    return rowsToRender.map((item, index) => {
      const transformedItem = transformData(item);
      const rowKey = getRowKey(transformedItem, index);

      return (
        <React.Fragment key={rowKey}>
          <tr
            className={`${commonCellClass} ${
              index % 2 === 0 ? "bg-[#fffdfa]" : "bg-white"
            }`}
          >
            {supportsCompare && (
              <td
                data-tour={
                  index === Math.min(4, rowsToRender.length - 1)
                    ? "compare-end"
                    : undefined
                }
                className="border-r border-[#f0cfca] bg-[#fbeae8] px-3 py-3 text-center align-top"
              >
                {renderCompareBox(transformedItem)}
              </td>
            )}
            {predicted_colleges_table_column.map((column) => (
              <td key={column.key} className="px-4 py-3 align-top">
                {renderCellValue(column, transformedItem)}
              </td>
            ))}
            {supportsExpandedView && (
              <td className="px-4 py-3">
                <div className="flex justify-center">
                  <button
                    type="button"
                    aria-expanded={!!expandedRows[rowKey]}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border-[1.5px] border-[#e0cdc6] bg-white px-3 py-1.5 text-sm font-bold text-[#8f2e31] transition hover:border-[#B52326]"
                    onClick={() => toggleRowExpansion(rowKey)}
                  >
                    {expandedRows[rowKey] ? "Less" : "More"}
                    <ChevronDown
                      size={15}
                      className={`transition-transform ${
                        expandedRows[rowKey] ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                </div>
              </td>
            )}
          </tr>
          {supportsExpandedView && expandedRows[rowKey] && (
            <ExpandedRowComponent
              item={transformedItem}
              fields={expandedFields}
              exam={exam}
              colSpan={
                predicted_colleges_table_column.length +
                (supportsCompare ? 1 : 0) +
                1
              }
            />
          )}
        </React.Fragment>
      );
    });
  };

  const renderLegend = () => {
    const examConfig = examConfigs[exam];
    if (!examConfig || !examConfig.legend) return null;

    // A legend may be a function of the visible rows, so an exam can drop notes
    // that do not apply to what the student actually picked. GUJCET needs it:
    // its ACPC merit-rank note is meaningless on the Medical tab, which is
    // ranked on NEET.
    const legendItems =
      typeof examConfig.legend === "function"
        ? examConfig.legend(data?.[0] ?? null) || []
        : examConfig.legend;
    if (!legendItems.length) return null;

    // the combined JoSAA list says this inside its FAQ instead
    if (isCombinedJosaaExam) return null;
    // the results title's source line says this (utils/dataSource)
    if (dataSourceLine(exam, fullData)) return null;
    if (isJosaaExam) {
      return (
        // the rows' closing ranks are JoSAA 2025 round 5 (checked against
        // public/data/JEE/josaa_2025_all_rounds.json)
        <p className="mb-4 text-sm text-[#6d5550]">
          Based on JoSAA 2025 round 5 cutoffs
        </p>
      );
    }

    // The data year now sits under the result count, next to the number it
    // qualifies — see the "Showing N matching options" block below.
    return (
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs sm:text-sm text-[#5b3a34]">
        <span className="font-semibold text-[#5b1f20]">Note:</span>
        {legendItems.map((item, index) => (
          <span
            key={index}
            className="inline-flex items-center gap-2 rounded-full border border-[#e3d1cb] bg-[#fffdfa] px-3 py-1"
          >
            <strong className="text-[#8f2e31]">{item.key}</strong>
            <span>{item.value}</span>
          </span>
        ))}
      </div>
    );
  };

  return (
    <div className="w-full">
      {salaryTooltip && (
        <div
          className="pointer-events-none fixed z-50 w-72 rounded-xl border border-[#decac3] bg-white p-3 text-left text-xs font-normal leading-5 text-[#5b3a34] shadow-lg"
          style={{
            top: `${Math.max(salaryTooltip.top, 12)}px`,
            left: `${Math.max(salaryTooltip.left, 12)}px`,
          }}
        >
          {SALARY_HELP_TEXT}
        </div>
      )}
      {renderLegend()}
      {fullData.length > 0 && (
        <div className="mb-4">
          {/* phones: in the "Filter this table" window instead */}
          <div className={isCombinedJosaaExam ? "hidden sm:block" : ""}>
            {renderJosaaCollegeGroupToggle()}
          </div>
          {renderNeetSeatTabs()}
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            {isCombinedJosaaExam && (
              <div className="hidden w-full gap-3 sm:grid sm:grid-cols-3 xl:max-w-4xl">
                {renderTableDropdowns()}
              </div>
            )}
            {onSearchChange && !isCombinedJosaaExam && (
              <div className="w-full max-w-xl">
                <input
                  type="text"
                  id="results-search"
                  aria-label="Filter results by institute, state, or program"
                  value={searchTerm}
                  onChange={onSearchChange}
                  className="w-full rounded-xl border border-[#d8c7c1] bg-white px-4 py-3 text-left text-sm outline-none transition focus:border-[#b52326] focus:ring-2 focus:ring-[#f4d5d6] sm:text-base"
                  placeholder="Filter by institute, state, or program"
                />
              </div>
            )}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center xl:justify-end">
              {/* Wrapped so the year line stacks UNDER the count instead of
                  becoming a third flex sibling beside it on sm+ screens.
                  (main's layout fix, kept.) */}
              <div className={isCombinedJosaaExam ? "hidden" : ""}>
                <p className="text-sm text-[#5b3a34]">
                  Showing{" "}
                  {(displayData.length > rowLimit
                    ? `${rowLimit.toLocaleString(
                        "en-IN"
                      )} of ${displayData.length.toLocaleString("en-IN")}`
                    : displayData.length.toLocaleString("en-IN")) + " "}
                  {showJosaaCollegeGroupToggle
                    ? josaaCollegeGroup === "advanced"
                      ? "JEE Advanced college options."
                      : josaaCollegeGroup === "all"
                      ? "college options (JEE Main and Advanced)."
                      : "JEE Main college options."
                    : isNeet
                    ? neetSeatTab === "home"
                      ? "home-state seats."
                      : "All India Quota seats."
                    : "matching options."}
                </p>
                {/* Year + round caption. NEET states the round too, because round depth is not
                    comparable across states; other exams show the year alone. Both read the data
                    rather than hardcoding a year, so they self-correct for the next cycle. */}
                {/* the results title's source line says this (utils/dataSource) */}
                {dataSourceLine(exam, fullData) ? null : isNeet &&
                  neetRoundNote ? (
                  <p className="mt-1 text-xs text-[#6d5550]">
                    Cutoffs from: {neetRoundNote}
                  </p>
                ) : (
                  displayData[0]?.["Year"] && (
                    <p className="mt-1 text-xs text-[#6d5550]">
                      Based on {displayData[0]["Year"]} cutoffs
                      {displayData[0]["Round"] ? " (all rounds)" : ""}
                    </p>
                  )
                )}
              </div>
              {displayData.length > 0 && !isCombinedJosaaExam && (
                <button
                  type="button"
                  className="inline-flex w-auto items-center gap-1.5 self-start rounded-lg bg-[#B52326] px-3 py-1.5 text-sm font-bold text-white hover:bg-[#9E1F22]"
                  onClick={downloadCsv}
                >
                  <Download size={15} />
                  Download
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {isCombinedJosaaExam && fullData.length > 0 && (
        <>
          {/* phones: View on the left, Show flush right */}
          <div className="mb-1 flex items-center justify-between gap-2 text-xs text-[#2f2320] sm:hidden">
            {renderViewSelect("view-toggle", true)}
            <label className="flex items-center gap-1 whitespace-nowrap font-semibold">
              Show
              <div className="w-[58px]">
                <Dropdown
                  compact
                  dense
                  options={[25, 50, 100, "all"].map((n) => ({
                    value: String(n),
                    label: String(n),
                  }))}
                  selectedValue={String(
                    pageSize === Infinity ? "all" : pageSize
                  )}
                  onChange={(o) =>
                    setPageSize(o.value === "all" ? Infinity : +o.value)
                  }
                  menuAtPageLevel
                />
              </div>
            </label>
          </div>
          {/* Pinned to the top while the table scrolls, so Help me choose
              stays in reach without floating over the table. Phones: Help
              me choose, Filter, Download; desktop: Show left, the rest right */}
          <div className="sticky top-0 z-30 -mx-1 mb-3 flex items-center justify-between gap-2 bg-white px-1 py-2 text-xs text-[#2f2320] sm:mb-4 sm:text-sm">
            <div className="hidden sm:block">
              <label className="flex items-center gap-1.5 whitespace-nowrap font-semibold">
                Show
                <div className="w-[84px]">
                  <Dropdown
                    compact
                    options={[25, 50, 100, "all"].map((n) => ({
                      value: String(n),
                      label: String(n),
                    }))}
                    selectedValue={String(
                      pageSize === Infinity ? "all" : pageSize
                    )}
                    onChange={(o) =>
                      setPageSize(o.value === "all" ? Infinity : +o.value)
                    }
                    menuAtPageLevel
                  />
                </div>
              </label>
            </div>
            <div className="sm:hidden">{renderChoiceButton("choice-cta")}</div>
            <div className="flex items-center gap-2 sm:gap-3">
              <div className="hidden items-center gap-3 sm:flex">
                {renderChoiceButton("choice-cta-desktop")}
                {renderViewSelect("view-toggle-desktop")}
              </div>
              <div className="sm:hidden">
                {supportsSalarySort && renderPhoneSortButton()}
              </div>
              <button
                type="button"
                onClick={() => setFiltersOpen(true)}
                aria-label={
                  activeFilters > 0 ? `Filter (${activeFilters} on)` : "Filter"
                }
                className="relative flex h-8 w-8 flex-none items-center justify-center rounded-[10px] border-[1.5px] border-[#B52326] bg-[#fbeeec] text-[#B52326] hover:bg-[#f6dcd8] sm:hidden"
              >
                <SlidersHorizontal size={15} />
                {activeFilters > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute -right-1.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#B52326] px-1 text-[10px] font-extrabold text-white ring-2 ring-white"
                  >
                    {activeFilters}
                  </span>
                )}
              </button>
              {displayData.length > 0 && (
                <button
                  type="button"
                  onClick={downloadCsv}
                  aria-label="Download"
                  className="inline-flex h-8 w-8 flex-none items-center justify-center whitespace-nowrap rounded-[10px] border-[1.5px] border-[#B52326] bg-[#B52326] text-xs font-bold text-white hover:bg-[#9E1F22] sm:h-auto sm:w-auto sm:gap-1.5 sm:rounded-lg sm:px-2.5 sm:py-1.5 sm:text-sm"
                >
                  <Download size={15} />
                  <span className="hidden sm:inline">Download</span>
                </button>
              )}
            </div>
          </div>
        </>
      )}
      {isCombinedJosaaExam && sortConfig?.key === "choice" && picks && (
        <div
          ref={picksRef}
          className={`mb-3 flex scroll-mt-4 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-4 py-2.5 text-sm transition-colors duration-700 ${
            justUpdated
              ? "border-[#B52326] bg-[#fbeeec]"
              : "border-[#eaded8] bg-[#fffdfa]"
          }`}
        >
          <span className="font-bold text-[#5b1f20]">
            {justUpdated ? "List updated for your picks:" : "Your picks:"}
          </span>
          <span className="text-[#5b3a34]">
            {picks.length ? picks.join(" · ") : "anywhere, any branch"}
          </span>
          <button
            type="button"
            onClick={() => setBuilderOpen(true)}
            className="ml-auto font-bold text-[#B52326] underline underline-offset-2"
          >
            Change
          </button>
        </div>
      )}
      {isCombinedJosaaExam && sortConfig?.key === "choice" && choicePrefs && (
        <OrderNote prefs={choicePrefs} className="mb-3" />
      )}
      {sortOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-[rgba(36,18,14,.55)] sm:hidden"
          onClick={() => setSortOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Sort this list"
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-[20px] bg-white p-5 text-left shadow-[0_24px_56px_rgba(74,42,38,.16)]"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-['Lato',sans-serif] text-xl font-black text-[#2f2320]">
                Sort by
              </h2>
              <button
                type="button"
                onClick={() => setSortOpen(false)}
                aria-label="Close"
                className="rounded-lg p-1 text-[#7a635d] hover:bg-[#f3dcd8]"
              >
                <X size={20} />
              </button>
            </div>
            <div className="flex flex-col gap-2">
              {phoneSortOptions.map((o) => {
                const on = o.value === currentSortKey;
                return (
                  <button
                    key={o.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setSortConfig({ key: o.value, order: o.order || "asc" });
                      setSortOpen(false);
                    }}
                    className={`flex min-h-[48px] items-center justify-between rounded-xl border-[1.5px] px-4 text-[15px] font-bold transition ${
                      on
                        ? "border-[#B52326] bg-[#B52326] text-white"
                        : "border-[#e0cdc6] bg-[#fffdfa] text-[#2f2320] hover:border-[#B52326]"
                    }`}
                  >
                    {o.label}
                    {on && <span aria-hidden="true">✓</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {filtersOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-[rgba(36,18,14,.55)] sm:hidden"
          onClick={() => setFiltersOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Filter this table"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full flex-col rounded-t-[20px] bg-white p-5 text-left shadow-[0_24px_56px_rgba(74,42,38,.16)]"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-['Lato',sans-serif] text-xl font-black text-[#2f2320]">
                Filter this table
              </h2>
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                aria-label="Close"
                className="rounded-lg p-1 text-[#7a635d] hover:bg-[#f3dcd8]"
              >
                <X size={20} />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
              {renderJosaaCollegeGroupToggle()}
              {renderTableDropdowns()}
            </div>
            <div className="mt-4 flex items-center justify-between gap-3">
              <button
                type="button"
                disabled={!activeFilters}
                onClick={() => {
                  setJosaaCollegeGroup("all");
                  setPickCollege(null);
                  setPickBranch(null);
                  setPickState(null);
                }}
                className="text-sm font-bold text-[#7a635d] hover:text-[#2f2320] disabled:opacity-40"
              >
                Clear all
              </button>
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                className="rounded-[10px] bg-[#B52326] px-5 py-2.5 text-sm font-extrabold text-white hover:bg-[#9E1F22]"
              >
                Show {displayData.length.toLocaleString("en-IN")} results
              </button>
            </div>
          </div>
        </div>
      )}
      {builderOpen && (
        <ChoiceBuilder
          states={builderStates}
          branches={builderBranches}
          initial={choicePrefs}
          onDone={applyChoices}
          onClose={() => setBuilderOpen(false)}
        />
      )}
      {viewTip && !tour && (
        <CoachMarks
          steps={viewTipSteps}
          step={0}
          solo
          onNext={closeViewTip}
          onClose={closeViewTip}
        />
      )}
      {tour && (
        <CoachMarks
          steps={tourSteps}
          step={tour.step}
          solo={tour.solo}
          onNext={() => setTour((t) => ({ ...t, step: t.step + 1 }))}
          onClose={closeTour}
          clipTo={tableScrollRef}
        />
      )}
      {displayData.length > 0 ? (
        <div>
          {supportsCompare && compareSel.length > 0 ? (
            <div className="fixed bottom-5 left-1/2 z-40 flex w-max max-w-[95vw] -translate-x-1/2 items-center gap-4 rounded-full border border-[#eaded8] bg-white px-6 py-3.5 text-base shadow-lg">
              <span className="whitespace-nowrap font-semibold text-[#5b3a34]">
                {compareSel.length} of 3 picked
              </span>
              {compareSel.length >= 2 ? (
                <Link
                  href={`/compare?o=${compareSel
                    .map(
                      (x) =>
                        `${x.cid}~${String(x.program)
                          // greedy .* so nested parens strip too — dual-degree
                          // strings end "(5 Years, B.Tech and M.Tech (Dual
                          // Degree))" and [^)]* stopped at the inner ")"
                          .replace(/\s*\(\d+\s*Years?,.*\)$/, "")
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "-")
                          .replace(/^-+|-+$/g, "")}`
                    )
                    .join(",")}`}
                  className="inline-flex items-center whitespace-nowrap rounded-full bg-[#B52326] px-5 py-2 text-sm font-semibold text-white transition hover:bg-[#9E1F22]"
                >
                  Compare {compareSel.length} colleges →
                </Link>
              ) : (
                <span className="whitespace-nowrap text-sm text-[#7a635d]">
                  Pick one more to compare
                </span>
              )}
              <button
                type="button"
                onClick={() => setCompareSel([])}
                className="text-sm text-[#7a635d] underline hover:text-[#B52326]"
              >
                Clear
              </button>
            </div>
          ) : null}
          <div
            ref={tableScrollRef}
            onScroll={onTableScroll}
            className="hidden overflow-x-auto rounded-xl border border-[#eaded8] bg-white shadow-sm sm:block"
          >
            <table className={commonTableClass}>
              <thead>{renderTableHeader()}</thead>
              <tbody>{renderTableBody()}</tbody>
            </table>
          </div>
          <div className="sm:hidden">
            {supportsSalarySort && !isCombinedJosaaExam && renderPhoneSort()}
            <div className="space-y-2.5">{renderCards()}</div>
          </div>
        </div>
      ) : fullData.length > 0 ? (
        <div className="text-center py-10">
          <p className="text-xl text-gray-600">
            No results match your search term.
          </p>
        </div>
      ) : null}
      {displayData.length > rowLimit &&
        !isCombinedJosaaExam && ( // the combined list has its own selector
          <div className="flex justify-center mt-4">
            <button
              className="whitespace-nowrap rounded-lg bg-[#B52326] px-6 py-3 font-semibold text-white hover:bg-[#9E1F22]"
              onClick={() => setShowAllRows(true)}
            >
              Show More Recommendations
            </button>
          </div>
        )}
    </div>
  );
};

PredictedCollegesTable.propTypes = {
  isFullList: PropTypes.bool,
  mainRank: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  advRank: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  data: PropTypes.arrayOf(
    PropTypes.shape({
      "Institute ID": PropTypes.string, // For TNEA
      Institute: PropTypes.string.isRequired,
      Course: PropTypes.string, // TNEA-specific
      Category: PropTypes.string, // JoSAA rows carry Seat Type instead
      "Cutoff Marks": PropTypes.string, // TNEA-specific
      "Institute Type": PropTypes.string, // TNEA-specific
      State: PropTypes.string,
      "Academic Program Name": PropTypes.string,
      "Closing Rank": PropTypes.string,
      Quota: PropTypes.string,
      "Opening Rank": PropTypes.string,
      "College Type": PropTypes.string,
      "Management Type": PropTypes.string,
      "Median Salary": PropTypes.number,
      "Placed %": PropTypes.number,
      "NIRF Rank": PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    })
  ),
  fullData: PropTypes.array,
  exam: PropTypes.string.isRequired,
  searchTerm: PropTypes.string,
  onSearchChange: PropTypes.func,
};

export default PredictedCollegesTable;
