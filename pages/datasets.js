import React, { useEffect, useMemo, useState } from "react";
import Head from "next/head";
import { ChevronDown, Download, Search } from "lucide-react";
import { matchesQuery } from "../utils/search";
import useUrlParams from "../utils/useUrlParams";
import BackLink from "../components/BackLink";

// Rendered entirely from the PUBLIC manifest: what you see is exactly what is
// published (external_data_sources/open_data/publish.py). File titles follow
// "<Group> — <what it is>", and the page shows each group's official documents
// and extracted tables side by side — provenance by layout, not by prose.
const MANIFEST_URL =
  "https://storage.googleapis.com/avantifellows-open-data/manifest.json";

// national-scope groups float above the state alphabet
const NATIONAL = ["All India Quota", "All states", "NMC roster", "DCI roster"];

// what students actually type, mapped to datasets whose manifest text doesn't
// contain those words (JoSAA's blurb never says "JEE")
const SEARCH_ALIASES = {
  josaa: "jee main mains advanced iit nit iiit gfti btech engineering",
  neet: "medical mbbs bds dental aiq mcc",
  kcet: "karnataka kea engineering",
  mhtcet:
    "maharashtra mht cet mht-cet mhtcet cap engineering pharmacy architecture b.arch bdesign b.design percentile merit score cutoff all india seats out of state jee main neet",
  tgeapcet: "telangana eapcet eamcet engineering",
  gujcet: "gujarat acpc engineering pharmacy",
  tnea: "tamil nadu anna university engineering",
  wbjee: "west bengal engineering",
  keam: "kerala cee engineering architecture pharmacy",
  apeapcet: "andhra pradesh eamcet eapcet engineering",
  ojee: "odisha jee main mains btech engineering",
  clat: "law nlu llb",
  ducuet: "cuet du delhi university csas arts science commerce",
  bhuug: "cuet bhu banaras hindu university varanasi arts science commerce",
  icarug: "icar cuet agriculture horticulture forestry veterinary fisheries",
  allahabadug:
    "cuet allahabad prayagraj university uttar pradesh arts science commerce",
  cusbug: "cuet cusb south bihar gaya central university integrated law",
  jnuug:
    "cuet jnu jawaharlal nehru university foreign language french german japanese",
  jamiaug: "cuet jamia millia islamia jmi delhi languages",
  bitsat: "bits pilani goa hyderabad bitsat engineering pharmacy",
  jeeadv: "jee advanced iit marks rank crl obc sc st ews pwd marks vs rank",
  iiser: "iat science bs ms research",
  collegefees: "fees hostel mess tuition cost josaa kcet",
  nirf: "ranking rankings placement management mba iim business school",
  nmc: "mbbs medical seats",
  acpmec:
    "gujarat nursing physiotherapy paramedical optometry dental bds ayurveda bams homoeopathy bhms",
  moe: "board results class 10 12 cbse",
  // after-graduation and management sets (unused until published)
  ccmt: "gate mtech m.tech nit iiit postgraduate",
  gate: "gate graduate aptitude qualifying marks",
  coap: "gate mtech m.tech iit iisc",
  psu: "gate psu recruitment powergrid ongc nhpc bhel jobs",
  ipm: "ipmat jipmat iim integrated bba indore rohtak",
  cat: "cat iim mba percentile",
};

const fmtBytes = (b) =>
  b >= 1e6
    ? `${(b / 1e6).toFixed(1)} MB`
    : `${Math.max(1, Math.round(b / 1e3))} KB`;

const FileChip = ({ f }) => {
  const label = f.title.split(" — ").slice(1).join(" — ") || f.title;
  return (
    <a
      href={f.url}
      target="_blank"
      rel="noopener noreferrer"
      title={
        f.columns_removed
          ? `${f.path
              .split("/")
              .pop()} — personal-identifier columns removed: ${f.columns_removed.join(
              ", "
            )}`
          : f.path.split("/").pop()
      }
      className={`group inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm transition hover:shadow-sm ${
        f.kind === "raw"
          ? "border-[#D77C11]/40 bg-[#FFB763]/15 text-[#8a5209] hover:border-[#D77C11]/70"
          : "border-[#1F9E8F]/25 bg-[#1F9E8F]/5 text-[#166f64] hover:border-[#1F9E8F]/60"
      }`}
    >
      <span className="truncate">{label}</span>
      <span className="shrink-0 font-mono text-xs opacity-60">
        {f.format} · {fmtBytes(f.bytes)}
      </span>
      <Download
        size={13}
        className="shrink-0 opacity-50 group-hover:opacity-100"
      />
    </a>
  );
};

