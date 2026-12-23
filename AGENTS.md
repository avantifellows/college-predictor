# Futures (college-predictor): notes for coding agents

## Keep What's new current

A PR that changes what users see adds a line to the changelog file
(`content/changelog.json`) in the same PR. It shows at `/changelog` to the
Avanti team (same login as the staff dashboard).

- One line under the PR's month (`"month": "YYYY-MM"`, newest first), with a
  theme (Data, Colleges, Exams & careers, Tools, Fixes) and the PR number in
  `prs` (`commits` for a change merged without a PR).
- Plain words a counsellor understands: what a student can now see or do, with
  the real numbers, e.g. "Added JAC Delhi cut-offs (DTU, NSUT, IGDTUW,
  IIIT-Delhi) for 2024–2026". No people's names, internal list or sheet names,
  or code terms.
- Several PRs on one thing share a line. Refactors, CI, tests and reverts get
  none.
- Work that is under way goes in `upcoming`; move it to its month when it ships.

### Keep lines short

One line, about 15 words, that a counsellor reads at a glance: what changed
and one or two examples. The detail belongs in the PR.

### The numbers at the top

"Futures in numbers" counts the live site (pages/api/changelog.js) against
month-end counts in `content/changelog_stats.json`. After a month ends, run
`node scripts/build_changelog_stats.mjs` and commit the file, so the page
can say what each month added. What is counted, and how courses and colleges
are split into engineering / medical & health / other and UG / PG, is
`utils/futuresCounts.mjs`; change it there and rerun the script so past months
are counted the same way.
