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
  const [[daily, now, before], [sections, states, devices, kinds]] =
    await Promise.all([
      batch(token, [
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
      ]),
      batch(token, [
        list("pagePath", "screenPageViews"),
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
      ]),
    ]);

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
  const sorted = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]);
  const periods = {};
  for (const id of IDS) {
    // page views by part of the site (the staff dashboard itself left out)
    const views = {};
    for (const r of inRange(sections, id)) {
      const first = r.pagePath.split(/[/?#]/)[1] || "";
      if (first === "dashboard") continue;
      const name = SECTIONS[first] || "Other pages";
      views[name] = (views[name] || 0) + r.screenPageViews;
    }
    const pairs = (rows, dim) =>
      inRange(rows, id)
        .filter((r) => r[dim] && r[dim] !== "(not set)")
        .map((r) => [r[dim], r.activeUsers])
        .sort((a, b) => b[1] - a[1]);
    periods[id] = {
      ...totals(now.find((r) => r.dateRange === id)),
      sections: sorted(views),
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
  };
}
