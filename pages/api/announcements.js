import fs from "fs/promises";
import path from "path";
import { normaliseRows, parseCsv, todayIST } from "../../utils/announcements";
import { slugMap } from "../../utils/collegesData";

// The "Futures Announcements" sheet, published to the web as CSV (File →
// Share → Publish to web → the Main tab → CSV, 10 Dec 2026). Edits there
// reach the site within CACHE_TTL_MS, with no deploy. When Google is down
// the copy in public/data/announcements stands in. The URL is not a secret
// (published = public); it lives here because Amplify's env vars don't
// reach API routes unless amplify.yml writes them out.
const SHEET_CSV_URL =
  process.env.ANNOUNCEMENTS_CSV_URL ||
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vR9jfT8WvuzBxRCB7UDVtHZSdxpfFFRUdFF2dZzQO6u6SDMZCxfmSYfEqpgYPzqqxf4TWte2zuMwUcF/pub?gid=0&single=true&output=csv";
const CACHE_TTL_MS = 15 * 60 * 1000;
let cache = { rows: null, fetchedAt: 0, source: null };

const ROOT = process.cwd();
let cards = null;
const examCards = async () => {
  if (!cards) {
    cards = JSON.parse(
      await fs.readFile(
        path.join(ROOT, "public", "data", "exams", "exams.json"),
        "utf8"
      )
    );
  }
  return cards;
};

// the Colleges tab's names and page addresses, for a College row's
// "College details" link; read once, and only when a row needs it
let collegeIndex = null;
const collegeCards = async () => {
  if (!collegeIndex) {
    const all = JSON.parse(
      await fs.readFile(
        path.join(ROOT, "public", "data", "colleges", "colleges.json"),
        "utf8"
      )
    );
    const slugs = slugMap(all);
    collegeIndex = all.map((c) => ({
      name: c.display_name,
      aka: c.aka || [],
      href: `/colleges/${slugs[c.college_id]}`,
    }));
  }
  return collegeIndex;
};

const readLocal = async () =>
  parseCsv(
    await fs.readFile(
      path.join(ROOT, "public", "data", "announcements", "announcements.csv"),
      "utf8"
    )
  );

const fetchSheet = async () => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const r = await fetch(SHEET_CSV_URL, { signal: controller.signal });
    if (!r.ok) throw new Error(`sheet responded ${r.status}`);
    const rows = parseCsv(await r.text());
    // a sign-in page or an emptied sheet is not the announcements
    if (!rows.length || !rows[0].some((h) => /^\s*topic\s*$/i.test(h)))
      throw new Error("sheet has no Topic column");
    return rows;
  } finally {
    clearTimeout(timeout);
  }
};

async function sheetRows() {
  const now = Date.now();
  if (cache.rows && now - cache.fetchedAt < CACHE_TTL_MS) return cache;
  let rows = null;
  let source = "local";
  if (SHEET_CSV_URL) {
    try {
      rows = await fetchSheet();
      source = "sheet";
    } catch (err) {
      console.error("Announcements sheet fetch failed:", err.message);
      // the last good copy of the sheet beats the one in the repo
      if (cache.rows && cache.source === "sheet") {
        cache = { ...cache, fetchedAt: now };
        return cache;
      }
    }
  }
  if (!rows) rows = await readLocal();
  cache = { rows, fetchedAt: now, source };
  return cache;
}

export default async function handler(req, res) {
  try {
    const { rows, source } = await sheetRows();
    const hasCollegeRow = rows.some((r) =>
      r.some((x) => /^\s*college\s*$/i.test(x))
    );
    let colleges = [];
    if (hasCollegeRow) {
      // no college links beats no announcements
      colleges = await collegeCards().catch((err) => {
        console.error("Announcements: colleges.json unreadable:", err.message);
        return [];
      });
    }
    const announcements = normaliseRows(
      rows,
      await examCards(),
      todayIST(),
      colleges
    );
    res.setHeader("X-Announcements-Source", source);
    res.setHeader(
      "Cache-Control",
      "public, s-maxage=900, stale-while-revalidate=3600"
    );
    return res.status(200).json({ announcements });
  } catch (err) {
    console.error("Announcements failed:", err);
    return res.status(500).json({ announcements: [] });
  }
}
