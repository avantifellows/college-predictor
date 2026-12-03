// JEE (Advanced)'s total marks, from the marks-at-rank table the estimate
// uses (public/data/JEE/jee_adv_marks_at_rank.json, one entry per year with
// its max_marks). The total has changed over the years, so it comes from the
// latest year's table, not a hard-coded 360; the estimate uses only years
// marked out of that same total.
import table from "../public/data/JEE/jee_adv_marks_at_rank.json";

const latest = Object.keys(table.years).sort().pop();

export const ADV_MAX_MARKS = table.years[latest].max_marks;

// the years on today's scale, for the marks -> rank estimate
export const advYearsOnScale = Object.values(table.years).filter(
  (y) => y.max_marks === ADV_MAX_MARKS
);

// the JoSAA form's category label -> the report's rank list
export const ADV_RANK_LIST = {
  OPEN: "CRL",
  EWS: "GEN-EWS",
  "OBC-NCL": "OBC-NCL",
  SC: "SC",
  ST: "ST",
};

// marks at a rank in one year's table (points: [rank, marks] by rank
// ascending), read off the line between the published ranks around it;
// null past the last published rank
const marksAtRank = (points, rank) => {
  if (!points.length || rank > points[points.length - 1][0]) return null;
  if (rank <= points[0][0]) return points[0][1];
  const i = points.findIndex(([r]) => r >= rank);
  const [r0, m0] = points[i - 1];
  const [r1, m1] = points[i];
  return m0 + ((m1 - m0) * (rank - r0)) / (r1 - r0);
};

/**
 * The JEE Advanced marks (out of ADV_MAX_MARKS) that reach a category rank:
 * /api/jee-adv-estimate inverted, averaged over the same years. null for
 * PwD categories or a rank past the published tables.
 */
export const advRankToMarks = (category, rank) => {
  const list = ADV_RANK_LIST[category];
  const r = Number(rank);
  if (!list || !Number.isFinite(r) || r < 1) return null;
  const marks = advYearsOnScale
    .map((y) => marksAtRank(y.lists[list] || [], r))
    .filter((m) => m !== null);
  if (!marks.length) return null;
  return {
    marks: Math.round(marks.reduce((a, b) => a + b, 0) / marks.length),
  };
};
