const baseUrl =
  process.argv[2] || process.env.BASE_URL || "http://localhost:3001";

const cases = [
  {
    name: "Home page",
    path: "/",
    expectTitle: "College Predictor - Home",
  },
  {
    name: "Scholarships page",
    path: "/scholarships",
    expectTitle: "Scholarship Finder",
  },
  {
    name: "Favicon",
    path: "/favicon.ico",
    expectBinary: true,
  },
  {
    name: "JoSAA API",
    path: "/api/exam-result?exam=JoSAA&qualifiedJeeAdv=No&category=OPEN&mainRank=1414&gender=Gender-Neutral&program=Engineering&homeState=Andhra%20Pradesh",
    expectJsonArray: true,
  },
  {
    name: "GUJCET API",
    path: "/api/exam-result?exam=GUJCET&category=General&program=Engineering&rank=80",
    expectJsonArray: true,
  },
  {
    name: "KCET API",
    path: "/api/exam-result?exam=KCET&category=General&courseType=Engineering&homeState=Karnataka&language=Any&region=All&rank=25000",
    expectJsonArray: true,
    validate: (rows) => {
      if (rows.some((row) => String(row["Closing Rank"]) === "0")) {
        throw new Error("KCET results still include zero closing ranks");
      }
    },
  },
  {
    name: "TNEA API",
    path: "/api/exam-result?exam=TNEA&category=BC&courseType=Computer%20Science&collegeType=Any&district=Any&rank=180",
    expectJsonArray: true,
  },
  {
    name: "MHT CET API",
    path: "/api/exam-result?exam=MHT%20CET&category=Open&gender=Gender-Neutral&homeState=Maharashtra&isPWD=No&isDefenseWard=No&rank=50000",
    expectJsonArray: true,
  },
  {
    name: "NEETUG API",
    path: "/api/exam-result?exam=NEETUG&program=MBBS&gender=Open&category=Open&seat_type=Any&rank=50000",
    expectJsonArray: true,
    validate: (rows) => {
      const allowedSeatTypes = new Set(
        rows.map((row) => String(row["Seat Type"] || "").trim()).filter(Boolean)
      );
      if (!allowedSeatTypes.has("All India")) {
        throw new Error(
          "Expected All India seat type in baseline NEETUG results"
        );
      }
    },
  },
  {
    name: "NEETUG Seat Type Filter",
    path: "/api/exam-result?exam=NEETUG&program=MBBS&gender=Open&category=Open&seat_type=Non-Resident%20Indian&rank=50000",
    expectJsonArray: true,
    validate: (rows) => {
      const invalidSeatTypeRow = rows.find(
        (row) => String(row["Seat Type"] || "").trim() !== "Non-Resident Indian"
      );
      if (invalidSeatTypeRow) {
        throw new Error(
          "NEETUG seat_type filter returned rows from other quotas"
        );
      }
    },
  },
  {
    // Jharkhand's state seats are on JCECEB's state merit rank: shown only
    // when the student gives that rank, and compared with it, not the AIR
    name: "NEETUG Jharkhand state merit rank",
    path: "/api/exam-result?exam=NEETUG&program=MBBS&category=Open&homeState=Jharkhand&rank=5000&stateMeritRank=120",
    expectJsonArray: true,
    validate: (rows) => {
      const jh = rows.filter(
        (row) => row.State === "Jharkhand" && !/^aiq/.test(row.Source || "")
      );
      if (!jh.length) {
        throw new Error(
          "Expected Jharkhand state quota rows with a state rank"
        );
      }
      if (
        jh.some(
          (row) =>
            row.rank_space !== "JCECEB state merit rank (CML)" ||
            Number(row["Closing Rank"]) < 0.9 * 120
        )
      ) {
        throw new Error("Jharkhand rows not compared on the state merit rank");
      }
    },
  },
  {
    name: "NEETUG Jharkhand without a state rank",
    path: "/api/exam-result?exam=NEETUG&program=MBBS&category=Open&homeState=Jharkhand&rank=5000",
    expectJsonArray: true,
    validate: (rows) => {
      const jhState = (row) =>
        row.State === "Jharkhand" && !/^aiq/.test(row.Source || "");
      if (rows.some(jhState)) {
        throw new Error(
          "Jharkhand state rows shown without a JCECEB state merit rank"
        );
      }
    },
  },
  {
    name: "TGEAPCET API",
    path: "/api/exam-result?exam=TGEAPCET&category=OC&gender=Male&region=OU&rank=10000",
    expectJsonArray: true,
  },
  {
    name: "JEE Main-JAC API",
    path: "/api/exam-result?exam=JEE%20Main-JAC&category=General&gender=Male&homeState=Delhi&subCategory=None&rank=10000",
    expectJsonArray: true,
  },
  {
    // a BC student with both UGEAC ranks: common-list seats, then BC seats
    name: "Bihar UGEAC API",
    path: "/api/exam-result?exam=Bihar%20UGEAC&category=BC%20(Backward%20Class)&categoryRank=2000&gender=Male&rank=8000",
    expectJsonArray: true,
    validate: (rows) => {
      if (!rows.length) throw new Error("Bihar UGEAC returned no rows");
      const bad = rows.find(
        (r) =>
          r["Seat Gender"] === "Female" ||
          (r["Rank List"] === "Category" && r.Category !== "BC") ||
          Number(r["Closing Rank"]) <
            (r["Rank List"] === "Common" ? 8000 : 2000)
      );
      if (bad)
        throw new Error(
          `Bihar UGEAC row outside the query: ${JSON.stringify(bad)}`
        );
    },
  },
  {
    name: "Scholarship data",
    path: "/data/scholarships/scholarship_data.json",
    expectJsonArray: true,
    validate: (rows) => {
      const parseDeadline = (value) => {
        if (!value) return null;
        const parts = String(value).split("/").map(Number);
        if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
        return new Date(parts[2], parts[0] - 1, parts[1], 23, 59, 59, 999);
      };
      const allClosed = rows.every((row) => {
        const status = String(row.Status || "").toLowerCase();
        if (status === "closed") return true;
        const deadline = parseDeadline(row["Last Date"]);
        return deadline ? deadline < new Date() : false;
      });
      if (!allClosed) {
        throw new Error(
          "Some scholarships are still marked active by status/deadline logic"
        );
      }
    },
  },
];

