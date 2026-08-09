/**
 * Whitelist-driven ORDER BY construction for the paginated list endpoints.
 *
 * The client sends a *key*, never a column. That key is looked up in a table
 * of pre-written SQL expressions owned by this codebase; anything unrecognised
 * silently falls back to the default. No caller-supplied string is ever
 * concatenated into SQL, which is what keeps `?sortBy=` from being an
 * injection point.
 */

/** Sorting text by raw bytes puts 'Zebra' before 'apple'. Users expect A→Z. */
const TEXT = (expr) => `LOWER(${expr})`;

/**
 * Build an ORDER BY clause from a request's query string.
 *
 * @param {object} query - req.query
 * @param {object} spec
 * @param {object} spec.columns - key → SQL expression. A value may be a plain
 *   string, or `{ expr, then }` where `then` is a fixed secondary ordering
 *   applied after `expr` (used to sort within a group).
 * @param {string} spec.defaultKey - key used when none/an unknown one is sent
 * @param {'asc'|'desc'} [spec.defaultDir='asc'] - direction when none is sent
 * @param {string} spec.tiebreaker - a unique column. Without a total ordering,
 *   rows with equal sort values can repeat or vanish across page boundaries,
 *   because LIMIT/OFFSET re-runs the sort per page.
 * @param {{key: string, expr: string}} [spec.groupBy] - a column that always
 *   leads the ordering, whatever the caller asked to sort by. Used where rows
 *   are presented in sections: the section must stay contiguous, so the chosen
 *   column can only order rows *within* a section. Skipped when the caller is
 *   sorting by the grouping column itself.
 * @returns {{ orderBy: string, sortBy: string, sortDir: 'asc'|'desc' }}
 */
function buildOrderBy(query = {}, { columns, defaultKey, defaultDir = 'asc', tiebreaker, groupBy }) {
  const requestedKey = query.sortBy;
  const key =
    typeof requestedKey === 'string' &&
    Object.prototype.hasOwnProperty.call(columns, requestedKey)
      ? requestedKey
      : defaultKey;

  const requestedDir = String(query.sortDir || '').toLowerCase();
  const dir =
    requestedDir === 'desc' ? 'desc' : requestedDir === 'asc' ? 'asc' : defaultDir;
  const sql = dir === 'desc' ? 'DESC' : 'ASC';

  const spec = columns[key];
  const { expr, then } = typeof spec === 'string' ? { expr: spec, then: null } : spec;

  const parts = [];

  // The grouping column leads, always ascending. Sorting by price must not be
  // allowed to interleave categories — a section that is not contiguous cannot
  // be rendered as a section at all.
  if (groupBy && key !== groupBy.key) {
    parts.push(`${groupBy.expr} ASC NULLS LAST`);
  }

  // NULLS LAST in both directions: a product with no category belongs at the
  // bottom of the list, not floating to the top the moment you reverse it.
  parts.push(`${expr} ${sql} NULLS LAST`);
  if (then) parts.push(then);
  parts.push(tiebreaker);

  return { orderBy: parts.join(', '), sortBy: key, sortDir: dir };
}

module.exports = { buildOrderBy, TEXT };
