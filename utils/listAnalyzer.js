/**
 * Tags a JoSAA choice list for the mock allotment's results
 * (components/MockResults.js): each choice the student made, and every
 * other eligible programme, gets reach / match / safety against the
 * student's own rank, shown as Low / Moderate / High Chance.
 *
 * The thresholds come from avanti-student-tutorial.html's tagOf(). The
 * closing rank already resolves the better of the Gender-Neutral and
 * Female-only pools (findSeatForChoice in josaaSimulator.js), so a reach
 * tag means neither pool admitted.
 *
 * "Reachable" is checked at the LAST round (loosest): this evaluates the
 * list overall, not a specific round of a specific simulated run.
 */

import {
  studentRankForInstitute,
  findSeatForChoice,
  TOTAL_ROUNDS,
} from "./josaaSimulator";

// Same ratios and thresholds as the tutorial's tagOf(): closing rank
// noticeably TIGHTER than your rank is a stretch (reach); moderately looser
// is comfortable (match); looser still is a near-certain admit (safety).
const REACH_RATIO = 0.95;
const MATCH_RATIO = 1.6;

export function tagForRank(closingRank, rank) {
  if (closingRank < rank * REACH_RATIO) return "reach";
  if (closingRank <= rank * MATCH_RATIO) return "match";
  return "safety";
}

const pairKey = (institute, program) => `${institute}|${program}`;

/** Closing rank at the final round, or null if there's no seat row for this
 * institute+program at all under the student's category/quota/gender, so
 * the tag stays null only here, never for a merely-tight "reach" pick. */
function closingRankAtFinalRound(
  institute,
  program,
  seatIndex,
  profile,
  collegesByName,
  rank
) {
  const seat = findSeatForChoice(
    institute,
    program,
    TOTAL_ROUNDS,
    seatIndex,
    profile,
    collegesByName,
    rank
  );
  return seat ? seat.closing : null;
}

/**
 * Tags the student's choice list and every other eligible programme.
 * Returns:
 *   evaluated   their choices, in their order, each with rank, closingRank
 *               and tag (null when no seat row exists for them)
 *   nReach, nMatch, nSafety   how many of their choices have each tag
 *   candidates  every programme in `catalog` not on their list that has a
 *               seat row: { institute, program, closingRank, tag }
 */
export function analyzeList({
  choices,
  catalog,
  seatIndex,
  collegesByName,
  profile,
}) {
  const evaluated = choices.map((choice) => {
    const rank = studentRankForInstitute(
      profile,
      choice.institute,
      collegesByName
    );
    const closingRank =
      rank != null
        ? closingRankAtFinalRound(
            choice.institute,
            choice.program,
            seatIndex,
            profile,
            collegesByName,
            rank
          )
        : null;
    return {
      ...choice,
      rank,
      closingRank,
      tag: closingRank != null ? tagForRank(closingRank, rank) : null,
    };
  });

  const nReach = evaluated.filter((c) => c.tag === "reach").length;
  const nMatch = evaluated.filter((c) => c.tag === "match").length;
  const nSafety = evaluated.filter((c) => c.tag === "safety").length;

  const inListKeys = new Set(
    choices.map((c) => pairKey(c.institute, c.program))
  );
  const candidates = [];
  for (const item of catalog) {
    if (inListKeys.has(pairKey(item.institute, item.program))) continue;
    const rank = studentRankForInstitute(
      profile,
      item.institute,
      collegesByName
    );
    if (rank == null) continue;
    const closingRank = closingRankAtFinalRound(
      item.institute,
      item.program,
      seatIndex,
      profile,
      collegesByName,
      rank
    );
    if (closingRank == null) continue;
    candidates.push({
      institute: item.institute,
      program: item.program,
      closingRank,
      tag: tagForRank(closingRank, rank),
    });
  }

  return { evaluated, nReach, nMatch, nSafety, candidates };
}
