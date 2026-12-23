// Everyone who uses futures.avantifellows.org, signed in or not, from Google
// Analytics (the site's tag, components/Analytics.js). The tag is the one
// avantifellows.org uses too (GA4 property "ViewTracker"), so every report
// keeps to Futures' own host name.
//
// The dashboard's service account reads it as a Viewer on that property,
// through the Google Analytics Data API (scope analytics.readonly).

const PROPERTY = "388416961";
const HOST = "futures.avantifellows.org";
const DAYS = 60; // visitors per day, for the chart

// first part of the path -> what a staff member would call it
const SECTIONS = {
  "": "Home",
  careers: "Careers",
  "career-quiz": "Career quiz",
  quiz: "Career quiz",
  colleges: "Colleges",
  compare: "Compare colleges",
  exams: "Exams",
  college_predictor: "College predictor",
  predictor: "College predictor",
  "batch-predict": "College predictor",
  josaa: "JoSAA mock allotment",
  "mock-allotment": "JoSAA mock allotment",
  mhtcet: "MHT CET mock allotment",
  scholarships: "Scholarships",
  scholarships_result: "Scholarships",
  "backup-exams": "Backup exams",
  backups: "Backup exams",
  "student-corner": "Student Corner",
  "get-started": "Get started",
  login: "Sign-in page",
  announcements: "Announcements",
  datasets: "Datasets",
  sections: "Sections",
};

// part name -> the first path segments that make it up
const PARTS = {};
for (const [seg, name] of Object.entries(SECTIONS))
  (PARTS[name] = PARTS[name] || []).push(seg);

const pathIs = (matchType, value) => ({
  filter: { fieldName: "pagePath", stringFilter: { matchType, value } },
});

const onFutures = {
  filter: {
    fieldName: "hostName",
    stringFilter: { matchType: "EXACT", value: HOST },
  },
};

const istDate = (d) =>
  new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

