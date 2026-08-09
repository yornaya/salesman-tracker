/**
 * How the catalogue is presented, shared by the Inventory tab and the New
 * Order picker so the two cannot drift apart.
 */

/**
 * There is deliberately no "All".
 *
 * Parts, labour and bundles are different enough that a merged list mostly
 * gets in the way — a salesman is either pricing hardware or quoting a job.
 * Parts leads because it is the bulk of what a shop sells.
 */
export const KIND_FILTERS = [
  { key: 'product', label: 'Parts' },
  { key: 'service', label: 'Services' },
  { key: 'bundle', label: 'Bundles' },
];

export const DEFAULT_KIND = 'product';

export const KIND_ICON = { product: '📦', service: '🔧', bundle: '🎁' };

const UNCATEGORISED = 'Uncategorised';

/**
 * Group catalogue items into SectionList sections by category.
 *
 * The server already returns them in category-then-name order, so a section
 * starts wherever the category changes — no sorting here, and nothing to
 * disagree with the merchant site about.
 *
 * Built by walking the list rather than bucketing into an object: keys that
 * look like integers ("2024") are enumerated before string keys whatever the
 * insertion order, which would silently reorder those sections.
 *
 * @param {Array} items
 * @returns {Array<{title: string, data: Array}>}
 */
export function groupByCategory(items = []) {
  const sections = [];
  for (const item of items) {
    const title = (item.category || '').trim() || UNCATEGORISED;
    const current = sections[sections.length - 1];

    // Case-insensitive, matching how the server sorted them: it treats
    // "Hardware" and "hardware" as one category, so splitting them into two
    // sections here would produce a heading repeated with different casing.
    // The first spelling seen wins, since that is the one already on screen.
    const sameAsCurrent =
      current && current.title.localeCompare(title, undefined, { sensitivity: 'base' }) === 0;

    if (!sameAsCurrent) sections.push({ title, data: [item] });
    else current.data.push(item);
  }
  return sections;
}
