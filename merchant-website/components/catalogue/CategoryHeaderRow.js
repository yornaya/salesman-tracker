/**
 * The grey band that starts a category section in a catalogue table.
 *
 * Shared by Products, Services and Bundles so the three tabs cannot drift
 * apart on section styling. `colSpan` differs because the three tables have
 * different column counts.
 */
export default function CategoryHeaderRow({ category, count, noun, colSpan }) {
  return (
    <tr className="category-header-row">
      <td
        colSpan={colSpan}
        className="category-header-cell"
        style={{
          background: 'var(--gray-100)',
          fontWeight: 700,
          fontSize: '0.9rem',
          padding: '0.6rem 1rem',
          color: 'var(--gray-600)',
          textTransform: 'uppercase',
          letterSpacing: '0.04em',
          borderBottom: '2px solid var(--gray-200)',
        }}
      >
        {category}
        <span
          style={{
            fontWeight: 400,
            fontSize: '0.75rem',
            color: 'var(--gray-400)',
            marginLeft: 8,
          }}
        >
          {count} {noun}
          {count !== 1 ? 's' : ''}
        </span>
      </td>
    </tr>
  );
}
