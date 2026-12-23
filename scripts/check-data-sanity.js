#!/usr/bin/env node
// Data checks for the college cards that the page renders can't catch:
//   1. one spelling per state. The state filter lists every distinct value,
//      so "Uttrakhand" next to "Uttarakhand" shows up twice (ticket, Dec 2026).
//   2. every card can be picked in Compare. It needs an id, a name and a
//      programs.list array; an empty list still compares as "Whole college".
//   3. NIRF top-50 colleges without a course list can't grow unnoticed.
//      scripts/known_no_courses.json holds the ones known today. A NEW one
//      fails the check; one that has gained courses is reported so it can
//      be dropped from the list (--update rewrites the list).
//
//   npm run check:data-sanity            check
//   npm run check:data-sanity -- --update  rewrite the known list
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const COLLEGES = path.join(ROOT, "public/data/colleges/colleges.json");
const KNOWN = path.join(__dirname, "known_no_courses.json");
const TOP = 50;

const colleges = JSON.parse(fs.readFileSync(COLLEGES, "utf8"));
const errors = [];

// 1. states. Spellings that are known to be the same place, plus anything
// that differs only in case, punctuation, "&"/"and" or a leading "The".
const SAME_PLACE = {
  orissa: "odisha",
  pondicherry: "puducherry",
  uttrakhand: "uttarakhand",
  uttaranchal: "uttarakhand",
  dadraandnagarhaveli: "dadraandnagarhavelianddamananddiu",
  damananddiu: "dadraandnagarhavelianddamananddiu",
  delhinct: "delhi",
  nctofdelhi: "delhi",
};
const stateKey = (s) => {
  const k = String(s)
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/^the\s+/, "")
    .replace(/[^a-z]/g, "");
  return SAME_PLACE[k] || k;
};
const spellings = new Map();
for (const c of colleges) {
  if (!c.state) continue;
  const k = stateKey(c.state);
  if (!spellings.has(k)) spellings.set(k, new Map());
  const m = spellings.get(k);
  m.set(c.state, (m.get(c.state) || 0) + 1);
}
for (const m of spellings.values())
  if (m.size > 1)
    errors.push(
      `state spelled ${m.size} ways: ${[...m]
        .map(([s, n]) => `"${s}" (${n})`)
        .join(", ")}. Map them in STATE_CANON (scripts/build_colleges_data.py)`
    );

// 2. pickable in Compare
const seen = new Set();
for (const c of colleges) {
  const who = c.college_id || c.display_name || JSON.stringify(c).slice(0, 80);
  if (!c.college_id) errors.push(`card without college_id: ${who}`);
  else if (seen.has(c.college_id))
    errors.push(`college_id used twice: ${c.college_id}`);
  seen.add(c.college_id);
  if (!c.display_name) errors.push(`card without display_name: ${who}`);
  if (!c.programs || !Array.isArray(c.programs.list))
    errors.push(`card without programs.list (Compare can't open it): ${who}`);
}

// 3. top NIRF colleges with no course list
const noCourses = colleges
  .filter(
    (c) =>
      c.nirf?.rank != null &&
      c.nirf.rank <= TOP &&
      Array.isArray(c.programs?.list) &&
      // a course list a Class 12 student can use: master's rows (postgrad)
      // don't count, unless the card admits graduates only (ug_route false)
      c.programs.list.filter((p) => !p.postgrad || c.ug_route === false)
        .length === 0
  )
  .map((c) => ({
    id: c.college_id,
    name: c.display_name,
    nirf: `${c.nirf.category} #${c.nirf.rank}`,
  }))
  .sort((a, b) => a.id.localeCompare(b.id));

if (process.argv.includes("--update")) {
  fs.writeFileSync(KNOWN, JSON.stringify(noCourses, null, 1) + "\n");
  console.log(`wrote ${KNOWN}: ${noCourses.length} colleges`);
} else {
  const known = new Set(
    JSON.parse(fs.readFileSync(KNOWN, "utf8")).map((x) => x.id)
  );
  const now = new Set(noCourses.map((x) => x.id));
  for (const x of noCourses)
    if (!known.has(x.id))
      errors.push(
        `NIRF top-${TOP} college with no course list: ${x.name} (${x.id}, ${x.nirf}). Add its programmes, or run npm run check:data-sanity -- --update if this is expected`
      );
  const fixed = [...known].filter((id) => !now.has(id));
  if (fixed.length)
    console.log(
      `${
        fixed.length
      } college(s) in known_no_courses.json now have courses: ${fixed.join(
        ", "
      )}. Run npm run check:data-sanity -- --update to drop them.`
    );
}

if (errors.length) {
  console.error(errors.map((e) => `✗ ${e}`).join("\n"));
  process.exit(1);
}
console.log(
  `data sanity ok: ${spellings.size} states, ${colleges.length} cards, ${noCourses.length} top-${TOP} NIRF colleges still without courses`
);
