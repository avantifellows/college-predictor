# Staff dashboard (`/dashboard`)

How students use Futures, for the Avanti team: All India → region → school,
the Lucknow region by counsellor, and the SAP schools. Google sign-in, named
people only.

## How it fits together

```
futures.avantifellows.org/dashboard
  pages/dashboard.js                the page
  pages/api/auth/[...nextauth].js   Google sign-in (verified avantifellows.org accounts)
  pages/api/dashboard/data.js       the numbers, filtered for the person
  utils/server/dashboard.js         builds the numbers:
    BigQuery  auth_logs.attendance-logs (platform "futures")   sign-ins
              production_dbt_final.dim_student                 school, class, name
    af-db     futures_student_* (the site's futures_app login) what each student did
```

A build takes a few seconds. The server keeps it for an hour and serves every
request from it, as af_lms does, so BigQuery runs about once an hour per
server instance, not once per visitor. The page shows when its numbers were
built. If a rebuild fails, the last build stays up and the next try is five
minutes later.

Plan steps are worked out with `utils/onboarding.js`, the code the homepage
uses, so "steps done" here is what students see. A student who never answered
Get started gets the plan their Avanti record gives them, as on the homepage.

Everyone on the site, signed in or not, comes from Google Analytics
(`utils/server/siteUsage.js`): the site's GA4 property "ViewTracker"
(388416961, shared with avantifellows.org, so every report keeps to
futures.avantifellows.org), read with the same service account as a Viewer
on that property. Shown on the All India tab; left out if it can't be read.
It follows the Last 7 days / Today switch ("All time" there is the last 30
days), against the 7 days before or all of yesterday. "Parts of the site"
counts people who opened each part (one GA report per part, so a person is
counted once however many filters they click), not page views.

## Who sees what

The access list is the `DASHBOARD_CONFIG` setting:

```json
{
  "people": {
    "someone@avantifellows.org": { "name": "Someone", "role": "admin" },
    "counsellor@avantifellows.org": {
      "name": "Asha",
      "role": "counsellor",
      "counsellor": "Asha"
    },
    "sap-owner@avantifellows.org": { "name": "Nida", "role": "sap" },
    "viewer@avantifellows.org": { "name": "Viewer", "role": "viewer" }
  },
  "groups": [
    {
      "id": "lucknow",
      "label": "Lucknow region",
      "region": "Lucknow",
      "counsellors": { "<school UDISE>": "Asha" }
    },
    {
      "id": "sap",
      "label": "SAP schools",
      "owner": "Nida",
      "udise": ["<school UDISE>"]
    }
  ],
  "exclude_users": ["<af-db user id of a demo account>"]
}
```

Everyone on the list sees every count. Names:

| role       | names shown                   |
| ---------- | ----------------------------- |
| admin      | every named list              |
| counsellor | students of their own schools |
| sap        | students of the SAP schools   |
| viewer     | none                          |

To add or change a person, change `DASHBOARD_CONFIG` in Amplify and redeploy.

The same list, any role, opens What's new (`/changelog`: what changed on the
site, month by month, from `content/changelog.json` through
`pages/api/changelog.js`). Both pages check the person with
`utils/server/staff.js`.

## Settings

Amplify environment variables (amplify.yml writes them to `.env.production`
and fails the build if one is missing):

| variable                               | what                                                                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | OAuth client "futures-dashboard", GCP project avantifellows                                                                |
| `NEXTAUTH_SECRET`                      | signs the sign-in cookie (letters and digits)                                                                              |
| `NEXTAUTH_URL`                         | `https://futures.avantifellows.org`                                                                                        |
| `DASHBOARD_BQ_KEY`                     | key of service account `futures-dashboard@avantifellows.iam.gserviceaccount.com` (BigQuery Job User + Data Viewer), base64 |
| `DASHBOARD_CONFIG`                     | the access list above, base64                                                                                              |

Either base64 value may be of the gzipped JSON, to keep it short:
`gzip -c key.json | base64`.

## Running it locally

```sh
# FUTURES_DB_* as for the rest of the site
DASHBOARD_BQ_KEY_FILE=key.json DASHBOARD_CONFIG_FILE=config.json \
DASHBOARD_DEV_EMAIL=you@avantifellows.org \
NEXTAUTH_SECRET=dev NEXTAUTH_URL=http://localhost:3000 npm run dev
```

`DASHBOARD_DEV_EMAIL` (development only) skips Google and shows the page as
that person; the `_FILE` settings take plain JSON files.

## The numbers

- **Signed in**: students who opened Futures from the portal at least once;
  % of the Class 11–12 students enrolled this academic year.
- **Came back another day**: signed in on 2 or more different days (IST);
  also 3 or more. Visits (every sign-in) are in the named lists.
- **Homepage plan**: "Your plan" on the student's homepage, 3–4 steps.
  Plan started = one or more completed; plan done, except scholarships
  (scholarships matter after the exams); plan fully done.
- **Tools students use**: students who used each tool at least once (what
  counts as a use is in `utils/onboarding.js`); the college predictor also
  per exam.
- **Last 7 days · Today** (the switch above the numbers): students who
  signed in then, of them new to Futures (first sign-in ever) or coming back
  (signed in before), and students who used a tool for the first time then
  (af-db's first-use times, in IST). Each against the period before: the 7
  days before, or all of yesterday. The homepage plan stays all-time.
- **Built a pathway**: at least one saved career → exam → college pathway.
- **Meet on a school visit**: Backups (Class 12, saw predictor results, no
  backup exams yet) and Stuck (3+ visits, no plan step completed). Students
  have no phone numbers here; this is for the next visit to their school.
- **No pathway yet / Built a pathway** (the dropdown on that list): every
  Class 11–12 student of the counsellors' schools and the SAP schools,
  signed in or not, split by whether they saved a pathway. "No pathway yet"
  lists those who signed in first, then those who never did. It follows the
  tab, counsellor and school picked above it; Download list saves the list
  picked.
- Each student is counted once, under the school they are enrolled in
  (dim_student), not every school group they belong to.
- Students of the All India programme (auth group AllIndiaStudents, who come
  from Gurukul's Futures link) are left out: they have no school, region or
  counsellor.