async function batch(token, requests) {
  const r = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/properties/${PROPERTY}:batchRunReports`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        requests: requests.map((q) => ({ dimensionFilter: onFutures, ...q })),
      }),
      // a slow GA must not hold up the dashboard; it is left out instead
      signal: AbortSignal.timeout(15000),
    }
  );
  const j = await r.json();
  if (!r.ok)
    throw new Error(`Google Analytics ${r.status}: ${j.error?.message}`);
  // each report as rows of { dimension values..., metric values... }
  return j.reports.map((rep) => {
    const dims = (rep.dimensionHeaders || []).map((h) => h.name);
    const mets = (rep.metricHeaders || []).map((h) => h.name);
    return (rep.rows || []).map((row) => ({
      ...Object.fromEntries(
        (row.dimensionValues || []).map((v, i) => [dims[i], v.value])
      ),
      ...Object.fromEntries(
        (row.metricValues || []).map((v, i) => [mets[i], Number(v.value)])
      ),
    }));
  });
}

// the periods the dashboard switches between (GA's own date words); "all"
// is the last 30 days. prev: the period each is compared with.
const RANGES = {
  all: { startDate: "29daysAgo", endDate: "today" },
  week: { startDate: "6daysAgo", endDate: "today" },
  today: { startDate: "today", endDate: "today" },
};
const PREV = {
  week: { startDate: "13daysAgo", endDate: "7daysAgo" },
  today: { startDate: "yesterday", endDate: "yesterday" },
};
const IDS = Object.keys(RANGES);
const TOTALS = ["activeUsers", "newUsers", "sessions", "screenPageViews"];

const totals = (r = {}) => ({
  visitors: r.activeUsers || 0,
  newVisitors: r.newUsers || 0,
  visits: r.sessions || 0,
  pageViews: r.screenPageViews || 0,
});

// Ranks students typed into the college predictor. Futures doesn't save
// them; the results page keeps them in its address (/college_predictor?
// exam=JoSAA&mainRank=...), which GA records, so this is every visitor, not
// only signed-in students, and can't be split by school.
const RANK_PAGE = "/college_predictor\\?(.*&)?(rank|mainRank|advRank)=[0-9].*";
const BANDS = [1e3, 5e3, 1e4, 25e3, 5e4, 1e5, 2e5, Infinity];
export const BAND_NAMES = [
  "Under 1,000",
  "1,000–5,000",
  "5,000–10,000",
  "10,000–25,000",
  "25,000–50,000",
  "50,000–1 lakh",
  "1–2 lakh",
  "Over 2 lakh",
];
// the exam's rank in the address, for the exams whose "rank" is a rank
// (BITSAT's and TNEA's are marks, MHT CET's a percentile)
const RANK_OF = [
  ["JEE Main", (q) => q.exam === "JoSAA" && q.mainRank],
  ["JEE Advanced", (q) => q.exam === "JoSAA" && q.advRank],
  ["NEET UG", (q) => q.exam === "NEETUG" && q.rank],
  ["CLAT", (q) => q.exam === "CLAT" && q.rank],
  ["KCET", (q) => q.exam === "KCET" && q.rank],
  ["JEE Main (JAC Delhi)", (q) => q.exam === "JEE Main-JAC" && q.rank],
];
// each exam's own category names, as the few everyone knows
const categoryOf = (c = "") => {
  const x = c.toUpperCase();
  if (/OBC|\bBC\b/.test(x)) return "OBC";
  if (/^SC|\bSC\b/.test(x)) return "SC";
  if (/^ST|\bST\b/.test(x)) return "ST";
  if (/EWS/.test(x)) return "EWS";
  if (/OPEN|GENERAL|^UR|^OC|^GM/.test(x)) return "General";
  return "Other";
};

function ranksFrom(rows) {
  // a person who changes a filter gets a new address with the same rank:
  // count each (exam, category, rank) once, at its most people
  const seen = new Map();
  for (const r of rows) {
    const q = Object.fromEntries(
      new URLSearchParams(r.pagePathPlusQueryString.split("?")[1] || "")
    );
    for (const [name, of] of RANK_OF) {
      const rank = Math.round(Number(of(q)));
      if (!(rank > 0)) continue;
      const key = [name, categoryOf(q.category), rank].join("|");
      seen.set(key, Math.max(seen.get(key) || 0, r.activeUsers));
    }
  }
  const exams = {};
  for (const [key, n] of seen) {
    const [exam, cat, rank] = key.split("|");
    const e = (exams[exam] = exams[exam] || {});
    for (const c of ["All", cat]) (e[c] = e[c] || []).push([Number(rank), n]);
  }
  const summary = (list) => {
    const bands = BANDS.map(() => 0);
    let n = 0;
    for (const [rank, k] of list) {
      bands[BANDS.findIndex((b) => rank < b)] += k;
      n += k;
    }
    // the middle rank entered
    list.sort((a, b) => a[0] - b[0]);
    let acc = 0;
    const median = list.find(([, k]) => (acc += k) >= n / 2)?.[0] || null;
    return { n, bands, median };
  };
  return Object.entries(exams)
    .map(([name, cats]) => ({
      name,
      cats: Object.fromEntries(
        Object.entries(cats).map(([c, list]) => [c, summary(list)])
      ),
    }))
    .filter((e) => e.cats.All.n >= 10)
    .sort((a, b) => b.cats.All.n - a.cats.All.n);
}

/** Counts only; nothing that names a person. */
export async function siteUsage(token) {
  // one report per list, over all three periods at once (GA adds a
  // "dateRange" dimension: date_range_0, _1, _2 in RANGES' order)
  const ranges = IDS.map((id) => ({ ...RANGES[id], name: id }));
  const list = (dimension, metric, extra = {}) => ({
    dateRanges: ranges,
    dimensions: [{ name: dimension }],
    metrics: [{ name: metric }],
    limit: 10000,
    ...extra,
  });
  // people per part of the site: one report each (GA can't group paths into
  // parts and still count each person once), five to a batch
  const parts = Object.entries(PARTS);
  const partReports = parts.map(([, segs]) => ({
    dateRanges: ranges,
    metrics: [{ name: "activeUsers" }],
    dimensionFilter: {
      andGroup: {
        expressions: [
          onFutures,
          {
            orGroup: {
              expressions: segs.flatMap((seg) =>
                seg === ""
                  ? [pathIs("EXACT", "/")]
                  : [
                      pathIs("EXACT", `/${seg}`),
                      pathIs("BEGINS_WITH", `/${seg}/`),
                    ]
              ),
            },
          },
        ],
      },
    },
  }));

  // GA serves at most 10 requests of a property at once (a batch of 5 counts
  // 5), so one batch at a time
  const [daily, now, before] = await batch(token, [
    {
      dateRanges: [{ startDate: `${DAYS - 1}daysAgo`, endDate: "today" }],
      dimensions: [{ name: "date" }],
      metrics: [{ name: "activeUsers" }],
      limit: DAYS + 5,
    },
    { dateRanges: ranges, metrics: TOTALS.map((name) => ({ name })) },
    {
      dateRanges: Object.entries(PREV).map(([id, r]) => ({
        ...r,
        name: id,
      })),
      metrics: TOTALS.map((name) => ({ name })),
    },
  ]);
  const [states, devices, kinds, rankRows] = await batch(token, [
    list("region", "activeUsers", {
      dimensionFilter: {
        andGroup: {
          expressions: [
            onFutures,
            {
              filter: {
                fieldName: "country",
                stringFilter: { matchType: "EXACT", value: "India" },
              },
            },
          ],
        },
      },
    }),
    list("deviceCategory", "activeUsers"),
    list("newVsReturning", "activeUsers"),
    {
      dateRanges: [RANGES.all],
      dimensions: [{ name: "pagePathPlusQueryString" }],
      metrics: [{ name: "activeUsers" }],
      dimensionFilter: {
        andGroup: {
          expressions: [
            onFutures,
            {
              filter: {
                fieldName: "pagePathPlusQueryString",
                stringFilter: { matchType: "FULL_REGEXP", value: RANK_PAGE },
              },
            },
          ],
        },
      },
      limit: 25000,
    },
  ]);
  const perPart = []; // in PARTS' order
  for (let i = 0; i < partReports.length; i += 5)
    perPart.push(...(await batch(token, partReports.slice(i, i + 5))));

  // visitors per day, oldest first, today last (IST, as GA reports it)
  const byDay = new Map(
    daily.map((r) => [
      `${r.date.slice(0, 4)}-${r.date.slice(4, 6)}-${r.date.slice(6)}`,
      r.activeUsers,
    ])
  );
  const days = [];
  for (let i = DAYS - 1; i >= 0; i--)
    days.push(istDate(new Date(Date.now() - i * 86400e3)));

  const inRange = (rows, id) => rows.filter((r) => r.dateRange === id);
  const periods = {};
  for (const id of IDS) {
    // people who opened each part of the site, most first
    const sections = parts
      .map(([name], k) => [
        name,
        perPart[k].find((r) => r.dateRange === id)?.activeUsers || 0,
      ])
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1]);
    const pairs = (rows, dim) =>
      inRange(rows, id)
        .filter((r) => r[dim] && r[dim] !== "(not set)")
        .map((r) => [r[dim], r.activeUsers])
        .sort((a, b) => b[1] - a[1]);
    periods[id] = {
      ...totals(now.find((r) => r.dateRange === id)),
      sections,
      states: pairs(states, "region").slice(0, 12),
      devices: pairs(devices, "deviceCategory"),
      kinds: pairs(kinds, "newVsReturning"),
    };
  }
  const prev = Object.fromEntries(
    Object.keys(PREV).map((id) => [
      id,
      totals(before.find((r) => r.dateRange === id)),
    ])
  );

  return {
    host: HOST,
    days,
    daily: days.map((d) => byDay.get(d) || 0),
    periods,
    prev,
    // ranks typed into the college predictor, last 30 days, by exam and
    // category: people per rank band, and the middle rank
    ranks: { bands: BAND_NAMES, exams: ranksFrom(rankRows) },
  };
}
