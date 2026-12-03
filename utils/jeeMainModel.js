// JEE Main marks (or percentile) <-> percentile, all-India rank, category rank.
// Shared by /api/jee-predict (marks -> rank) and the predictor's target-cutoff
// view (closing rank -> the marks that reach it), so the two never drift.
//
// The model revised in Aug 2026 with the academic teams (data-assistant
// analysis/academic-levels-cutoffs, PR #150), replacing the older piecewise
// fits that read ~90 percentile at 67 marks:
//   - percentile <-> marks: a Weibull-CDF-inverse curve,
//       marks = S * (-ln(1 - p/100))^(1/k),
//     anchored at 90 percentile = 85 marks and 99 percentile = 160 marks (a
//     "moderate" paper). Monotonic, saturates, never passes 300.
//   - AIR = N * (1 - p/100), N = 15 lakh candidates.
//   - category rank <-> AIR: per category, log(AIR) = b0 + b1*log(CR) +
//     b2*log(CR)^2, fitted on ~2,700 labelled Avanti JEE Main 2025 students.
//     Open needs none (its category rank is the AIR).
export const TOTAL_MARKS = 300;
export const TOTAL_TEST_TAKERS = 1500000;

// (p90, marks at p90, p99, marks at p99) for a moderate paper
const ANCHOR = [90, 85, 99, 160];
const solveSK = ([p90, m90, p99, m99]) => {
  const x90 = -Math.log(1 - p90 / 100);
  const x99 = -Math.log(1 - p99 / 100);
  const kInv =
    (Math.log(m99) - Math.log(m90)) / (Math.log(x99) - Math.log(x90));
  return { S: Math.exp(Math.log(m90) - kInv * Math.log(x90)), k: 1 / kInv };
};
const { S, k } = solveSK(ANCHOR);

// cr_air_models.json from the analysis
const CR_AIR = {
  "OBC-NCL": [2.994301380644778, 0.7376463727990962, 0.008116634409503646],
  SC: [4.829901443014002, 0.842105692516867, -0.004706354675119741],
  ST: [6.437680123152332, 0.8028635490854991, -0.008189470143248166],
  EWS: [4.7073098201655785, 0.3958857670094553, 0.03271513675279924],
};

export const ESTIMATION_SUPPORTED_CATEGORIES = new Set([
  "OPEN",
  "OBC-NCL",
  "SC",
  "ST",
  "EWS",
]);

export const marksToPercentile = (marks) =>
  100 * (1 - Math.exp(-Math.pow(marks / S, k)));
export const percentileToMarks = (percentile) =>
  Math.min(TOTAL_MARKS, S * Math.pow(-Math.log(1 - percentile / 100), 1 / k));
export const percentileToAir = (percentile) =>
  Math.max(1, Math.floor(TOTAL_TEST_TAKERS * (1 - percentile / 100)));

// solve b2*x^2 + b1*x + (b0 - ln AIR) = 0 for x = ln(CR), on the rising branch
export const airToCat = (category, air) => {
  if (category === "OPEN") return air;
  const [b0, b1, b2] = CR_AIR[category];
  const c = b0 - Math.log(air);
  let x;
  if (Math.abs(b2) < 1e-12) {
    x = -c / b1;
  } else {
    const disc = b1 * b1 - 4 * b2 * c;
    if (disc < 0) {
      x = -b1 / (2 * b2); // the curve's turning point: the largest it reaches
    } else {
      const roots = [
        (-b1 + Math.sqrt(disc)) / (2 * b2),
        (-b1 - Math.sqrt(disc)) / (2 * b2),
      ];
      x = roots.find((r) => b1 + 2 * b2 * r > 0) ?? roots[0];
    }
  }
  // a category rank is at least 1 and never above the all-India rank
  return Math.max(1, Math.min(air, Math.floor(Math.exp(x))));
};

// the fit run forwards: category rank -> all-India rank (never below the
// category rank, as airToCat keeps it)
export const catToAir = (category, cr) => {
  if (category === "OPEN") return cr;
  const [b0, b1, b2] = CR_AIR[category];
  const x = Math.log(cr);
  return Math.max(cr, Math.exp(b0 + b1 * x + b2 * x * x));
};

/**
 * The JEE Main marks (out of 300) that reach a category rank: the marks ->
 * rank estimate inverted. null for a category the model doesn't cover (PwD)
 * or a rank past the whole candidate pool.
 */
export const categoryRankToMarks = (category, categoryRank) => {
  if (!ESTIMATION_SUPPORTED_CATEGORIES.has(category)) return null;
  const cr = Number(categoryRank);
  if (!Number.isFinite(cr) || cr < 1) return null;
  const air = catToAir(category, cr);
  const percentile = 100 * (1 - air / TOTAL_TEST_TAKERS);
  if (percentile <= 0) return null;
  return {
    marks: Math.min(TOTAL_MARKS, Math.round(percentileToMarks(percentile))),
    percentile,
    allIndiaRank: Math.round(air),
  };
};