const GroupRow = ({ group, files, noteMissingSource }) => {
  const raw = files.filter((f) => f.kind === "raw");
  const extracted = files.filter((f) => f.kind === "extracted");
  return (
    <div className="grid gap-2 border-b border-[#f0e6de] px-4 py-3 last:border-b-0 sm:grid-cols-[11rem_1fr] sm:gap-4">
      <p className="pt-1 font-semibold text-[#332724]">{group}</p>
      <div className="flex min-w-0 flex-col gap-1.5">
        {raw.length === 0 && noteMissingSource && (
          <p className="text-xs italic text-[#9b8a82]">
            Original document not archived.
          </p>
        )}
        {raw.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {raw.map((f) => (
              <FileChip key={f.path} f={f} />
            ))}
          </div>
        )}
        {extracted.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {extracted.map((f) => (
              <FileChip key={f.path} f={f} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

const DatasetCard = ({ ds, defaultOpen }) => {
  const [open, setOpen] = useState(defaultOpen);
  // search-match and #hash arrival open cards after mount
  useEffect(() => setOpen(defaultOpen), [defaultOpen]);
  const groups = {};
  for (const f of ds.files) {
    const g = f.title.split(" — ")[0];
    (groups[g] = groups[g] || []).push(f);
  }
  const order = Object.keys(groups).sort((a, b) => {
    const na = NATIONAL.findIndex((n) => a.startsWith(n));
    const nb = NATIONAL.findIndex((n) => b.startsWith(n));
    if (na >= 0 !== nb >= 0) return na >= 0 ? -1 : 1;
    if (na >= 0 && nb >= 0) return na - nb;
    return a.localeCompare(b);
  });
  return (
    <div
      id={ds.id}
      className="mt-4 scroll-mt-4 overflow-hidden rounded-xl border border-[#eaded8] bg-white shadow-sm"
    >
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-[#fdf8f4]"
      >
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="text-lg font-bold text-[#332724]">{ds.title}</span>
          <span className="font-mono text-sm text-[#685851]">
            {ds.files.length} {ds.files.length === 1 ? "file" : "files"}
          </span>
        </span>
        <ChevronDown
          size={20}
          className={`shrink-0 text-[#685851] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>
      {open && (
        <>
          <p className="border-b border-t border-[#f0e6de] px-4 py-2.5 text-sm italic text-[#685851]">
            {ds.blurb}
            {ds.source && (
              <>
                {" "}
                Official source:{" "}
                <a
                  href={ds.source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-[#B52326]"
                >
                  {ds.source.label}
                </a>
                .
              </>
            )}
          </p>
          {order.map((g) => (
            <GroupRow
              key={g}
              group={g}
              files={groups[g]}
              noteMissingSource={ds.note_missing_source}
            />
          ))}
        </>
      )}
    </div>
  );
};

export default function Datasets() {
  const [manifest, setManifest] = useState(null);
  const [error, setError] = useState(null);
  // the search lives in the URL, so a filtered list can be shared
  const [params, setParam] = useUrlParams({ q: "" });
  const q = params.q;
  const setQ = (v) => setParam("q", v);

  // /datasets#clat — open and scroll to that dataset's card
  const [hashId, setHashId] = useState(null);
  useEffect(() => {
    const h = window.location.hash.replace("#", "");
    if (h) setHashId(h);
  }, []);
  useEffect(() => {
    if (manifest && hashId) {
      const el = document.getElementById(hashId);
      if (el) el.scrollIntoView({ behavior: "smooth" });
    }
  }, [manifest, hashId]);

  useEffect(() => {
    fetch(`${MANIFEST_URL}?t=${Date.now()}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(setManifest)
      .catch(() => setError("Could not load the dataset list right now."));
  }, []);

  return (
    <div className="min-h-screen pb-16">
      <Head>
        <title>Open Datasets - Futures</title>
        <meta
          name="description"
          content="Download the public admissions data behind this site: official counselling documents and the tables extracted from them. CC BY 4.0."
        />
      </Head>

      <div className="mx-auto max-w-4xl px-4 pt-6">
        <div className="mb-3">
          <BackLink />
        </div>
        <div className="rounded-2xl border border-[#eaded8] bg-white p-6 shadow-sm">
          <h1 className="text-2xl font-bold text-[#332724]">Open Datasets</h1>
          <p className="mt-2 text-[#685851]">
            The public data behind our work: admissions cutoffs, institution
            directories, rankings and education statistics. Official documents,
            and the tables we extracted from them. Free to download and reuse
            (CC BY 4.0, attribution appreciated).
          </p>
          <p className="mt-2 text-[#685851]">
            Note: Cutoffs shift every year. Verify with the official counselling
            authority before acting on any number.
          </p>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-[#eaded8] bg-white px-4 py-3 shadow-sm">
          <span className="text-sm font-semibold uppercase tracking-wide text-[#332724]">
            Legend
          </span>
          <span className="inline-flex items-center gap-2 text-sm text-[#8a5209]">
            <span className="h-3.5 w-6 rounded border border-[#D77C11]/40 bg-[#FFB763]/25" />
            Official document
          </span>
          <span className="inline-flex items-center gap-2 text-sm text-[#166f64]">
            <span className="h-3.5 w-6 rounded border border-[#1F9E8F]/40 bg-[#1F9E8F]/10" />
            Extracted table
          </span>
          <span className="text-sm text-[#685851]">
            Personal-identifier columns (names, roll numbers) are removed from
            extracted tables before publishing.
          </span>
        </div>

        {error && (
          <p className="mt-6 rounded-xl border border-[#eaded8] bg-white p-4 text-center text-[#8a1b1d]">
            {error}
          </p>
        )}
        {!manifest && !error && (
          <p className="mt-6 text-center text-[#685851]">Loading…</p>
        )}

        {manifest && (
          <div className="relative mt-6">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#b9a8a2]"
            />
            {/* same control sizing as the site's dropdowns (48px) */}
            <input
              type="text"
              value={q}
              onChange={(ev) => setQ(ev.target.value)}
              placeholder="Search datasets and files"
              className="h-12 w-full rounded-xl border border-[#d8c7c1] bg-[#fffdfa] pl-9 pr-3 text-[#2f2320] shadow-sm outline-none transition placeholder:text-[#7a6159] focus:border-[#b52326] focus:ring-[3px] focus:ring-[#b52326]/[0.12]"
            />
          </div>
        )}

        {(() => {
          // every typed word must appear somewhere in the dataset's text
          // (title, blurb, file titles, or its search aliases)
          const matches = (d) =>
            matchesQuery(
              [
                d.title,
                d.blurb,
                d.id,
                SEARCH_ALIASES[d.id] || "",
                ...d.files.map((f) => f.title),
              ],
              q
            );
          const all = (
            Array.isArray(manifest?.datasets) ? manifest.datasets : []
          ).filter(matches);
          return [
            ["admissions", "Admissions and counselling"],
            ["education-statistics", "Institutions and education statistics"],
          ].map(([cat, heading]) => {
            const list = all.filter(
              (d) => (d.category || "admissions") === cat
            );
            if (!list.length) return null;
            return (
              <div key={cat} className="mt-8">
                <h2 className="mb-1 text-lg font-bold uppercase tracking-wide text-[#332724]">
                  {heading}
                </h2>
                {list.map((ds) => (
                  <DatasetCard
                    key={ds.id}
                    ds={ds}
                    // a search that narrows to one dataset opens it; a broad
                    // search keeps the list scannable
                    defaultOpen={
                      (q.trim() !== "" && all.length === 1) || ds.id === hashId
                    }
                  />
                ))}
              </div>
            );
          });
        })()}

        {manifest && (
          <p className="mt-6 text-center text-xs text-[#685851]">
            Updated {manifest.generated}. Found a problem?{" "}
            <a
              className="underline"
              href="https://github.com/avantifellows/college-predictor/issues"
              target="_blank"
              rel="noopener noreferrer"
            >
              Open an issue.
            </a>
          </p>
        )}
      </div>
    </div>
  );
}
