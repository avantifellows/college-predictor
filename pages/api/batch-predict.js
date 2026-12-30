import fs from "fs/promises";
import ExcelJS from "exceljs";
import rateLimit from "express-rate-limit";
import examConfigs, { statesList } from "../../examConfig";

const MAX_RECOMMENDATIONS = 5;
const TEMPLATE_ROW_COUNT = 300;
const requiredJosaaColumns = [
  "State",
  "Category",
  "Gender",
  "JEE Main Category Rank",
  "JEE Advanced Category Rank",
];
const requiredJacDelhiColumns = [
  "Region",
  "Category",
  "Gender",
  "All India Rank",
  "PWD",
  "Defense Ward",
];

const optionalIdentityColumns = ["Student Name", "Student ID", "POC"];
const categoryOptions = [
  "OPEN",
  "OPEN (PwD)",
  "OBC-NCL",
  "OBC-NCL (PwD)",
  "SC",
  "SC (PwD)",
  "ST",
  "ST (PwD)",
  "EWS",
  "EWS (PwD)",
];
const genderOptions = [
  "Gender-Neutral",
  "Female-only (including Supernumerary)",
];
const jacDelhiCategoryOptions = [
  "General",
  "OBC",
  "EWS",
  "SC",
  "ST",
  "Kashmiri Minority",
];
const jacDelhiGenderOptions = ["Gender-Neutral", "Female-Only"];
const jacDelhiRegionOptions = ["Delhi", "Outside Delhi"];
const yesNoOptions = ["No", "Yes"];

const mainOutputColumns = [];
const advancedOutputColumns = [];
for (let index = 1; index <= MAX_RECOMMENDATIONS; index += 1) {
  mainOutputColumns.push(
    `JEE Main College ${index}`,
    `JEE Main Course ${index}`
  );
  advancedOutputColumns.push(
    `JEE Advanced College ${index}`,
    `JEE Advanced Course ${index}`
  );
}

const statusColumns = [
  "JEE Main Prediction Status",
  "JEE Advanced Prediction Status",
  "Prediction Status",
];
const jacDelhiOutputColumns = [];
for (let index = 1; index <= MAX_RECOMMENDATIONS; index += 1) {
  jacDelhiOutputColumns.push(
    `JAC Delhi College ${index}`,
    `JAC Delhi Course ${index}`
  );
}
const jacDelhiStatusColumns = [
  "JAC Delhi Prediction Status",
  "Prediction Status",
];
const outputColumns = [
  ...mainOutputColumns,
  ...advancedOutputColumns,
  ...statusColumns,
];

const getOutputColumns = (exam) =>
  exam === "JAC Delhi"
    ? [...jacDelhiOutputColumns, ...jacDelhiStatusColumns]
    : outputColumns;

const getRequiredColumns = (exam) =>
  exam === "JAC Delhi" ? requiredJacDelhiColumns : requiredJosaaColumns;

export const config = {
  api: {
    bodyParser: {
      sizeLimit: "10mb",
    },
  },
};

// Issue #307: this endpoint accepts up to 10 MB uploads but had no limiter.
// Keep a dedicated instance (and therefore a dedicated MemoryStore) so an
// exhausted batch quota does not block /api/exam-result for the same client.
// req.ip is undefined in Next.js Node API routes, so derive the key from
// x-forwarded-for with a socket fallback, as exam-result.js does.
const getIp = (req) => {
  const xForwardedFor = req.headers["x-forwarded-for"];
  if (typeof xForwardedFor === "string") {
    return xForwardedFor.split(",")[0].trim();
  }
  if (Array.isArray(xForwardedFor) && xForwardedFor.length > 0) {
    return xForwardedFor[0].trim();
  }
  return req.socket?.remoteAddress || req.connection?.remoteAddress;
};

// The "100 requests" in the issue report is stale: commit 72eb9235 raised the
// predictor limit to 2000 because a school lab shares a single IP. Start from
// that same value; the env override exists for load tests and private deploys.
const configuredBatchLimit = Number(process.env.BATCH_PREDICT_RATE_LIMIT_MAX);
const batchLimitMax =
  Number.isInteger(configuredBatchLimit) && configuredBatchLimit > 0
    ? configuredBatchLimit
    : 2000;

const batchLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: batchLimitMax, // express-rate-limit v6 uses `max`, not v7's `limit`
  standardHeaders: true, // RateLimit-Limit / -Remaining / -Reset on responses
  legacyHeaders: false,
  keyGenerator: (req) => {
    const ip = getIp(req);
    if (!ip) {
      console.warn(
        "Rate limiter: IP address could not be determined for batch-predict."
      );
      return "default-fallback-key";
    }
    return ip;
  },
  handler: (req, res) => {
    res
      .status(429)
      .json({ error: "Too many requests. Please try again later." });
  },
});

const normalizeText = (value) => String(value || "").trim();

const normalizeCategory = (value) => {
  const normalized = normalizeText(value);
  const normalizedUpper = normalized.replace(/\s+/g, " ").toUpperCase();
  const isPwd = /\bPWD\b|\(PWD\)/i.test(normalizedUpper);
  let baseCategory = normalizedUpper
    .replace(/\(PWD\)/g, "")
    .replace(/\bPWD\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (baseCategory === "GEN" || baseCategory === "GENERAL") {
    baseCategory = "OPEN";
  }
  if (baseCategory === "OBC") {
    baseCategory = "OBC-NCL";
  }

  if (!baseCategory) return "";
  return isPwd ? `${baseCategory} (PwD)` : baseCategory;
};

const normalizeGender = (value) => {
  const normalized = normalizeText(value).toLowerCase();
  if (["female", "female-only", "girl"].includes(normalized)) {
    return "Female-only (including Supernumerary)";
  }
  if (["male", "boy", "gender-neutral"].includes(normalized)) {
    return "Gender-Neutral";
  }
  return normalizeText(value);
};

const normalizeJacDelhiCategory = (value) => {
  const normalized = normalizeText(value).toLowerCase();
  if (["open", "gen", "general"].includes(normalized)) return "General";
  if (["obc", "obc-ncl", "obc ncl"].includes(normalized)) return "OBC";
  if (["ews", "sc", "st"].includes(normalized)) return normalized.toUpperCase();
  if (["km", "kashmiri minority"].includes(normalized)) {
    return "Kashmiri Minority";
  }
  return normalizeText(value);
};

const normalizeJacDelhiGender = (value) => {
  const normalized = normalizeText(value).toLowerCase();
  if (
    [
      "female",
      "female-only",
      "female only",
      "female-only (including supernumerary)",
      "girl",
    ].includes(normalized)
  ) {
    return "Female-Only";
  }
  if (
    ["male", "boy", "gender-neutral", "gender neutral"].includes(normalized)
  ) {
    return "Gender-Neutral";
  }
  return normalizeText(value);
};

const normalizeJacDelhiRegion = (value) => {
  const normalized = normalizeText(value).toLowerCase();
  if (normalized === "delhi") return "Delhi";
  if (["outside delhi", "outside-delhi", "od"].includes(normalized)) {
    return "Outside Delhi";
  }
  return normalizeText(value);
};

const normalizeYesNo = (value) => {
  const normalized = normalizeText(value).toLowerCase();
  if (["yes", "y", "true"].includes(normalized)) return "Yes";
  if (["no", "n", "false"].includes(normalized)) return "No";
  return normalizeText(value);
};

const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const nextChar = text[index + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        field += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      row.push(field);
      field = "";
    } else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && nextChar === "\n") {
        index += 1;
      }
      row.push(field);
      if (row.some((value) => normalizeText(value) !== "")) {
        rows.push(row);
      }
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  row.push(field);
  if (row.some((value) => normalizeText(value) !== "")) {
    rows.push(row);
  }

  if (rows.length === 0) {
    return { headers: [], records: [] };
  }

  const headers = rows[0].map((header) => normalizeText(header));
  const records = rows.slice(1).map((values) =>
    headers.reduce((record, header, index) => {
      record[header] = values[index] || "";
      return record;
    }, {})
  );

  return { headers, records };
};

