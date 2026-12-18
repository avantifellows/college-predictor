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

/** Counts only; nothing that names a person. */
export async function siteUsage(token) {
  const last30 = [{ startDate: "29daysAgo", endDate: "today" }];
  const [[daily, week, month, sections, states], [devices, kinds]] =
    await Promise.all([
      batch(token, [
        {
          dateRanges: [{ startDate: `${DAYS - 1}daysAgo`, endDate: "today" }],
          dimensions: [{ name: "date" }],
          metrics: [{ name: "activeUsers" }],
          limit: DAYS + 5,
        },
        {
          dateRanges: [{ startDate: "6daysAgo", endDate: "today" }],
          metrics: [{ name: "activeUsers" }, { name: "newUsers" }],
        },
        {
          dateRanges: last30,
          metrics: [
            { name: "activeUsers" },
            { name: "newUsers" },
            { name: "sessions" },
            { name: "screenPageViews" },
          ],
        },
        {
          dateRanges: last30,
          dimensions: [{ name: "pagePath" }],
          metrics: [{ name: "screenPageViews" }],
          limit: 2000,
        },
        {
          dateRanges: last30,
          dimensions: [{ name: "region" }],
          metrics: [{ name: "activeUsers" }],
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
          orderBys: [{ metric: { metricName: "activeUsers" }, desc: true }],
          limit: 12,
        },
      ]),
      batch(token, [
        {
          dateRanges: last30,
          dimensions: [{ name: "deviceCategory" }],
          metrics: [{ name: "activeUsers" }],
        },
        {
          dateRanges: last30,
          dimensions: [{ name: "newVsReturning" }],
          metrics: [{ name: "activeUsers" }],
        },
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

  // page views by part of the site (the staff dashboard itself left out)
  const views = {};
  for (const r of sections) {
    const first = r.pagePath.split(/[/?#]/)[1] || "";
    if (first === "dashboard") continue;
    const name = SECTIONS[first] || "Other pages";
    views[name] = (views[name] || 0) + r.screenPageViews;
  }

  const m = month[0] || {};
  const w = week[0] || {};
  return {
    host: HOST,
    month: {
      visitors: m.activeUsers || 0,
      newVisitors: m.newUsers || 0,
      visits: m.sessions || 0,
      pageViews: m.screenPageViews || 0,
    },
    week: { visitors: w.activeUsers || 0, newVisitors: w.newUsers || 0 },
    days,
    daily: days.map((d) => byDay.get(d) || 0),
    sections: Object.entries(views).sort((a, b) => b[1] - a[1]),
    states: states
      .filter((r) => r.region && r.region !== "(not set)")
      .map((r) => [r.region, r.activeUsers]),
    devices: devices.map((r) => [r.deviceCategory, r.activeUsers]),
    kinds: kinds
      .filter((r) => r.newVsReturning && r.newVsReturning !== "(not set)")
      .map((r) => [r.newVsReturning, r.activeUsers]),
  };
}
