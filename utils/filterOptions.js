// A list page's filter dropdowns offer only choices that can still match.
// For one filter, take the rows every OTHER active filter lets through; an
// option stays if at least one of those rows matches it. So Law on the
// Colleges tab lists CLAT and CUET (UG) as tests, not NEET. The current pick
// always stays listed, so a selection never vanishes from its own dropdown.
// The search box is left out: it is typed text, not a filter.
//
// filters: { key: { value, test: (row, value) => bool } }, where test is
// also the page's own filter for that key and is true for the "any" value
// ("All", "" or null).

/** Rows that pass every filter except `key`. */
export const rowsForFilter = (rows, filters, key) => {
  const others = Object.entries(filters).filter(([k]) => k !== key);
  return rows.filter((row) => others.every(([, f]) => f.test(row, f.value)));
};

/** The options of filter `key` that some of those rows have. `has` is
 *  the filter's own test unless given: a list built from a data column
 *  passes one that reads the column, so a row marked "Any city" doesn't
 *  keep every city of India listed once a state is picked. */
export const liveOptions = (
  rows,
  filters,
  key,
  options,
  has = filters[key].test
) => {
  const pool = rowsForFilter(rows, filters, key);
  const { value } = filters[key];
  return options.filter(
    (o) => o.value === value || pool.some((row) => has(row, o.value))
  );
};
