import { useState, useEffect, useRef, useCallback } from 'react';
import { locationAPI } from '../services/api';
import Pagination from './Pagination';
import { colorForEmployee } from '../lib/markerColors';

// Each salesman paginates independently, so the page can stay short.
const PINGS_PER_PAGE = 10;

/**
 * A collapsible panel showing location pings, grouped by salesman.
 *
 * One interleaved feed made it impossible to follow any single person, and a
 * busy team turned the panel into noise. Instead this shows a compact roster —
 * one line each — and only loads a salesman's pings when their row is opened.
 *
 * The roster comes from GET /locations/summary; pings come per-salesman from
 * GET /locations/recent?employeeId=..., so pagination is per salesman rather
 * than slices of a merged list.
 */
export default function LocationLogOverlay({ livePings = [], onPingClick }) {
  const [isOpen, setIsOpen] = useState(false);
  const [salesmen, setSalesmen] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newCount, setNewCount] = useState(0);

  // Only one salesman is expanded at a time — an accordion keeps the panel
  // short no matter how many salesmen there are.
  const [expandedId, setExpandedId] = useState(null);
  // { [employeeId]: { rows, total, page, loading } }
  const [pings, setPings] = useState({});

  const lastSeenId = useRef(0);

  // ─── Roster ──────────────────────────────────────────────────────────
  const fetchSummary = useCallback(async () => {
    try {
      const res = await locationAPI.getPingSummary();
      setSalesmen(res.data.salesmen || []);
    } catch {
      // Non-critical: the map is the primary view, this panel is a detail.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSummary();
  }, [fetchSummary]);

  // ─── One salesman's pings ────────────────────────────────────────────
  const fetchPings = useCallback(async (employeeId, page) => {
    setPings((prev) => ({
      ...prev,
      [employeeId]: { ...(prev[employeeId] || { rows: [], total: 0 }), page, loading: true },
    }));

    try {
      const res = await locationAPI.getRecentPings({
        employeeId,
        page,
        limit: PINGS_PER_PAGE,
      });
      setPings((prev) => ({
        ...prev,
        [employeeId]: {
          rows: res.data.pings || [],
          total: res.data.total || 0,
          page,
          loading: false,
        },
      }));
    } catch {
      setPings((prev) => ({
        ...prev,
        [employeeId]: { rows: [], total: 0, page, loading: false },
      }));
    }
  }, []);

  const toggleSalesman = (employeeId) => {
    if (expandedId === employeeId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(employeeId);
    // Refetch on open so a section reopened later is not showing stale pings.
    fetchPings(employeeId, 1);
  };

  // ─── Live pings ──────────────────────────────────────────────────────
  // A live ping updates the roster line whether or not that salesman is open,
  // and is prepended to their list when it is.
  useEffect(() => {
    const incoming = livePings.filter((p) => p._pingId && p._pingId > lastSeenId.current);
    if (incoming.length === 0) return;

    lastSeenId.current = Math.max(lastSeenId.current, ...incoming.map((p) => p._pingId));

    setSalesmen((prev) => {
      const next = prev.map((s) => ({ ...s }));
      for (const p of incoming) {
        const existing = next.find((s) => s.employee_id === p.employeeId);
        if (existing) {
          existing.ping_count += 1;
          existing.last_timestamp = p.timestamp || new Date().toISOString();
          existing.is_tracking = true;
        } else {
          // First ever ping from this salesman — they are not in the roster yet.
          next.push({
            employee_id: p.employeeId,
            employee_name: p.employeeName,
            ping_count: 1,
            last_timestamp: p.timestamp || new Date().toISOString(),
            is_tracking: true,
          });
        }
      }
      return next.sort((a, b) => new Date(b.last_timestamp) - new Date(a.last_timestamp));
    });

    setPings((prev) => {
      const next = { ...prev };
      for (const p of incoming) {
        const section = next[p.employeeId];
        // Only page 1 shows the newest pings; prepending onto page 3 would be
        // wrong. The row is already persisted, so dedupe on log_id.
        if (!section || section.page !== 1) continue;
        if (p.logId && section.rows.some((r) => r.log_id === p.logId)) continue;

        next[p.employeeId] = {
          ...section,
          total: section.total + 1,
          rows: [
            {
              log_id: p.logId,
              employee_id: p.employeeId,
              employee_name: p.employeeName,
              latitude: p.latitude,
              longitude: p.longitude,
              timestamp: p.timestamp || new Date().toISOString(),
              _live: true,
            },
            ...section.rows,
          ].slice(0, PINGS_PER_PAGE),
        };
      }
      return next;
    });

    if (!isOpen) setNewCount((c) => c + incoming.length);
  }, [livePings, isOpen]);

  const toggleOpen = () => {
    setIsOpen((o) => !o);
    if (!isOpen) {
      setNewCount(0);
      fetchSummary(); // catch up on anything missed while closed
    }
  };

  // ─── Formatting ──────────────────────────────────────────────────────
  function formatTime(isoString) {
    if (!isoString) return '';
    const d = new Date(isoString);
    const diffSec = Math.floor((new Date() - d) / 1000);

    if (diffSec < 60) return `${Math.max(diffSec, 0)}s ago`;
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return d.toLocaleString('en-IN', {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
  }

  /** Green under 2 minutes, amber under 15, grey beyond. */
  function freshnessColor(isoString) {
    const diffMin = (new Date() - new Date(isoString)) / 60000;
    if (diffMin < 2) return 'var(--success)';
    if (diffMin < 15) return 'var(--warning)';
    return 'var(--gray-400)';
  }

  const totalPings = salesmen.reduce((sum, s) => sum + s.ping_count, 0);

  // ─── Styles ──────────────────────────────────────────────────────────
  const toggleBtnStyle = {
    position: 'fixed', bottom: '1.5rem', right: '1.5rem', zIndex: 60,
    display: 'flex', alignItems: 'center', gap: '0.5rem',
    padding: '0.75rem 1.25rem', borderRadius: '999px', border: 'none',
    background: isOpen ? 'var(--gray-800)' : 'var(--primary)', color: '#fff',
    fontSize: '0.875rem', fontWeight: 600, cursor: 'pointer',
    boxShadow: '0 4px 16px rgba(0,0,0,0.25)', transition: 'all 0.25s ease',
  };

  const overlayStyle = {
    position: 'fixed', bottom: '5.5rem', right: '1.5rem', zIndex: 59,
    width: '360px', maxWidth: 'calc(100vw - 3rem)', maxHeight: '460px',
    background: '#fff', borderRadius: '12px',
    boxShadow: '0 10px 40px rgba(0,0,0,0.2)', border: '1px solid var(--gray-200)',
    display: isOpen ? 'flex' : 'none', flexDirection: 'column',
    overflow: 'hidden', animation: 'slideUp 0.25s ease',
  };

  const emptyStyle = {
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    justifyContent: 'center', padding: '2.5rem 1rem',
    color: 'var(--gray-400)', textAlign: 'center',
  };

  return (
    <>
      <button onClick={toggleOpen} style={toggleBtnStyle} title={isOpen ? 'Close location log' : 'Open location log'}>
        <span style={{ fontSize: '1.1rem' }}>{isOpen ? '✕' : '📍'}</span>
        <span>{isOpen ? 'Close' : 'Location Log'}</span>
        {!isOpen && newCount > 0 && (
          <span style={{
            background: '#ef4444', color: '#fff', fontSize: '0.7rem', fontWeight: 700,
            borderRadius: '999px', padding: '0.125rem 0.4rem', minWidth: 18, textAlign: 'center',
          }}>
            {newCount > 99 ? '99+' : newCount}
          </span>
        )}
      </button>

      <div style={overlayStyle}>
        <style>{`
          @keyframes slideUp {
            from { opacity: 0; transform: translateY(16px); }
            to   { opacity: 1; transform: translateY(0); }
          }
          .log-list::-webkit-scrollbar { width: 6px; }
          .log-list::-webkit-scrollbar-track { background: transparent; }
          .log-list::-webkit-scrollbar-thumb { background: var(--gray-300); border-radius: 3px; }
          .log-list::-webkit-scrollbar-thumb:hover { background: var(--gray-400); }
          .salesman-row:hover { background: var(--gray-100) !important; }
          .ping-row:hover { background: var(--gray-100) !important; }
        `}</style>

        {/* Header */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '0.75rem 1rem', borderBottom: '1px solid var(--gray-200)',
          background: 'var(--gray-50)',
        }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--gray-800)' }}>
              Location Log
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--gray-500)' }}>
              {loading
                ? 'Loading…'
                : `${salesmen.length} salesman${salesmen.length === 1 ? '' : 'men'} · ${totalPings} ping${totalPings === 1 ? '' : 's'}`}
            </div>
          </div>
          <button
            onClick={() => setIsOpen(false)}
            aria-label="Close location log"
            style={{
              background: 'none', border: 'none', cursor: 'pointer',
              fontSize: '1.1rem', color: 'var(--gray-400)', padding: '0.25rem', lineHeight: 1,
            }}
          >
            ✕
          </button>
        </div>

        {/* Roster */}
        <div className="log-list" style={{ flex: 1, overflowY: 'auto', padding: '0.375rem' }}>
          {loading ? (
            <div style={emptyStyle}>
              <p style={{ fontSize: '0.8rem' }}>Loading location history…</p>
            </div>
          ) : salesmen.length === 0 ? (
            <div style={emptyStyle}>
              <div style={{ fontSize: '1.75rem', marginBottom: '0.5rem' }}>🗺️</div>
              <p style={{ fontSize: '0.82rem', fontWeight: 500 }}>No location pings yet</p>
              <p style={{ fontSize: '0.72rem', marginTop: '0.25rem' }}>
                Pings appear here as salesmen check in from the app.
              </p>
            </div>
          ) : (
            salesmen.map((s) => {
              const expanded = expandedId === s.employee_id;
              const section = pings[s.employee_id];

              return (
                <div key={s.employee_id} style={{ marginBottom: '0.25rem' }}>
                  {/* Salesman line */}
                  <button
                    className="salesman-row"
                    onClick={() => toggleSalesman(s.employee_id)}
                    aria-expanded={expanded}
                    style={{
                      width: '100%', display: 'flex', alignItems: 'center', gap: '0.5rem',
                      padding: '0.5rem 0.625rem', borderRadius: '7px', border: 'none',
                      background: expanded ? 'var(--gray-100)' : 'transparent',
                      cursor: 'pointer', textAlign: 'left', font: 'inherit',
                      transition: 'background 0.15s',
                    }}
                  >
                    {/* Same colour as this salesman's map pin. */}
                    <span style={{
                      width: 9, height: 9, borderRadius: '50%', flexShrink: 0,
                      background: colorForEmployee(s.employee_id),
                    }} />
                    <span style={{
                      flex: 1, minWidth: 0, fontWeight: 600, fontSize: '0.82rem',
                      color: 'var(--gray-800)', whiteSpace: 'nowrap',
                      overflow: 'hidden', textOverflow: 'ellipsis',
                    }}>
                      {s.employee_name || 'Unknown'}
                    </span>
                    <span style={{ fontSize: '0.68rem', color: 'var(--gray-400)', flexShrink: 0 }}>
                      {s.ping_count}
                    </span>
                    <span style={{
                      fontSize: '0.68rem', flexShrink: 0, whiteSpace: 'nowrap',
                      color: freshnessColor(s.last_timestamp),
                    }}>
                      {formatTime(s.last_timestamp)}
                    </span>
                    <span aria-hidden="true" style={{
                      fontSize: '0.6rem', color: 'var(--gray-400)', flexShrink: 0,
                      transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s',
                    }}>
                      ▶
                    </span>
                  </button>

                  {/* That salesman's pings */}
                  {expanded && (
                    <div style={{
                      paddingLeft: '1.25rem', borderLeft: `2px solid ${colorForEmployee(s.employee_id)}`,
                      marginLeft: '0.75rem', marginTop: '0.125rem',
                    }}>
                      {section?.loading ? (
                        <p style={{ fontSize: '0.72rem', color: 'var(--gray-400)', padding: '0.5rem' }}>
                          Loading…
                        </p>
                      ) : !section || section.rows.length === 0 ? (
                        <p style={{ fontSize: '0.72rem', color: 'var(--gray-400)', padding: '0.5rem' }}>
                          No pings on this page.
                        </p>
                      ) : (
                        <>
                          {section.rows.map((ping, idx) => (
                            <button
                              key={ping.log_id || `live-${idx}`}
                              className="ping-row"
                              onClick={() => onPingClick && onPingClick(ping)}
                              title="Show this position on the map"
                              style={{
                                width: '100%', display: 'flex', alignItems: 'center',
                                justifyContent: 'space-between', gap: '0.5rem',
                                padding: '0.3rem 0.5rem', borderRadius: '5px', border: 'none',
                                background: ping._live ? 'var(--primary-light)' : 'transparent',
                                cursor: 'pointer', textAlign: 'left', font: 'inherit',
                                transition: 'background 0.15s',
                              }}
                            >
                              <span style={{
                                fontSize: '0.7rem', color: 'var(--gray-600)',
                                fontFamily: 'monospace', whiteSpace: 'nowrap',
                              }}>
                                {parseFloat(ping.latitude).toFixed(4)}, {parseFloat(ping.longitude).toFixed(4)}
                              </span>
                              <span style={{
                                fontSize: '0.68rem', color: 'var(--gray-400)',
                                whiteSpace: 'nowrap', flexShrink: 0,
                              }}>
                                {formatTime(ping.timestamp)}
                              </span>
                            </button>
                          ))}

                          {section.total > PINGS_PER_PAGE && (
                            <div style={{ padding: '0.25rem 0.25rem 0.5rem' }}>
                              <Pagination
                                currentPage={section.page}
                                totalItems={section.total}
                                pageSize={PINGS_PER_PAGE}
                                onPageChange={(p) => fetchPings(s.employee_id, p)}
                              />
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </>
  );
}