const parseXlsx = async (base64) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(base64, "base64"));
  const worksheet = workbook.worksheets[0];
  if (!worksheet) return { headers: [], records: [] };

  const headerRow = worksheet.getRow(1);
  const headers = [];
  headerRow.eachCell({ includeEmpty: false }, (cell, columnNumber) => {
    headers[columnNumber - 1] = normalizeText(cell.text || cell.value);
  });

  const records = [];
  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const record = {};
    let hasValue = false;
    headers.forEach((header, index) => {
      if (!header) return;
      const cell = row.getCell(index + 1);
      const value = normalizeText(cell.text || cell.value);
      record[header] = value;
      if (value) hasValue = true;
    });
    if (hasValue) records.push(record);
  });

  return { headers: headers.filter(Boolean), records };
};

const escapeCsvValue = (value) => {
  const stringValue =
    value === undefined || value === null ? "" : String(value);
  if (/[",\r\n]/.test(stringValue)) {
    return `"${stringValue.replace(/"/g, '""')}"`;
  }
  return stringValue;
};

const toCsv = (headers, records) =>
  [
    headers.map(escapeCsvValue).join(","),
    ...records.map((record) =>
      headers.map((header) => escapeCsvValue(record[header])).join(",")
    ),
  ].join("\n");

const parseRank = (rankStr) => {
  if (!rankStr) return null;
  const numStr = rankStr.toString().replace(/[^0-9]/g, "");
  return numStr ? parseInt(numStr, 10) : null;
};

const hasPSuffix = (rankStr) =>
  Boolean(rankStr && rankStr.toString().trim().toUpperCase().endsWith("P"));

const applyProgramFilter = (item) => {
  const academicProgram = String(
    item["Academic Program Name"] || ""
  ).toLowerCase();
  return (
    !academicProgram.includes("architecture") &&
    !academicProgram.includes("planning")
  );
};

const applyStateFilter = (item, homeState) => {
  if (item.Quota === "AI") return true;
  const specialQuotaByHomeState = {
    Goa: "GO",
    "Jammu and Kashmir": "JK",
    Ladakh: "LA",
  };
  if (item.Quota === specialQuotaByHomeState[homeState]) return true;
  if (homeState === item.State) return item.Quota === "HS";
  return item.Quota === "OS";
};

const applyRankFilter = (item, rank) => {
  const itemRankStr = item["Closing Rank"]?.toString().trim() || "";
  const itemRank = parseRank(itemRankStr);
  const userRank = parseRank(rank);
  if (!itemRank || !userRank) return false;
  if (hasPSuffix(itemRankStr) !== hasPSuffix(rank)) return false;
  return itemRank >= 0.9 * userRank;
};

const predictJosaaColleges = async ({
  category,
  gender,
  homeState,
  rank,
  exam,
}) => {
  if (!rank) return [];
  const josaaConfig = examConfigs.JoSAA;
  const dataPath = josaaConfig.getDataPath(category);
  const data = JSON.parse(await fs.readFile(dataPath, "utf8"));

  return data
    .filter((item) =>
      exam === "JEE Advanced"
        ? item.Exam === "JEE Advanced"
        : item.Exam !== "JEE Advanced"
    )
    .filter((item) => item.Gender === gender || item.Gender === "All")
    .filter((item) => applyProgramFilter(item))
    .filter((item) => applyStateFilter(item, homeState))
    .filter((item) => applyRankFilter(item, rank))
    .sort((collegeA, collegeB) => {
      const rankA = parseFloat(collegeA["Closing Rank"]) || 0;
      const rankB = parseFloat(collegeB["Closing Rank"]) || 0;
      return rankA - rankB;
    })
    .slice(0, MAX_RECOMMENDATIONS);
};

// the sheet's columns, answered the way the JAC Delhi form asks them, then
// the predictor's own filters (examConfig.js jacExamConfig)
const predictJacDelhiColleges = async ({
  category,
  gender,
  region,
  rank,
  pwd,
  defenseWard,
}) => {
  if (!rank) return [];
  const jacConfig = examConfigs["JEE Main-JAC"];
  const dataPath = jacConfig.getDataPath();
  const data = JSON.parse(await fs.readFile(dataPath, "utf8"));
  const userRank = parseRank(rank);
  if (!userRank) return [];

  const kashmiri = category === "Kashmiri Minority";
  let subCategory = "None";
  if (kashmiri) subCategory = "Kashmiri migrant";
  else if (pwd === "Yes") subCategory = "PwD";
  else if (defenseWard === "Yes") subCategory = "Defence ward";
  const filters = jacConfig.getFilters({
    category: kashmiri ? "General" : category,
    gender: gender === "Female-Only" ? "Female" : "Male",
    homeState: region,
    subCategory,
    rank: String(userRank),
  });
  return data
    .filter((item) => filters.every((f) => f(item)))
    .sort((collegeA, collegeB) => {
      const rankA = parseFloat(collegeA["Closing Rank"]) || 0;
      const rankB = parseFloat(collegeB["Closing Rank"]) || 0;
      return rankA - rankB;
    })
    .slice(0, MAX_RECOMMENDATIONS);
};

const getCompletedHeaders = (headers, exam) => {
  const nextHeaders = [...headers];
  getOutputColumns(exam).forEach((column) => {
    if (!nextHeaders.includes(column)) {
      nextHeaders.push(column);
    }
  });
  return nextHeaders;
};

const clearOutputColumns = (row, exam) => {
  getOutputColumns(exam).forEach((column) => {
    row[column] = "";
  });
};

const fillPredictions = (row, predictions, prefix) => {
  if (predictions.length === 0) return;
  predictions.forEach((prediction, index) => {
    row[`${prefix} College ${index + 1}`] = prediction.Institute;
    row[`${prefix} Course ${index + 1}`] = prediction["Academic Program Name"];
  });
};

const getMissingColumns = (headers, exam) =>
  getRequiredColumns(exam).filter((column) => !headers.includes(column));

const processJosaaRecords = async (headers, records) => {
  const completedHeaders = getCompletedHeaders(headers, "JoSAA");
  let mainPredictedRows = 0;
  let advancedPredictedRows = 0;
  let rowsWithErrors = 0;
  let rowsWithAnyPrediction = 0;
  const completedRecords = [];

  for (const originalRow of records) {
    const row = { ...originalRow };
    clearOutputColumns(row, "JoSAA");

    try {
      const category = normalizeCategory(row.Category);
      const gender = normalizeGender(row.Gender);
      const homeState = normalizeText(row.State);
      const mainRank = normalizeText(row["JEE Main Category Rank"]);
      const advancedRank = normalizeText(row["JEE Advanced Category Rank"]);

      if (!homeState) throw new Error("State is required");
      if (!statesList.includes(homeState)) throw new Error("Invalid State");
      if (!category) throw new Error("Category is required");
      if (!categoryOptions.includes(category))
        throw new Error("Invalid Category");
      if (!gender) throw new Error("Gender is required");
      if (!genderOptions.includes(gender)) throw new Error("Invalid Gender");
      if (!mainRank && !advancedRank) {
        throw new Error(
          "Provide JEE Main Category Rank or JEE Advanced Category Rank"
        );
      }

      const mainPredictions = mainRank
        ? await predictJosaaColleges({
            category,
            gender,
            homeState,
            rank: mainRank,
            exam: "JEE Main",
          })
        : [];
      const advancedPredictions = advancedRank
        ? await predictJosaaColleges({
            category,
            gender,
            homeState,
            rank: advancedRank,
            exam: "JEE Advanced",
          })
        : [];

      fillPredictions(row, mainPredictions, "JEE Main");
      fillPredictions(row, advancedPredictions, "JEE Advanced");

      if (!mainRank) {
        row["JEE Main Prediction Status"] = "No JEE Main rank provided";
      } else if (mainPredictions.length === 0) {
        row["JEE Main Prediction Status"] = "No eligible colleges";
      } else {
        row["JEE Main Prediction Status"] = "Predicted";
        mainPredictedRows += 1;
      }

      if (!advancedRank) {
        row["JEE Advanced Prediction Status"] = "No JEE Advanced rank provided";
      } else if (advancedPredictions.length === 0) {
        row["JEE Advanced Prediction Status"] = "No eligible colleges";
      } else {
        row["JEE Advanced Prediction Status"] = "Predicted";
        advancedPredictedRows += 1;
      }

      if (mainPredictions.length > 0 || advancedPredictions.length > 0) {
        row["Prediction Status"] = "Predicted";
        rowsWithAnyPrediction += 1;
      } else {
        row["Prediction Status"] = "No eligible colleges";
      }
    } catch (error) {
      row["Prediction Status"] = error.message || "Unable to predict";
      row["JEE Main Prediction Status"] = "";
      row["JEE Advanced Prediction Status"] = "";
      rowsWithErrors += 1;
    }

    completedRecords.push(row);
  }

  return {
    completedHeaders,
    completedRecords,
    summary: {
      totalRows: completedRecords.length,
      mainPredictedRows,
      advancedPredictedRows,
      rowsWithAnyPrediction,
      rowsWithErrors,
      noEligibleRows:
        completedRecords.length - rowsWithAnyPrediction - rowsWithErrors,
    },
  };
};

const processJacDelhiRecords = async (headers, records) => {
  const completedHeaders = getCompletedHeaders(headers, "JAC Delhi");
  let jacDelhiPredictedRows = 0;
  let rowsWithErrors = 0;
  const completedRecords = [];

  for (const originalRow of records) {
    const row = { ...originalRow };
    clearOutputColumns(row, "JAC Delhi");

    try {
      const region = normalizeJacDelhiRegion(row.Region);
      const category = normalizeJacDelhiCategory(row.Category);
      const gender = normalizeJacDelhiGender(row.Gender);
      const rank = normalizeText(row["All India Rank"]);
      const pwd = normalizeYesNo(row.PWD);
      const defenseWard = normalizeYesNo(row["Defense Ward"]);

      if (!region) throw new Error("Region is required");
      if (!jacDelhiRegionOptions.includes(region))
        throw new Error("Invalid Region");
      if (!category) throw new Error("Category is required");
      if (!jacDelhiCategoryOptions.includes(category))
        throw new Error("Invalid Category");
      if (!gender) throw new Error("Gender is required");
      if (!jacDelhiGenderOptions.includes(gender))
        throw new Error("Invalid Gender");
      if (!rank) throw new Error("All India Rank is required");
      if (!parseRank(rank)) throw new Error("Invalid All India Rank");
      if (!pwd) throw new Error("PWD is required");
      if (!yesNoOptions.includes(pwd)) throw new Error("Invalid PWD");
      if (!defenseWard) throw new Error("Defense Ward is required");
      if (!yesNoOptions.includes(defenseWard))
        throw new Error("Invalid Defense Ward");

      const predictions = await predictJacDelhiColleges({
        category,
        gender,
        region,
        rank,
        pwd,
        defenseWard,
      });

      fillPredictions(row, predictions, "JAC Delhi");
      if (predictions.length === 0) {
        row["JAC Delhi Prediction Status"] = "No eligible colleges";
        row["Prediction Status"] = "No eligible colleges";
      } else {
        row["JAC Delhi Prediction Status"] = "Predicted";
        row["Prediction Status"] = "Predicted";
        jacDelhiPredictedRows += 1;
      }
    } catch (error) {
      row["Prediction Status"] = error.message || "Unable to predict";
      row["JAC Delhi Prediction Status"] = "";
      rowsWithErrors += 1;
    }

    completedRecords.push(row);
  }

  return {
    completedHeaders,
    completedRecords,
    summary: {
      totalRows: completedRecords.length,
      jacDelhiPredictedRows,
      rowsWithErrors,
      noEligibleRows:
        completedRecords.length - jacDelhiPredictedRows - rowsWithErrors,
    },
  };
};

const processRecords = async (headers, records, exam) =>
  exam === "JAC Delhi"
    ? processJacDelhiRecords(headers, records)
    : processJosaaRecords(headers, records);

const getExcelColumnWidth = (header) => {
  if (/^JEE (Main|Advanced) Course \d+$/.test(header)) return 62;
  if (/^JEE (Main|Advanced) College \d+$/.test(header)) return 42;
  if (/^JAC Delhi Course \d+$/.test(header)) return 62;
  if (/^JAC Delhi College \d+$/.test(header)) return 42;
  if (header === "Prediction Status") return 28;
  if (header.includes("Prediction Status")) return 32;
  if (header.includes("Category Rank") || header === "All India Rank")
    return 24;
  if (
    ["State", "Region", "Category", "Gender", "PWD", "Defense Ward"].includes(
      header
    )
  )
    return 24;
  if (["Student Name", "Student ID", "POC"].includes(header)) return 24;
  return 16;
};

const styleCellBorder = {
  top: { style: "thin", color: { argb: "FFEADDD8" } },
  left: { style: "thin", color: { argb: "FFEADDD8" } },
  bottom: { style: "thin", color: { argb: "FFEADDD8" } },
  right: { style: "thin", color: { argb: "FFEADDD8" } },
};

const styleHeaderCell = (cell, fillColor = "FFB52326") => {
  cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
  cell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: fillColor },
  };
  cell.alignment = {
    vertical: "middle",
    horizontal: "center",
    wrapText: true,
  };
  cell.border = {
    top: { style: "thin", color: { argb: "FF7A2628" } },
    left: { style: "thin", color: { argb: "FF7A2628" } },
    bottom: { style: "thin", color: { argb: "FF7A2628" } },
    right: { style: "thin", color: { argb: "FF7A2628" } },
  };
};

