/**
 * A clickable table header.
 *
 * The click target is a real <button> rather than an onClick on the <th> so
 * the column can be reached and activated from the keyboard, and `aria-sort`
 * tells a screen reader which column the table is ordered by and which way.
 */
export default function SortableTh({ label, sortKey, activeKey, dir, onSort }) {
  const active = activeKey === sortKey;

  return (
    <th aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        title={`Sort by ${label}`}
        style={{
          // Strip the button chrome so the header still reads as a header.
          background: 'none',
          border: 'none',
          padding: 0,
          font: 'inherit',
          color: active ? 'var(--primary)' : 'inherit',
          cursor: 'pointer',
          userSelect: 'none',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.25rem',
          transition: 'color 0.15s',
        }}
      >
        {label}
        {/* Decorative: aria-sort on the <th> already conveys this. */}
        <span aria-hidden="true" style={{ fontSize: '0.7em', opacity: active ? 1 : 0.25 }}>
          {active ? (dir === 'asc' ? '▲' : '▼') : '▲'}
        </span>
      </button>
    </th>
  );
}
