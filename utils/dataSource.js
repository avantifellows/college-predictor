// The one-line source note under a results title ("Based on JoSAA 2025
// round 5 official data"). Year and round come from the rows themselves
// where the data carries them (Year / Round columns), so the line follows a
// data refresh; the rest is fixed here per exam. Many lists keep the loosest
// closing rank over several rounds: those say "all rounds", not one round.

const SOURCES = {
  // no Year / Round columns: the JoSAA 2025 final (round 5) closing ranks
  JoSAA: { name: "JoSAA", year: "2025", round: "round 5" },
  "JEE Main-JOSAA": { name: "JoSAA", year: "2025", round: "round 5" },
  "JEE Advanced": { name: "JoSAA", year: "2025", round: "round 5" },
  // the Year column: 2025, and 2026 for the states rebuilt from their
  // boards' round files; rounds differ by state
  NEETUG: { name: "NEET UG counselling" },
  CLAT: { name: "CLAT", round: "final allotment list" },
  CUET: { name: "CUET (UG)" },
  BITSAT: { name: "BITSAT" },
  // the lowest GATE score allotted across the six rounds
  CCMT: { name: "CCMT", round: "all six rounds" },
  "ICAR-UG": { name: "ICAR-UG" },
  "AIIMS Nursing": { name: "AIIMS B.Sc. Nursing" },
  IAT: { name: "IISER (IAT)" },
  "ACPMEC Nursing": { name: "ACPMEC", round: "final round" },
  "ACPMEC AYUSH": { name: "ACPMEC", round: "final round" },
  "JEE Main-JAC": { name: "JAC Delhi" },
  GGSIPU: { name: "GGSIPU" },
  "MP DTE": { name: "MP DTE" },
  "CSAB-NEUT": { name: "CSAB-NEUT" },
  // the regular rounds (round 1, rounds 1 and 2 combined)
  "Bihar UGEAC": { name: "BCECEB (UGEAC)", round: "rounds 1 and 2" },
  "JAC Chandigarh": { name: "JAC Chandigarh" },
  UPTAC: { name: "UPTAC" },
  HBTU: { name: "HBTU" },
  "AP EAPCET": { name: "AP EAPCET" },
  GUJCET: { name: "ACPC (GUJCET)" },
  KCET: { name: "KCET" },
  KEAM: { name: "KEAM" },
  "MHT CET": { name: "MHT CET CAP" },
  OJEE: { name: "OJEE" },
  TGEAPCET: { name: "TG EAPCET" },
  TNEA: { name: "TNEA", year: "2025", round: "final round" },
  WBJEE: { name: "WBJEE" },
  "WBJEE JEE Main": { name: "WBJEE" },
};

const distinct = (rows, keys) => {
  const key = keys.find((k) => rows.some((r) => r?.[k] != null && r[k] !== ""));
  if (!key) return [];
  return [
    ...new Set(rows.map((r) => String(r?.[key] ?? "").trim()).filter(Boolean)),
  ];
};

/** "Based on … official data" for an exam's rows, or null if unknown. */
export function dataSourceLine(exam, rows = []) {
  const src = SOURCES[exam];
  if (!src) return null;
  const years = src.year
    ? [src.year]
    : distinct(rows, ["Year", "year", "Data Year"]).sort();
  const rounds = src.round ? [] : distinct(rows, ["Round", "round"]);
  const round =
    src.round ||
    (rounds.length === 1 ? rounds[0].replace(/^Round\b/, "round") : "");
  const head = [src.name, years.join(" and "), round].filter(Boolean).join(" ");
  return `Based on ${head} official data${
    rounds.length > 1 ? " (all rounds)" : ""
  }`;
}
