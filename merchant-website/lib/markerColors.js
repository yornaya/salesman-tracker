/**
 * Marker colours for the merchant map.
 *
 * Red is reserved for clients, so the salesman palette deliberately excludes
 * red and near-red hues — a pin's colour has to say "who", never "what kind".
 */
export const CLIENT_COLOR = '#ef4444';

const SALESMAN_COLORS = [
  '#6366f1', // indigo
  '#0ea5e9', // sky
  '#10b981', // emerald
  '#f59e0b', // amber
  '#8b5cf6', // violet
  '#14b8a6', // teal
  '#3b82f6', // blue
  '#84cc16', // lime
  '#a855f7', // purple
  '#06b6d4', // cyan
];

/**
 * Pick a stable colour for an employee.
 *
 * Derived from the id rather than list position, so a salesman keeps the same
 * colour as others come and go from the map.
 */
export function colorForEmployee(employeeId) {
  const id = String(employeeId ?? '');
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return SALESMAN_COLORS[hash % SALESMAN_COLORS.length];
}

export { SALESMAN_COLORS };
