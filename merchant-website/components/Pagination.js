/**
 * Reusable pagination component.
 *
 * Usage:
 *   <Pagination
 *     currentPage={page}
 *     totalItems={filtered.length}
 *     pageSize={ITEMS_PER_PAGE}
 *     onPageChange={setPage}
 *   />
 */
export default function Pagination({
  currentPage,
  totalItems,
  pageSize = 10,
  onPageChange,
}) {
  const totalPages = Math.ceil(totalItems / pageSize);
  if (totalPages <= 1) return null;

  // Build visible page numbers with ellipsis
  const getPageNumbers = () => {
    const pages = [];
    const maxVisible = 5; // show at most 5 page buttons

    if (totalPages <= maxVisible + 2) {
      // Show all pages
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      // Always show first page
      pages.push(1);

      let start = Math.max(2, currentPage - 1);
      let end = Math.min(totalPages - 1, currentPage + 1);

      // Adjust window when near edges
      if (currentPage <= 3) {
        end = Math.min(maxVisible - 1, totalPages - 1);
      }
      if (currentPage >= totalPages - 2) {
        start = Math.max(2, totalPages - maxVisible + 2);
      }

      if (start > 2) pages.push('...');
      for (let i = start; i <= end; i++) pages.push(i);
      if (end < totalPages - 1) pages.push('...');

      // Always show last page
      pages.push(totalPages);
    }
    return pages;
  };

  const go = (page) => {
    if (page < 1 || page > totalPages || page === currentPage) return;
    onPageChange(page);
  };

  const btnBase = {
    padding: '6px 12px',
    border: '1px solid var(--gray-200)',
    borderRadius: 6,
    fontSize: '0.85rem',
    fontWeight: 500,
    cursor: 'pointer',
    background: '#fff',
    color: 'var(--gray-700)',
    transition: 'all 0.15s ease',
    minWidth: 36,
    textAlign: 'center',
    userSelect: 'none',
  };

  const activeBtn = {
    ...btnBase,
    background: 'var(--primary)',
    color: '#fff',
    border: '1px solid var(--primary)',
    fontWeight: 600,
  };

  const disabledBtn = {
    ...btnBase,
    opacity: 0.4,
    cursor: 'not-allowed',
  };

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        marginTop: '1.5rem',
        flexWrap: 'wrap',
      }}
    >
      <button
        style={currentPage === 1 ? disabledBtn : btnBase}
        disabled={currentPage === 1}
        onClick={() => go(currentPage - 1)}
        onMouseEnter={(e) => {
          if (currentPage !== 1) e.currentTarget.style.background = 'var(--gray-100)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.background = '#fff';
        }}
      >
        ‹ Prev
      </button>

      {getPageNumbers().map((p, idx) =>
        p === '...' ? (
          <span
            key={`ellipsis-${idx}`}
            style={{
              padding: '6px 4px',
              color: 'var(--gray-400)',
              fontSize: '0.85rem',
              letterSpacing: 2,
            }}
          >
            …
          </span>
        ) : (
          <button
            key={p}
            style={p === currentPage ? activeBtn : btnBase}
            onClick={() => go(p)}
            onMouseEnter={(e) => {
              if (p !== currentPage) e.currentTarget.style.background = 'var(--gray-100)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = p === currentPage ? 'var(--primary)' : '#fff';
            }}
          >
            {p}
          </button>
        )
      )}

      <button
        style={currentPage === totalPages ? disabledBtn : btnBase}
        disabled={currentPage === totalPages}
        onClick={() => go(currentPage + 1)}
        onMouseEnter={(e) => {
          if (currentPage !== totalPages) e.currentTarget.style.background = 'var(--gray-100)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.background = '#fff';
        }}
      >
        Next ›
      </button>
    </div>
  );
}
