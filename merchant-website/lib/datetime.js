/**
 * Date/time formatting shared by the list tables.
 *
 * Times are shown on a 24-hour clock. Note `hourCycle: 'h23'` rather than
 * `hour12: false` — the latter selects the h24 cycle in several locales, which
 * renders midnight as "24:00" on the *previous* day's date.
 */

const DATE_OPTS = { day: 'numeric', month: 'short', year: 'numeric' };
const TIME_OPTS = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };

const LOCALE = 'en-IN';

/** e.g. "8 Mar 2026 09:05" — empty string for a missing/unparseable value. */
export function formatDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString(LOCALE, DATE_OPTS)} ${d.toLocaleTimeString(LOCALE, TIME_OPTS)}`;
}

/** Date only, for places where the time would just be noise. */
export function formatDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(LOCALE, DATE_OPTS);
}