const addOptionsSheet = (workbook, exam) => {
  const optionsSheet = workbook.addWorksheet("Options");
  optionsSheet.state = "veryHidden";
  const optionColumns =
    exam === "JAC Delhi"
      ? [
          ["Regions", jacDelhiRegionOptions],
          ["Categories", jacDelhiCategoryOptions],
          ["Genders", jacDelhiGenderOptions],
          ["PWD", yesNoOptions],
          ["Defense Ward", yesNoOptions],
        ]
      : [
          ["States", statesList],
          ["Categories", categoryOptions],
          ["Genders", genderOptions],
        ];

  optionColumns.forEach(([label, values], columnIndex) => {
    const columnNumber = columnIndex + 1;
    optionsSheet.getCell(1, columnNumber).value = label;
    values.forEach((value, valueIndex) => {
      optionsSheet.getCell(valueIndex + 2, columnNumber).value = value;
    });
  });
};

const applyTemplateValidations = (worksheet, exam) => {
  for (let rowNumber = 2; rowNumber <= TEMPLATE_ROW_COUNT + 1; rowNumber += 1) {
    if (exam === "JAC Delhi") {
      worksheet.getCell(`A${rowNumber}`).dataValidation = {
        type: "list",
        allowBlank: false,
        formulae: [`Options!$A$2:$A$${jacDelhiRegionOptions.length + 1}`],
        showErrorMessage: true,
        errorTitle: "Invalid region",
        error: "Choose Delhi or Outside Delhi from the dropdown.",
      };
      worksheet.getCell(`B${rowNumber}`).dataValidation = {
        type: "list",
        allowBlank: false,
        formulae: [`Options!$B$2:$B$${jacDelhiCategoryOptions.length + 1}`],
        showErrorMessage: true,
        errorTitle: "Invalid category",
        error: "Choose a category from the dropdown.",
      };
      worksheet.getCell(`C${rowNumber}`).dataValidation = {
        type: "list",
        allowBlank: false,
        formulae: [`Options!$C$2:$C$${jacDelhiGenderOptions.length + 1}`],
        showErrorMessage: true,
        errorTitle: "Invalid gender",
        error: "Choose a gender from the dropdown.",
      };
      worksheet.getCell(`E${rowNumber}`).dataValidation = {
        type: "list",
        allowBlank: false,
        formulae: [`Options!$D$2:$D$${yesNoOptions.length + 1}`],
        showErrorMessage: true,
        errorTitle: "Invalid PWD",
        error: "Choose No or Yes from the dropdown.",
      };
      worksheet.getCell(`F${rowNumber}`).dataValidation = {
        type: "list",
        allowBlank: false,
        formulae: [`Options!$E$2:$E$${yesNoOptions.length + 1}`],
        showErrorMessage: true,
        errorTitle: "Invalid defense ward",
        error: "Choose No or Yes from the dropdown.",
      };
      continue;
    }

    worksheet.getCell(`A${rowNumber}`).dataValidation = {
      type: "list",
      allowBlank: false,
      formulae: [`Options!$A$2:$A$${statesList.length + 1}`],
      showErrorMessage: true,
      errorTitle: "Invalid state",
      error: "Choose a state from the dropdown.",
    };
    worksheet.getCell(`B${rowNumber}`).dataValidation = {
      type: "list",
      allowBlank: false,
      formulae: [`Options!$B$2:$B$${categoryOptions.length + 1}`],
      showErrorMessage: true,
      errorTitle: "Invalid category",
      error: "Choose a category from the dropdown.",
    };
    worksheet.getCell(`C${rowNumber}`).dataValidation = {
      type: "list",
      allowBlank: false,
      formulae: [`Options!$C$2:$C$${genderOptions.length + 1}`],
      showErrorMessage: true,
      errorTitle: "Invalid gender",
      error: "Choose a gender from the dropdown.",
    };
  }
};

