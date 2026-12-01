// JEE Main marks (or percentile) -> percentile, all-India rank, category rank.
// The model itself (and its inverse) lives in utils/jeeMainModel.js.
import {
  TOTAL_MARKS,
  ESTIMATION_SUPPORTED_CATEGORIES,
  marksToPercentile,
  percentileToMarks,
  percentileToAir,
  airToCat,
} from "../../utils/jeeMainModel";

const PWD_CATEGORY_SUFFIX = "(PwD)";
const PWD_CATEGORY_ERROR =
  "Rank estimation is currently unavailable for PwD categories. Choose Rank and enter your rank directly.";

export default function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  const marksRaw = body?.marks;
  const percentileRaw = body?.percentile;
  const category = body?.category;

  if (String(category || "").includes(PWD_CATEGORY_SUFFIX)) {
    return res.status(400).json({ error: PWD_CATEGORY_ERROR });
  }

  if (!ESTIMATION_SUPPORTED_CATEGORIES.has(category)) {
    return res
      .status(400)
      .json({ error: "Unsupported category for estimation" });
  }

  let marks;
  let percentile;

  if (marksRaw !== undefined && marksRaw !== null && marksRaw !== "") {
    marks = Number(marksRaw);
    if (Number.isNaN(marks) || marks < 0 || marks > TOTAL_MARKS) {
      return res.status(400).json({ error: "Marks must be between 0 and 300" });
    }
    percentile = marksToPercentile(marks);
  } else if (
    percentileRaw !== undefined &&
    percentileRaw !== null &&
    percentileRaw !== ""
  ) {
    percentile = Number(percentileRaw);
    if (Number.isNaN(percentile) || percentile < 0 || percentile > 100) {
      return res
        .status(400)
        .json({ error: "Percentile must be between 0 and 100" });
    }
    marks = percentile >= 100 ? TOTAL_MARKS : percentileToMarks(percentile);
  } else {
    return res
      .status(400)
      .json({ error: "Provide either marks or percentile" });
  }

  let allIndiaRank = percentileToAir(percentile);
  let categoryRank = airToCat(category, allIndiaRank);

  if (marks >= TOTAL_MARKS || percentile >= 100) {
    percentile = 100;
    allIndiaRank = 1;
    categoryRank = 1;
    marks = TOTAL_MARKS;
  }

  const percentage = (marks * 100) / TOTAL_MARKS;
  return res.status(200).json({
    marks: Math.round(marks),
    percentage: Number(percentage.toFixed(5)),
    percentile: Number(percentile.toFixed(5)),
    allIndiaRank,
    categoryRank,
  });
}
