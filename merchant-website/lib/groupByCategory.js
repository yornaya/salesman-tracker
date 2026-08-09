/**
 * Split a page of rows into contiguous category sections.
 *
 * The server keeps rows category-contiguous under every sort (see `groupBy` in
 * backend-server/src/utils/sorting.js), so a section starts wherever the
 * category changes — nothing is sorted here.
 *
 * Deliberately independent of whatever the table is sorted by. Deriving it
 * from the sort key was a bug: the key changes the instant a header is
 * clicked, while the rows on screen are still the previous response, so for
 * one render it grouped rows that were not in category order. The fragments
 * repeated category names, which collide as React keys and leave the table
 * visibly corrupted rather than merely mis-ordered.
 *
 * Built as a list rather than an object because numeric-looking keys ("2024")
 * are enumerated before string keys whatever the insertion order, which would
 * silently reorder those sections.
 *
 * @param {Array} rows
 * @param {string} [fallback] - heading for rows with no category
 * @returns {Array<{category: string, items: Array}>}
 */
export default function groupByCategory(rows = [], fallback = 'Uncategorized') {
  const groups = [];
  for (const row of rows) {
    const category = (row.category || '').trim() || fallback;
    const current = groups[groups.length - 1];
    // Case-insensitive, matching how the server ordered them: it treats
    // "Hardware" and "hardware" as one category, so comparing exactly would
    // show the same heading twice in different casing.
    const same =
      current &&
      current.category.localeCompare(category, undefined, { sensitivity: 'base' }) === 0;
    if (!same) groups.push({ category, items: [row] });
    else current.items.push(row);
  }
  return groups;
}