const buildTemplateWorkbookBuffer = async (exam) => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Avanti Fellows";
  workbook.created = new Date();

  const requiredColumns = getRequiredColumns(exam);
  const worksheet = workbook.addWorksheet(`${exam} Template`, {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  worksheet.columns = requiredColumns.map((header) => ({
    header,
    key: header,
    width: getExcelColumnWidth(header),
  }));
  worksheet.getRow(1).height = 28;
  worksheet.getRow(1).eachCell((cell) => styleHeaderCell(cell));
  worksheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: requiredColumns.length },
  };
  applyTemplateValidations(worksheet, exam);
  addOptionsSheet(workbook, exam);

  return workbook.xlsx.writeBuffer();
};

const getSectionForHeader = (header, inputHeaderCount, exam) => {
  if (exam === "JAC Delhi") {
    if (
      requiredJacDelhiColumns.includes(header) ||
      optionalIdentityColumns.includes(header)
    ) {
      return "Student details and rank";
    }
    if (jacDelhiOutputColumns.includes(header))
      return "Top 5 through JAC Delhi";
    if (jacDelhiStatusColumns.includes(header)) return "Status";
    return inputHeaderCount > 0 ? "Student details and rank" : "";
  }

  if (
    requiredJosaaColumns.includes(header) ||
    optionalIdentityColumns.includes(header)
  ) {
    return "Student details and ranks";
  }
  if (mainOutputColumns.includes(header)) return "Top 5 through JEE Main";
  if (advancedOutputColumns.includes(header))
    return "Top 5 through JEE Advanced";
  if (statusColumns.includes(header)) return "Status";
  return inputHeaderCount > 0 ? "Student details and ranks" : "";
};