const getTitle = (html) => {
  const match = html.match(/<title>([^<]+)<\/title>/i);
  return match ? match[1] : null;
};

let failed = false;

for (const testCase of cases) {
  const url = `${baseUrl}${testCase.path}`;
  const response = await fetch(url);

  if (!response.ok) {
    console.error(`[FAIL] ${testCase.name}: HTTP ${response.status}`);
    failed = true;
    continue;
  }

  if (testCase.expectBinary) {
    const buffer = Buffer.from(await response.arrayBuffer());
    console.log(`[PASS] ${testCase.name}: ${buffer.length} bytes`);
    continue;
  }

  const text = await response.text();

  if (testCase.expectTitle) {
    const title = getTitle(text);
    if (title !== testCase.expectTitle) {
      console.error(
        `[FAIL] ${testCase.name}: expected title "${testCase.expectTitle}" but got "${title}"`
      );
      failed = true;
      continue;
    }
    console.log(`[PASS] ${testCase.name}: ${title}`);
    continue;
  }

  if (testCase.expectJsonArray) {
    const rows = JSON.parse(text);
    if (!Array.isArray(rows) || rows.length === 0) {
      console.error(`[FAIL] ${testCase.name}: expected non-empty JSON array`);
      failed = true;
      continue;
    }
    if (testCase.validate) {
      try {
        testCase.validate(rows);
      } catch (error) {
        console.error(`[FAIL] ${testCase.name}: ${error.message}`);
        failed = true;
        continue;
      }
    }
    console.log(`[PASS] ${testCase.name}: ${rows.length} rows`);
  }
}

if (failed) {
  process.exit(1);
}
