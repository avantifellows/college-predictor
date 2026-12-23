#!/usr/bin/env node
// Month-end counts for /changelog's "Futures in numbers": for every finished
// month since the Colleges tab (Sept 2026), the last commit on main that month
// is counted with utils/futuresCounts.mjs and written to
// content/changelog_stats.json. The live counts come from pages/api/changelog.js,
// so this only needs a rerun after a month ends:
//
//   node scripts/build_changelog_stats.mjs          # rewrite the file
//   node scripts/build_changelog_stats.mjs --check  # fail if a month is missing
//
// Past months are read from git, so a later change to the data never moves them.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { allCounts } from "../utils/futuresCounts.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "content/changelog_stats.json");
const FIRST_MONTH = "2026-09"; // colleges.json and careers.json start here
const BRANCH = process.env.STATS_BRANCH || "origin/main";

const git = (...args) =>
  execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 1 << 30,
  });
const show = (sha, file) => {
  try {
    return git("show", `${sha}:${file}`);
  } catch {
    return null;
  }
};

// "2026-09" -> "2026-09-30"
const lastDay = (m) => {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
};
const nextMonth = (m) => {
  const [y, mm] = m.split("-").map(Number);
  return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, "0")}`;
};

// The predictor's counsellings at that commit. utils/predictorRoutes.js has
// no imports, so its old text loads as a module. Before it existed (Oct 2026)
// the dropdown was examConfigs' keys, less the ones marked not in it.
async function predictorExamsAt(sha, scratch) {
  const routes = show(sha, "utils/predictorRoutes.js");
  if (routes) {
    const file = path.join(scratch, `routes-${sha}.mjs`);
    writeFileSync(file, routes);
    return (await import(pathToFileURL(file).href)).PREDICTOR_EXAMS;
  }
  const cfg = show(sha, "examConfig.js") || "";
  const block = cfg.split("export const examConfigs = {")[1] || "";
  const keys = block
    .split("\n};")[0]
    .split("\n")
    .filter(
      (l) => /^\s+"[^"]+":\s*\w+,/.test(l) && !/not in the dropdown/.test(l)
    )
    .map((l) => l.match(/"([^"]+)"/)[1]);
  return [{ counsellings: keys.map((key) => ({ key })) }];
}

async function countAt(sha, scratch) {
  const json = (f) => JSON.parse(show(sha, f) || "[]");
  return allCounts({
    colleges: json("public/data/colleges/colleges.json"),
    exams: json("public/data/exams/exams.json"),
    careers: json("public/data/careers/careers.json"),
    predictorExams: await predictorExamsAt(sha, scratch),
  });
}

async function main() {
  const check = process.argv.includes("--check");
  const thisMonth = new Date().toISOString().slice(0, 7);
  const months = [];
  for (let m = FIRST_MONTH; m < thisMonth; m = nextMonth(m)) months.push(m);

  if (check) {
    const have = new Set(
      JSON.parse(readFileSync(OUT, "utf8")).snapshots.map((s) => s.month)
    );
    const missing = months.filter((m) => !have.has(m));
    if (missing.length) {
      console.error(
        `content/changelog_stats.json has no count for ${missing.join(
          ", "
        )}: run node scripts/build_changelog_stats.mjs`
      );
      process.exit(1);
    }
    console.log(`changelog stats: ${months.length} months, all present`);
    return;
  }

  const scratch = mkdtempSync(path.join(tmpdir(), "changelog-stats-"));
  const snapshots = [];
  try {
    for (const month of months) {
      const date = lastDay(month);
      const sha = git(
        "rev-list",
        "-1",
        "--first-parent",
        `--before=${date}T23:59:59+05:30`,
        BRANCH
      ).trim();
      if (!sha) continue;
      const counts = await countAt(sha, scratch);
      snapshots.push({ month, date, commit: sha.slice(0, 7), ...counts });
      console.log(month, sha.slice(0, 7), JSON.stringify(counts));
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  const about =
    "Month-end counts behind /changelog's 'Futures in numbers' (utils/futuresCounts.mjs), one per finished month from the last commit on main that month. Written by scripts/build_changelog_stats.mjs; rerun it after a month ends.";
  writeFileSync(OUT, JSON.stringify({ about, snapshots }, null, 2) + "\n");
  console.log(`wrote ${path.relative(ROOT, OUT)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