const buildStyledWorkbookBuffer = async (headers, records, exam) => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Avanti Fellows";
  workbook.created = new Date();

  const worksheet = workbook.addWorksheet("Predictions", {
    views: [{ state: "frozen", ySplit: 2 }],
  });
  worksheet.columns = headers.map((header) => ({
    key: header,
    width: getExcelColumnWidth(header),
  }));

  const sectionRow = worksheet.getRow(1);
  const headerRow = worksheet.getRow(2);
  const inputHeaderCount = headers.length - getOutputColumns(exam).length;
  headers.forEach((header, index) => {
    const columnNumber = index + 1;
    sectionRow.getCell(columnNumber).value = getSectionForHeader(
      header,
      inputHeaderCount,
      exam
    );
    headerRow.getCell(columnNumber).value = header;
  });

  const mergeSameSection = (label) => {
    const indexes = headers
      .map((header, index) =>
        getSectionForHeader(header, inputHeaderCount, exam) === label
          ? index + 1
          : null
      )
      .filter(Boolean);
    if (indexes.length > 1) {
      worksheet.mergeCells(1, indexes[0], 1, indexes[indexes.length - 1]);
    }
  };
  const sectionLabels =
    exam === "JAC Delhi"
      ? ["Student details and rank", "Top 5 through JAC Delhi", "Status"]
      : [
          "Student details and ranks",
          "Top 5 through JEE Main",
          "Top 5 through JEE Advanced",
          "Status",
        ];
  sectionLabels.forEach(mergeSameSection);

  sectionRow.height = 26;
  headerRow.height = 34;
  sectionRow.eachCell((cell) => styleHeaderCell(cell, "FF7A2628"));
  headerRow.eachCell((cell) => styleHeaderCell(cell));

  records.forEach((record) => {
    worksheet.addRow(headers.map((header) => record[header] ?? ""));
  });

  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber <= 2) return;
    const status = String(
      row.getCell(headers.indexOf("Prediction Status") + 1).value || ""
    );
    row.height = 42;
    row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
      const header = headers[columnNumber - 1];
      const isRecommendation =
        /^JEE (Main|Advanced) (College|Course) \d+$/.test(header) ||
        /^JAC Delhi (College|Course) \d+$/.test(header);
      cell.alignment = {
        vertical: "top",
        wrapText: isRecommendation || header.includes("Prediction Status"),
      };
      cell.border = styleCellBorder;
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: {
          argb:
            status === "Predicted"
              ? "FFFFFDFA"
              : status === "No eligible colleges"
              ? "FFFFF7E6"
              : "FFFFEEEE",
        },
      };
    });
  });

  worksheet.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: 2, column: headers.length },
  };

  return workbook.xlsx.writeBuffer();
};

