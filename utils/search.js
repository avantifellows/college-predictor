// One search behaviour for the whole site: punctuation-blind, word-by-word
// (every typed word must appear somewhere), and aware of how students
// actually say names — "iiser pune", "nit trichy", "srcc", "kgp".
// Used by the colleges tab, compare dropdowns, mock allotment, exams and
// careers, so a query that works in one place works in all of them.

export const ALIASES = {
  iit: "indian institute of technology",
  nit: "national institute of technology",
  // Indian, International (Bhubaneswar, Naya Raipur) and Indraprastha IIITs
  iiit: "institute of information technology",
  iiitdm: "information technology design and",
  iiitm: "information technology and management",
  iiser: "indian institute of science education and research",
  iisc: "indian institute of science",
  iim: "indian institute of management",
  aiims: "all india institute of medical sciences",
  gmc: "government medical college",
  nlu: "national law",
  spa: "school of planning and architecture",
  iiest: "shibpur",
  trichy: "tiruchirappalli",
  tiruchi: "tiruchirappalli",
  kozhikode: "calicut",
  bbsr: "bhubaneswar",
  gurgaon: "gurugram",
  pondicherry: "puducherry",
  ism: "dhanbad",
  nielit: "national institute of electronics and information technology",
  niftem: "national institute of food technology",
  dtu: "delhi technological",
  nsut: "netaji subhas",
  igdtuw: "indira gandhi delhi technical",
  kgp: "kharagpur",
  bhu: "banaras",
  hansraj: "hans raj",
  engg: "engineering",
  allahabad: "prayagraj",
  bangalore: "bengaluru",
  calcutta: "kolkata",
  bombay: "mumbai",
  madras: "chennai",
  mnnit: "motilal nehru",
  mnit: "malaviya",
  vnit: "visvesvaraya",
  svnit: "sardar vallabhbhai",
  manit: "maulana azad",
  nitk: "surathkal",
  vjti: "veermata jijabai",
  uiet: "university institute of engineering and technology",
  uicet: "bhatnagar",
  ssb: "bhatnagar",
  ccet: "chandigarh college of engineering",
  cca: "chandigarh college of architecture",
  pau: "punjab agricultural",
  tnau: "tamil nadu agricultural",
  gbpuat: "pant university",
  kau: "kerala agricultural",
  iet: "institute of engineering and technology",
  hbtu: "harcourt butler",
  knit: "kamla nehru institute",
  mmmut: "madan mohan malaviya",
  aktu: "abdul kalam technical",
  coep: "coep",
  srcc: "shri ram college of commerce",
  lsr: "lady shri ram",
  kmc: "kirori mal",
  stephens: "stephen",
  cse: "computer science",
  ece: "electronics and communication",
  eee: "electrical and electronics",
  mech: "mechanical",
};

// lower-case, apostrophes dropped, other punctuation to spaces:
// "St. Stephen's" -> "st stephens", so "galgotias" finds "Galgotia's"
export const plainText = (x) =>
  String(x ?? "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// Each typed word becomes a set of alternatives: itself, and its expansion.
// Bombay/Mumbai and Madras/Chennai go both ways because sources use both
// ("IIT Bombay", "VJTI, Mumbai").
const BOTH_WAYS = {
  bombay: "mumbai",
  madras: "chennai",
  bangalore: "bengaluru",
  calcutta: "kolkata",
  allahabad: "prayagraj",
};

export function queryTerms(query) {
  return plainText(query)
    .split(" ")
    .filter(Boolean)
    .map((w) => {
      const alts = [w];
      if (ALIASES[w]) alts.push(ALIASES[w]);
      for (const [a, b] of Object.entries(BOTH_WAYS)) {
        if (w === b) alts.push(a);
      }
      return alts;
    });
}

// One alternative against " plain text ": short words match only at a word
// start (so typing a prefix works): "iat" must not hit "assoc-iat-e"
export const termHits = (hay, a) =>
  a.length <= 4 ? hay.includes(` ${a}`) : hay.includes(a);

/** Does `haystack` (a string or array of strings) match every typed word? */
export function matchesQuery(haystack, query) {
  const terms = queryTerms(query);
  if (terms.length === 0) return true;
  const hay = ` ${plainText(
    Array.isArray(haystack) ? haystack.join(" ") : haystack
  )} `;
  return terms.every((alts) => alts.some((a) => termHits(hay, a)));
}

/** react-select filterOption using the same rules (for Dropdown). */
export const selectFilter = (option, input) =>
  matchesQuery(`${option.label ?? ""} ${option.data?.keywords ?? ""}`, input);

// edit distance (two swapped letters count as one edit: "indain"),
// stopping early once it passes `max`
const withinEdits = (a, b, max) => {
  if (Math.abs(a.length - b.length) > max) return false;
  let before = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      if (
        before &&
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      )
        cur[j] = Math.min(cur[j], before[j - 2] + 1);
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return false;
    before = prev;
    prev = cur;
  }
  return prev[b.length] <= max;
};

// a typed word against a name's words, forgiving typos: 1 edit from 4
// letters, 2 from 8 ("warangl", "rourkella", "tiruchirapalli"); a word
// still being typed matches the start of a longer one ("bhubanes")
const fuzzyWordHits = (words, w) => {
  if (w.length < 4) return false;
  const max = w.length >= 8 ? 2 : 1;
  return words.some(
    (x) =>
      withinEdits(w, x, max) ||
      (x.length > w.length && withinEdits(w, x.slice(0, w.length), max))
  );
};

/**
 * Like matchesQuery, but a word that matches nowhere exactly may match a
 * name word with a typo or two. Aliases still apply ("nit warangl").
 */
export function fuzzyMatchesQuery(haystack, query) {
  const terms = queryTerms(query);
  if (terms.length === 0) return true;
  const plain = plainText(
    Array.isArray(haystack) ? haystack.join(" ") : haystack
  );
  const hay = ` ${plain} `;
  const words = plain.split(" ");
  return terms.every((alts) =>
    alts.some((a) => termHits(hay, a) || fuzzyWordHits(words, a))
  );
}

/** react-select filterOption: selectFilter, forgiving typos. */
export const fuzzySelectFilter = (option, input) =>
  fuzzyMatchesQuery(
    `${option.label ?? ""} ${option.data?.keywords ?? ""}`,
    input
  );
