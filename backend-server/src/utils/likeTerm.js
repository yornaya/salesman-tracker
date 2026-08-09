/**
 * Turn a user's search box contents into a LIKE/ILIKE pattern that matches
 * them literally.
 *
 * The term reaches the database as a bound parameter, so this is not about
 * injection — it is about meaning. `%` and `_` are wildcards to LIKE, so a
 * merchant searching their catalogue for "50%" was matching every row, and
 * "SLM_1234" silently matched "SLM-1234" too. Both read as the search being
 * broken rather than as the pattern language leaking through.
 *
 * A term of nothing but wildcards also degenerates into a full scan with
 * backtracking, which is worth avoiding on a table that only grows.
 *
 * Backslash is Postgres' default LIKE escape character, so no ESCAPE clause is
 * needed at the call site — but backslash itself has to be escaped first, or
 * a trailing one would escape the closing wildcard.
 */
function likeTerm(search) {
  return `%${String(search).trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

module.exports = { likeTerm };