const parseUploadedRows = async (body) => {
  if (body?.csvText && typeof body.csvText === "string") {
    return parseCsv(body.csvText);
  }
  if (body?.xlsxBase64 && typeof body.xlsxBase64 === "string") {
    return parseXlsx(body.xlsxBase64);
  }
  return null;
};

const sendWorkbook = (res, workbookBuffer, filename) => {
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  return res.status(200).send(Buffer.from(workbookBuffer));
};

export default async function handler(req, res) {
  // express-rate-limit v6 sends the 429 from `handler` and returns WITHOUT
  // calling next(). A bare `await limiter(...)` (the exam-result.js pattern)
  // would therefore keep running this handler after the 429 was sent: parsing
  // up to 10 MB of upload and attempting a second response, which throws
  // ERR_HTTP_HEADERS_SENT. The `allowed` flag is the required early return.
  // It runs before the 405 check to match exam-result.js; the trade-off is
  // that non-POST probes also consume quota, which is preferable for a DoS
  // control. Next.js parses the body before this handler either way.
  let allowed = false;
  await batchLimit(req, res, () => {
    allowed = true;
  });
  if (!allowed) return;

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;

  const exam = body?.exam;
  if (!["JoSAA", "JAC Delhi"].includes(exam)) {
    return res.status(400).json({
      error: "Only JoSAA and JAC Delhi batch prediction are supported.",
    });
  }

  if (body?.responseType === "template") {
    const filename =
      exam === "JAC Delhi"
        ? "jac-delhi-batch-prediction-template.xlsx"
        : "josaa-batch-prediction-template.xlsx";
    return sendWorkbook(res, await buildTemplateWorkbookBuffer(exam), filename);
  }

  const parsedRows = await parseUploadedRows(body);
  if (!parsedRows) {
    return res.status(400).json({ error: "Please upload a CSV or XLSX file." });
  }

  const { headers, records } = parsedRows;
  const missingColumns = getMissingColumns(headers, exam);
  if (missingColumns.length > 0) {
    return res.status(400).json({
      error: `Missing required columns: ${missingColumns.join(", ")}`,
    });
  }

  const { completedHeaders, completedRecords, summary } = await processRecords(
    headers,
    records,
    exam
  );

  if (body?.responseType === "xlsx") {
    return sendWorkbook(
      res,
      await buildStyledWorkbookBuffer(completedHeaders, completedRecords, exam),
      "batch-predictions-completed.xlsx"
    );
  }

  return res.status(200).json({
    summary,
    headers: completedHeaders,
    records: completedRecords,
    preview: completedRecords.slice(0, 5),
    csv: toCsv(completedHeaders, completedRecords),
  });
}
