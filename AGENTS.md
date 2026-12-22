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
