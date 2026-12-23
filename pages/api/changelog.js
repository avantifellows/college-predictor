import fs from "fs";
import path from "path";
import changelog from "../../content/changelog.json";
import stats from "../../content/changelog_stats.json";
import { allCounts } from "../../utils/futuresCounts.mjs";
import { PREDICTOR_EXAMS } from "../../utils/predictorRoutes";
import { setting, staffEmail, staffMember } from "../../utils/server/staff";

// What is on the site now, counted from the files it serves; once per server,
// since they only change with a deploy. Past months are the month-end
// counts in content/changelog_stats.json (scripts/build_changelog_stats.mjs).
let liveCounts = null;
function countsNow() {
  if (!liveCounts) {
    const read = (f) =>
      JSON.parse(
        fs.readFileSync(path.join(process.cwd(), "public", "data", f), "utf8")
      );
    liveCounts = allCounts({
      colleges: read("colleges/colleges.json"),
      exams: read("exams/exams.json"),
      careers: read("careers/careers.json"),
      predictorExams: PREDICTOR_EXAMS,
    });
  }
  return liveCounts;
}

// What's new on Futures (/changelog), for the people the staff dashboard
// admits: signed in with Google and on DASHBOARD_CONFIG, any role. The file
// lives outside public/, so this is the only way to read it.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") return res.status(405).json({ error: "method" });

  const email = await staffEmail(req, res);
  if (!email) return res.status(401).json({ error: "signed-out" });

  let access;
  try {
    access = setting("DASHBOARD_CONFIG");
  } catch (e) {
    console.error(`changelog: ${e.message}`);
    return res.status(500).json({ error: "load-failed" });
  }
  const me = staffMember(access, email);
  if (!me) return res.status(403).json({ error: "not-on-list", email });

  // the page still works without the numbers
  let numbers = null;
  try {
    numbers = { now: countsNow(), snapshots: stats.snapshots };
  } catch (e) {
    console.error(`changelog: counts failed: ${e.message}`);
  }

  const { upcoming, months } = changelog;
  return res
    .status(200)
    .json({ me: { name: me.name }, upcoming, months, numbers });
}
