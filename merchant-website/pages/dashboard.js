import { useEffect, useState, useRef, useCallback } from 'react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import { FLAG_COOKIE } from '../lib/sessionFlag';
import toast from 'react-hot-toast';
import Layout from '../components/Layout';
import MapView from '../components/MapView';
import LocationLogOverlay from '../components/LocationLogOverlay';
import { locationAPI, employeeAPI, orderAPI, inventoryAPI, clientAPI } from '../services/api';
import {
  connectSocket, disconnectSocket, onLocationUpdate, onTrackingStopped,
  onGeofenceBreach, onGeofenceReturn,
} from '../services/socket';
import { colorForEmployee, CLIENT_COLOR } from '../lib/markerColors';

/** Metres, read the way a person would say them. */
function formatMetres(m) {
  const n = Number(m) || 0;
  return n >= 1000 ? `${(n / 1000).toFixed(1)} km` : `${Math.round(n)} m`;
}

/** How long since a breach opened. */
function formatSince(iso) {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'under a minute';
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hrs}h ${rem}m` : `${hrs}h`;
}

export default function DashboardPage() {
  const router = useRouter();
  const [locations, setLocations] = useState([]);
  const [clients, setClients] = useState([]);
  const [socketStatus, setSocketStatus] = useState('connecting');
  const [stats, setStats] = useState({
    totalOrders: 0,
    inventoryCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [livePings, setLivePings] = useState([]);
  const [flyToTarget, setFlyToTarget] = useState(null);
  // The past ping currently pinned to the map, if any.
  const [highlightPing, setHighlightPing] = useState(null);
  // Salesmen currently outside their working area, keyed by employee id.
  const [breaches, setBreaches] = useState({});
  const pingCounter = useRef(0);
  const merchantData = useRef(null);

  // ─── Initial data load ───────────────────────────────────────────────
  // Counts come from the server. Fetching every order and every product just to
  // call .length on them made the dashboard's cost grow with the whole dataset.
  const fetchStats = useCallback(async () => {
    try {
      const [orderRes, invRes] = await Promise.all([
        orderAPI.stats(),
        inventoryAPI.list({ page: 1, limit: 1 }),
      ]);

      setStats((prev) => ({
        ...prev,
        totalOrders: orderRes.data.active ?? 0,
        inventoryCount: invRes.data.total ?? 0,
      }));
    } catch (err) {
      // Silently fail — stats will update on next poll
    }
  }, []);

  /**
   * Salesmen currently outside their working area.
   *
   * Read from the server rather than accumulated from socket events alone: a
   * breach that happened before this tab was opened — or while it was closed,
   * or during a dropped socket — has no event to catch, and the merchant would
   * see nothing at all. The server holds the open breaches, so the banner
   * survives a refresh and is a standing reminder rather than a moment.
   */
  const fetchBreaches = useCallback(async () => {
    try {
      const res = await locationAPI.getGeofenceEvents();
      const open = res.data.open || [];
      setBreaches(
        Object.fromEntries(
          open.map((e) => [
            e.employee_id,
            {
              employeeId: e.employee_id,
              employeeName: e.employee_name,
              latitude: e.latitude,
              longitude: e.longitude,
              distanceM: e.distance_m,
              radiusM: e.radius_m,
              overshootM: Math.max(0, (e.distance_m || 0) - (e.radius_m || 0)),
              since: e.started_at,
            },
          ])
        )
      );
    } catch {
      // Non-critical: the live socket events still populate the banner.
    }
  }, []);

  const fetchClients = useCallback(async () => {
    try {
      // Only active clients belong on the live map.
      const res = await clientAPI.list({ page: 1, limit: 200, status: 'active' });
      setClients(res.data.clients || []);
    } catch {
      // Non-fatal — the map still works without client pins.
    }
  }, []);

  const fetchLocations = useCallback(async () => {
    try {
      const locRes = await employeeAPI.getLocations();
      setLocations(locRes.data.locations || []);
    } catch (err) {
      toast.error('Failed to load locations');
    } finally {
      setLoading(false);
    }
  }, []);

  // ─── Auth check & initial load ───────────────────────────────────────
  useEffect(() => {
    const token = Cookies.get(FLAG_COOKIE);
    if (!token) {
      router.push('/login');
      return;
    }

    // Store merchant data for socket connection
    try {
      const data = Cookies.get('merchant_data');
      if (data) merchantData.current = JSON.parse(data);
    } catch {}

    fetchLocations();
    fetchStats();
    fetchClients();
    fetchBreaches();
  }, [router, fetchLocations, fetchStats, fetchClients, fetchBreaches]);

  // ─── Socket.io: real-time location updates ───────────────────────────
  useEffect(() => {
    const merchant = merchantData.current;
    if (!merchant?.id) {
      setSocketStatus('no-merchant');
      return;
    }

    // Connecting is asynchronous now: the handshake needs a short-lived ticket
    // fetched from the server, because the real token lives in an HttpOnly
    // cookie the page cannot read.
    //
    // The effect can therefore be torn down before the socket exists. `live`
    // guards that: a dashboard unmounted mid-handshake must not leave a
    // connection behind, and must not report status for one either.
    let live = true;
    let socket = null;
    const subscriptions = [];

    const onConnect = () => setSocketStatus('connected');
    const onDisconnect = () => setSocketStatus('disconnected');
    const onError = () => setSocketStatus('error');

    // Subscribe to live location updates
    const subscribeAll = () => {
    const unsubscribe = onLocationUpdate((data) => {
      // data: { employeeId, employeeName, latitude, longitude, timestamp }
      // ── Feed into the location log overlay ──
      pingCounter.current += 1;
      data._pingId = pingCounter.current;
      setLivePings((prev) => {
        const next = [...prev, data];
        // Keep last 500 to bound memory while preserving IDs for dedup
        return next.length > 500 ? next.slice(-500) : next;
      });

      // Replace the employee's previous location with the new one. The active
      // count is derived from the resulting length rather than incremented from
      // inside the updater — reactStrictMode runs updaters twice in dev, which
      // double-counted every newly seen salesman.
      setLocations((prev) => {
        const withoutThisEmployee = prev.filter((loc) => loc.employee_id !== data.employeeId);
        const next = [
          ...withoutThisEmployee,
          {
            employee_id: data.employeeId,
            name: data.employeeName,
            latitude: String(data.latitude),
            longitude: String(data.longitude),
            last_location_time: data.timestamp,
          },
        ];
        return next;
      });
    });

    const unsubscribeStopped = onTrackingStopped((data) => {
      setLocations((prev) => prev.filter((loc) => loc.employee_id !== data.employeeId));
    });

    // ── Geofence ──
    // Duration rather than a dismissible banner: these arrive rarely (on the
    // crossing, then at most once per quiet period), so they should be hard to
    // miss without needing to be cleared.
    const unsubscribeBreach = onGeofenceBreach((data) => {
      const overshoot = data.overshootM >= 1000
        ? `${(data.overshootM / 1000).toFixed(1)} km`
        : `${data.overshootM} m`;
      toast.error(
        `${data.employeeName} has left their working area — ${overshoot} outside`,
        { duration: 8000, icon: '📍' }
      );
      setBreaches((prev) => ({
        ...prev,
        // Keep the original crossing time if this is a repeat alert for
        // someone already flagged, so 'out for 20 min' does not reset.
        [data.employeeId]: { ...data, since: prev[data.employeeId]?.since || data.timestamp },
      }));
    });

    const unsubscribeReturn = onGeofenceReturn((data) => {
      toast.success(`${data.employeeName} is back inside their working area`, { duration: 5000 });
      setBreaches((prev) => {
        const next = { ...prev };
        delete next[data.employeeId];
        return next;
      });
    });

      subscriptions.push(unsubscribe, unsubscribeStopped, unsubscribeBreach, unsubscribeReturn);
    };

    connectSocket(merchant.id).then((connected) => {
      if (!connected) {
        // No ticket, or the handshake was refused. The dashboard still polls,
        // so it stays usable — the pins just stop being live.
        setSocketStatus('error');
        return;
      }
      if (!live) {
        // Unmounted while the ticket was in flight.
        disconnectSocket();
        return;
      }

      socket = connected;
      socket.on('connect', onConnect);
      socket.on('disconnect', onDisconnect);
      socket.on('connect_error', onError);
      subscribeAll();
    });

    // Cleanup on unmount
    return () => {
      live = false;
      subscriptions.forEach((off) => off());
      if (socket) {
        socket.off('connect', onConnect);
        socket.off('disconnect', onDisconnect);
        socket.off('connect_error', onError);
      }
      disconnectSocket();
    };
  }, []);

  // Sorted longest-out first, so the most urgent case is read first.
  const outOfArea = Object.values(breaches).sort(
    (a, b) => new Date(a.since || 0) - new Date(b.since || 0)
  );

  // ─── Background polling for locations (fallback) + stats ─────────────
  useEffect(() => {
    // Poll stats every 60 seconds
    const statsInterval = setInterval(fetchStats, 60000);
    // Poll locations every 2 minutes as fallback (in case socket drops)
    const locInterval = setInterval(fetchLocations, 120000);
    // Reconcile the out-of-area list against the server. A missed 'returned'
    // event would otherwise leave someone flagged indefinitely.
    const breachInterval = setInterval(fetchBreaches, 60000);

    return () => {
      clearInterval(statsInterval);
      clearInterval(locInterval);
      clearInterval(breachInterval);
    };
  }, [fetchLocations, fetchStats, fetchBreaches]);

  if (loading) {
    return (
      <Layout>
        <div style={{ display: 'flex', justifyContent: 'center', padding: '4rem' }}>
          <p>Loading dashboard...</p>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <h1 style={{ fontSize: '1.5rem', fontWeight: 700, marginBottom: '0.5rem' }}>Dashboard</h1>
      <p className="text-gray-500" style={{ marginBottom: '1.5rem' }}>
        Real-time overview of your sales force and business
      </p>

      {/* Anyone currently outside their working area.
          Rendered from server state, so it survives a refresh and is a
          standing reminder rather than a toast that scrolls away. */}
      {outOfArea.length > 0 && (
        <div
          role="alert"
          aria-live="polite"
          style={{
            marginBottom: '1rem',
            border: '1px solid #fecaca',
            borderLeft: '4px solid #dc2626',
            borderRadius: 8,
            background: '#fef2f2',
            overflow: 'hidden',
          }}
        >
          <div style={{
            display: 'flex', alignItems: 'center', gap: '0.6rem',
            padding: '0.7rem 1rem 0.4rem',
          }}>
            {/* Pulses so it reads as live, not as a stale notice. */}
            <span style={{
              width: 10, height: 10, borderRadius: '50%', background: '#dc2626',
              flexShrink: 0, animation: 'breachPulse 1.6s ease-in-out infinite',
            }} />
            <strong style={{ color: '#b91c1c', fontSize: '0.9rem' }}>
              {/* The plural changes the stem — appending to "salesman" would
                  give "salesmanmen". */}
              {outOfArea.length} {outOfArea.length === 1 ? 'salesman' : 'salesmen'}
              {' '}outside their working area
            </strong>
          </div>

          <div style={{ padding: '0 1rem 0.75rem' }}>
            {outOfArea.map((b) => (
              <div
                key={b.employeeId}
                style={{
                  display: 'flex', alignItems: 'center', flexWrap: 'wrap',
                  gap: '0.5rem', padding: '0.35rem 0',
                  borderTop: '1px solid #fee2e2',
                }}
              >
                <span style={{ fontWeight: 600, color: '#7f1d1d', fontSize: '0.85rem' }}>
                  {b.employeeName}
                </span>
                <span style={{ fontSize: '0.8rem', color: '#b91c1c' }}>
                  {formatMetres(b.overshootM)} beyond a {formatMetres(b.radiusM)} area
                </span>
                {b.since && (
                  <span style={{ fontSize: '0.78rem', color: '#9f1239' }}>
                    · out for {formatSince(b.since)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setFlyToTarget({ lat: parseFloat(b.latitude), lng: parseFloat(b.longitude) })}
                  style={{
                    marginLeft: 'auto', background: '#dc2626', color: '#fff',
                    border: 'none', borderRadius: 6, padding: '0.25rem 0.7rem',
                    fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer',
                  }}
                >
                  Show on map
                </button>
              </div>
            ))}
          </div>

          <style jsx>{`
            @keyframes breachPulse {
              0%, 100% { opacity: 1; transform: scale(1); }
              50%      { opacity: 0.45; transform: scale(0.82); }
            }
          `}</style>
        </div>
      )}


      {/* Connection Status */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          marginBottom: '1rem',
          fontSize: '0.8rem',
          color: 'var(--gray-500)',
        }}
      >
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: '50%',
            backgroundColor:
              socketStatus === 'connected'
                ? 'var(--success)'
                : socketStatus === 'connecting'
                ? '#f59e0b'
                : '#ef4444',
            display: 'inline-block',
          }}
        />
        <span>
          {socketStatus === 'connected'
            ? 'Live — receiving real-time updates'
            : socketStatus === 'connecting'
            ? 'Connecting...'
            : 'Offline — locations update every 2 minutes'}
        </span>
      </div>

      {/* Stats Cards */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Active Salesmen</div>
          <div className="stat-value">{locations.length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Total Orders</div>
          <div className="stat-value">{stats.totalOrders}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Inventory Items</div>
          <div className="stat-value">{stats.inventoryCount}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">System Status</div>
          <div className="stat-value" style={{ color: 'var(--success)' }}>
            Online
          </div>
        </div>
      </div>

      {/* Live Map */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Live Salesman Tracking</h2>
          <button className="btn btn-secondary btn-sm" onClick={fetchLocations}>
            ↻ Refresh
          </button>
        </div>
        <MapView
          locations={locations}
          clients={clients}
          flyToLocation={flyToTarget}
          highlight={highlightPing}
        />

        {/* Legend — colour is identity, so it needs a key */}
        <div style={{
          display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.9rem',
          marginTop: '0.75rem', fontSize: '0.78rem', color: 'var(--gray-500)',
        }}>
          {locations.map((loc) => (
            <span key={loc.employee_id} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{
                width: 10, height: 10, borderRadius: '50%',
                background: colorForEmployee(loc.employee_id),
                border: '2px solid #fff', boxShadow: '0 0 0 1px var(--gray-300)',
              }} />
              {loc.name}
            </span>
          ))}
          {clients.length > 0 && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{
                width: 9, height: 9, borderRadius: '50% 50% 50% 0',
                transform: 'rotate(-45deg)', background: CLIENT_COLOR,
              }} />
              {clients.length} client{clients.length === 1 ? '' : 's'}
            </span>
          )}
        </div>
        {locations.length === 0 && (
          <p className="text-sm text-gray-500" style={{ marginTop: '0.75rem', textAlign: 'center' }}>
            No salesmen are tracking right now. Pins appear as soon as a salesman starts
            tracking in the app, and disappear when they stop or log out.
          </p>
        )}
      </div>

      {/* Location Ping Log Overlay */}
      <LocationLogOverlay
        livePings={livePings}
        onPingClick={(ping) => {
          const lat = parseFloat(ping.latitude);
          const lng = parseFloat(ping.longitude);
          if (isNaN(lat) || isNaN(lng)) return;

          setFlyToTarget({ lat, lng });
          // A new object every click, so clicking the same ping twice restarts
          // the five-second countdown instead of being skipped as unchanged.
          setHighlightPing({ ...ping, _shownAt: Date.now() });

          const mapCard = document.querySelector('.map-container');
          if (mapCard) {
            mapCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }}
      />
    </Layout>
  );
}
