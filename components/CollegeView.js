import StarButton from "./StarButton";
import Link from "next/link";
import {
  CalendarDays,
  ExternalLink,
  Globe,
  MapPin,
  Medal,
  Users,
  UserRound,
} from "lucide-react";
import BackLink from "./BackLink";
import {
  Dash,
  NirfCell,
  NirfTrend,
  ProgramsTable,
  fmtFee,
  ugPrograms,
  fmtSalary,
  nirfListLabel,
} from "./collegeShared";

// the predictor, opened on the counselling this college admits through
// (its card's `counselling` text), so the student doesn't start from the
// stream question
const COUNSELLING_TO_EXAM = [
  [/^JoSAA/, "JoSAA"],
  [/^MCC/, "NEETUG"],
  [/^MHT-CET/, "MHT CET"],
  [/^TNEA/, "TNEA"],
  [/^AP-EAPCET/, "AP EAPCET"],
  [/^TG-EAPCET/, "TGEAPCET"],
  [/^ACPC/, "GUJCET"],
  [/^ACPMEC/, "ACPMEC Nursing"],
  [/^KEA/, "KCET"],
  [/^UPTAC/, "UPTAC"],
  [/^HBTU/, "HBTU"],
  [/^WBJEE/, "WBJEE"],
  [/^CEE Kerala/, "KEAM"],
  [/^OJEE/, "OJEE"],
  [/^ICAR-UG/, "ICAR-UG"],
  [/\(CUET/, "CUET"],
  [/^CLAT/, "CLAT"],
  [/^JAC Chandigarh/, "JAC Chandigarh"],
  // not IIIT-Delhi's "JAC Delhi (own merit list)": the predictor leaves it out
  [/^JAC Delhi$/, "JEE Main-JAC"],
  [/^GGSIPU/, "GGSIPU"],
  [/^MP DTE/, "MP DTE"],
  [/^BCECEB \(UGEAC\)/, "Bihar UGEAC"],
  [/^BITS/, "BITSAT"],
];
const predictorHref = (counselling) => {
  const hit = COUNSELLING_TO_EXAM.find(([re]) =>
    re.test(String(counselling || ""))
  );
  return hit ? `/predictor?exam=${encodeURIComponent(hit[1])}` : "/predictor";
};

// counsellings with no exam page (TNEA admits on Class 12 marks): their chip
// goes to the predictor instead of an empty exam search
const EXAM_CHIP_HREF = {
  TNEA: "/predictor?exam=TNEA",
  // the IIMs' tests: the Exams tab names its IPMAT cards differently
  "IPMAT Indore": "/exams/ipm-at-indore-ranchi",
  "IPMAT Rohtak": "/exams/ipm-at-rohtak",
  JIPMAT: "/exams/jipmat",
  // each IIM's own test has its own card
  "IIMB UG Admissions Test": "/exams/iimb-ug-admissions-test",
  "IIMK BMS Aptitude Test": "/exams/iimk-bms-aptitude-test",
  // law colleges' tests (NIRF-Law cards, data-sources/law_programmes.csv)
  AILET: "/exams/ailet",
  SLAT: "/exams/slat",
  "AIL-LET": "/exams/ail-let",
};
// cards no College Predictor covers (the IIMs, these law colleges and the
// colleges in data-sources/curated_programmes.csv admit on their own test, a
// state test or Class 12 marks)
const NO_PREDICTOR = new Set([
  "IIM admissions",
  "Law admissions",
  "College admissions",
  // Bihar's BCECE courses (nursing, pharmacy, agriculture): cards only
  "BCECEB (BCECE)",
]);

// What a college page shows (pages/colleges/[slug].js loads the data):
// who it is, a row of fact cards, then exams, programmes, placements,
// rankings and fees. Pure, so scripts/check-pages can render every college.

const InfoCard = ({ icon: Icon, label, children }) => (
  <div className="flex items-start gap-2 rounded-xl border border-[#eaded8] bg-white px-3 py-2.5 sm:gap-3 sm:px-4 sm:py-3">
    <Icon size={17} className="mt-0.5 shrink-0 text-[#B52326]" />
    <div className="min-w-0">
      <div className="text-[10px] font-bold uppercase tracking-wide text-[#8f2e31] sm:text-[11px]">
        {label}
      </div>
      <div className="mt-0.5 break-words text-[13px] font-semibold text-[#2f2320] sm:text-sm">
        {children}
      </div>
    </div>
  </div>
);

const Section = ({ title, children }) => (
  <section className="mt-6 rounded-2xl border border-[#eaded8] bg-white p-4 sm:p-6">
    <h2 className="mb-3 text-lg font-black text-[#2f2320]">{title}</h2>
    {children}
  </section>
);

// a big number with a small label: the placement / fee headline figures
const Stat = ({ label, value }) => (
  <div className="rounded-xl bg-[#fdf6f4] px-3 py-3 sm:px-4">
    <div className="text-xl font-black tabular-nums text-[#2f2320] sm:text-2xl">
      {value ?? <Dash />}
    </div>
    <div className="mt-0.5 text-xs leading-snug text-[#6d5550]">{label}</div>
  </div>
);

// who the placement numbers are about, in plain words
const cohortOf = (pl) =>
  pl.source?.includes("Medical")
    ? "MBBS"
    : pl.source?.includes("3-year")
    ? "3-year degree"
    : pl.source?.includes("5-year")
    ? "5-year degree"
    : pl.includes_dual_degree
    ? "4- and 5-year"
    : "4-year degree";

// An IIM's MBA, or the M.Tech and other master's a college admits to on
// GATE: after a degree, so below the after-Class-12 programmes, smaller and
// folded shut (open on a card with nothing after Class 12)
const LaterPg = ({ c, list, open }) => {
  const pl = c.mba_placement;
  const gate = list.some((p) => p.gate_score_label);
  return (
    <details
      open={open}
      className="group mt-6 rounded-2xl border border-dashed border-[#e3d1cb] bg-[#fdf8f6] p-4 sm:p-5"
    >
      <summary className="cursor-pointer select-none text-sm font-bold text-[#5b3a34]">
        {gate
          ? `Later: M.Tech and other master's (${list.length})`
          : "Later: MBA at this IIM"}{" "}
        <span className="font-normal text-[#6d5550]">
          {gate
            ? "(postgraduate, after a B.Tech or other bachelor's degree, on the GATE score)"
            : "(postgraduate, after a bachelor's degree)"}
        </span>
      </summary>
      <div className="mt-3 overflow-x-auto">
        <ProgramsTable c={c} list={list} />
      </div>
      {gate && c.programs.pg_note ? (
        <p className="mt-2 text-xs text-[#6d5550]">
          {c.programs.pg_note}{" "}
          <Link
            href="/exams/gate"
            className="font-semibold text-[#8f2e31] hover:underline"
          >
            About GATE
          </Link>
        </p>
      ) : null}
      {pl ? (
        <div className="mt-3 text-sm text-[#5b3a34]">
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <span>
              Median salary{" "}
              <b className="tabular-nums">{fmtSalary(pl.median_salary)}</b>
            </span>
            {pl.percentage_placed != null ? (
              <span>
                Placed in a job{" "}
                <b className="tabular-nums">{pl.percentage_placed}%</b>
              </span>
            ) : null}
            {pl.first_year_intake != null ? (
              <span>
                MBA seats <b className="tabular-nums">{pl.first_year_intake}</b>
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-[#6d5550]">
            2-year MBA graduates, {pl.academic_year} · NIRF {pl.ranking_year}.
            What MBA students earned, not a figure for a programme you join
            after Class 12.
          </p>
        </div>
      ) : null}
    </details>
  );
};

// A university whose engineering seats are its campus colleges' own
// counselling codes (Anna University's CEG / ACT / MIT on TNEA): links to
// those cards, which carry the programmes and closing ranks. campus_subject
// names another subject (Bihar Agricultural University's colleges)
const CampusColleges = ({ c, hrefOf }) => (
  <Section title={`${c.campus_subject || "Engineering"} admissions`}>
    <p className="text-sm text-[#5b3a34]">
      {c.campus_subject || "Engineering"} admissions are through its campus
      colleges. Each has its own page with programmes and closing ranks:
    </p>
    <ul className="mt-3 space-y-1.5">
      {c.campus_colleges.map((x) => {
        const href = hrefOf ? hrefOf(x.college_id) : null;
        return (
          <li key={x.college_id} className="text-sm">
            {href ? (
              <Link
                href={href}
                className="font-semibold text-[#8f2e31] underline decoration-[#e3d1cb] underline-offset-2 hover:decoration-[#8f2e31]"
              >
                {x.name}
              </Link>
            ) : (
              <span className="font-semibold text-[#332724]">{x.name}</span>
            )}
          </li>
        );
      })}
    </ul>
  </Section>
);

export default function CollegeView({
  c,
  back = "/colleges",
  backSlot,
  hrefOf,
}) {
  const ug = ugPrograms(c);
  const pg = c.programs.list.filter((p) => p.postgrad);
  const place = c.state
    ? `${c.district ? `${c.district}, ` : ""}${c.state}`
    : null;
  const website = c.website
    ? c.website.startsWith("http")
      ? c.website
      : `https://${c.website}`
    : null;
  const kind = [c.ownership, c.counselling].filter(Boolean).join(" · ");

  return (
    <div className="min-h-screen bg-[#fdf8f6] px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-5xl">
        {backSlot || <BackLink href={back}>All colleges</BackLink>}

        <div className="mt-4 rounded-2xl border border-[#eaded8] bg-white p-4 sm:p-6">
          <div className="text-xs font-black uppercase tracking-wide text-[#B52326]">
            College
          </div>
          <div className="mt-1 flex items-start justify-between gap-3">
            <h1 className="text-2xl font-black leading-tight text-[#2f2320] sm:text-3xl">
              {c.display_name}
            </h1>
            <StarButton
              kind="college"
              id={c.college_id}
              label={c.display_name}
              extra={{
                aishe_code: c.aishe_code,
                meta: [c.district, c.state].filter(Boolean).join(", "),
              }}
              className="shrink-0"
            />
          </div>
          {kind ? <p className="mt-1 text-sm text-[#6d5550]">{kind}</p> : null}
          {c.disciplines?.length ? (
            <p className="mt-1 text-sm text-[#6d5550]">
              {c.disciplines.join(" · ")}
            </p>
          ) : null}

          <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-3">
            <InfoCard icon={MapPin} label="Location">
              {place || <Dash />}
            </InfoCard>
            <InfoCard icon={Medal} label="NIRF rank">
              {c.nirf ? <NirfCell nirf={c.nirf} /> : <Dash />}
            </InfoCard>
            <InfoCard icon={CalendarDays} label="Established">
              {c.year_established || <Dash />}
            </InfoCard>
            <InfoCard icon={Users} label="First-year intake">
              {c.placement?.first_year_intake ?? <Dash />}
            </InfoCard>
            <InfoCard icon={UserRound} label="Women among students">
              {c.ug_gender ? `${c.ug_gender.female_pct}%` : <Dash />}
            </InfoCard>
            <InfoCard icon={Globe} label="Official website">
              {website ? (
                <a
                  href={website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#8f2e31] hover:underline"
                >
                  {c.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                  <ExternalLink size={12} />
                </a>
              ) : (
                <Dash />
              )}
            </InfoCard>
          </div>
        </div>

        {c.entrance_exams?.length ? (
          <Section title="Entrance exams">
            <div className="flex flex-wrap gap-2">
              {c.entrance_exams.map((e) =>
                // a test with no Exams-tab card (a state law test, a
                // university's own): its official admission page
                c.exam_sources?.[e] ? (
                  <a
                    key={e}
                    href={c.exam_sources[e]}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Official admission page"
                    className="rounded-full border border-[#e3d1cb] bg-[#fffdfa] px-3 py-1 text-sm font-semibold text-[#5b3a34] transition hover:border-[#8f2e31] hover:text-[#8f2e31]"
                  >
                    {e} ↗
                  </a>
                ) : (
                  <Link
                    key={e}
                    href={
                      EXAM_CHIP_HREF[e] || `/exams?q=${encodeURIComponent(e)}`
                    }
                    className="rounded-full border border-[#e3d1cb] bg-[#fffdfa] px-3 py-1 text-sm font-semibold text-[#5b3a34] transition hover:border-[#8f2e31] hover:text-[#8f2e31]"
                  >
                    {e}
                  </Link>
                )
              )}
            </div>
            {NO_PREDICTOR.has(c.counselling) ? null : (
              <Link
                href={predictorHref(c.counselling)}
                className="mt-3 inline-block text-sm font-semibold text-[#8f2e31] hover:underline"
              >
                Check your chances in the College Predictor
              </Link>
            )}
          </Section>
        ) : null}

        {ug.length ? (
          <Section
            title={`${pg.length ? "After Class 12" : "Programmes offered"} (${
              ug.length
            })`}
          >
            <div className="overflow-x-auto">
              <ProgramsTable c={c} list={ug} />
            </div>
          </Section>
        ) : c.ug_route === false ? (
          <Section title="After Class 12">
            <p className="text-sm text-[#5b3a34]">
              {c.ug_route_note ||
                "No programme here you can join after Class 12. This IIM admits graduates only, to its MBA."}{" "}
              {c.ug_route_source ? (
                <a
                  href={c.ug_route_source}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-[#7a6159] underline hover:text-[#8f2e31]"
                >
                  Source
                </a>
              ) : null}
            </p>
          </Section>
        ) : null}

        {c.campus_colleges?.length ? (
          <CampusColleges c={c} hrefOf={hrefOf} />
        ) : null}

        {pg.length || c.mba_placement ? (
          <LaterPg
            c={c}
            list={pg}
            open={c.ug_route === false || (!ug.length && pg.length > 0)}
          />
        ) : null}

        {c.placement ? (
          <Section title="Placements">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
              <Stat
                label="Median salary"
                value={fmtSalary(c.placement.median_salary)}
              />
              <Stat
                label="Placed or in higher studies"
                value={
                  c.placement.percentage_with_outcome != null
                    ? `${c.placement.percentage_with_outcome}%`
                    : null
                }
              />
              <Stat
                label="Placed in a job"
                value={
                  c.placement.percentage_placed != null
                    ? `${c.placement.percentage_placed}%`
                    : null
                }
              />
              <Stat
                label="Students placed"
                value={c.placement.students_placed}
              />
            </div>
            <p className="mt-3 text-xs text-[#6d5550]">
              {cohortOf(c.placement)} graduates, {c.placement.academic_year} ·
              NIRF {c.placement.ranking_year}
            </p>
          </Section>
        ) : null}

        {c.nirf || c.naac?.grade ? (
          <Section title="Rankings">
            <div className="grid gap-5 sm:grid-cols-[14rem_1fr] sm:gap-8">
              <div className="space-y-3">
                {c.nirf ? (
                  <div>
                    <div className="text-3xl font-black text-[#2f2320]">
                      {c.nirf.latest_band
                        ? c.nirf.latest_band.band
                        : `#${c.nirf.rank}`}
                    </div>
                    <div className="text-xs text-[#6d5550]">
                      NIRF {nirfListLabel(c.nirf.category)},{" "}
                      {c.nirf.latest_band
                        ? c.nirf.latest_band.year
                        : c.nirf.ranking_year}
                    </div>
                  </div>
                ) : null}
                {c.naac?.grade ? (
                  <div>
                    <div className="text-xl font-black text-[#2f2320]">
                      {c.naac.grade}
                    </div>
                    <div className="text-xs text-[#6d5550]">NAAC grade</div>
                  </div>
                ) : null}
              </div>
              {c.nirf?.rank_history?.length > 1 ? (
                <div>
                  <NirfTrend
                    history={[...c.nirf.rank_history]
                      .sort((x, y) => y.year - x.year)
                      .slice(0, 4)}
                  />
                  <p className="mt-2 text-xs text-[#6d5550]">
                    Bars show the NIRF score out of 100.
                  </p>
                </div>
              ) : null}
            </div>
          </Section>
        ) : null}

        {c.fees ? (
          <Section title={`Fees (${c.fees.cycle})`}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
              <Stat
                label="Tuition and institute fees, per year"
                value={fmtFee(c.fees.annual_fee)}
              />
              {c.fees.annual_hostel_mess != null ? (
                <Stat
                  label="Hostel and mess, per year"
                  value={fmtFee(c.fees.annual_hostel_mess)}
                />
              ) : null}
              {c.fees.annual_fee_waived != null ? (
                <Stat
                  label="With SC/ST/PwD tuition waiver"
                  value={fmtFee(c.fees.annual_fee_waived)}
                />
              ) : null}
            </div>
            <p className="mt-3 text-xs text-[#6d5550]">
              First-year figures. Later years are usually lower.{" "}
              {c.fees.source_url ? (
                <a
                  href={c.fees.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-[#8f2e31]"
                >
                  Source
                </a>
              ) : null}
            </p>
          </Section>
        ) : null}
      </div>
    </div>
  );
}
