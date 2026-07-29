import { useEffect, useState, useRef, useCallback } from 'react';
import { useRouter } from 'next/router';
import Cookies from 'js-cookie';
import toast from 'react-hot-toast';
import Layout from '../components/Layout';
import MapView from '../components/MapView';
import LocationLogOverlay from '../components/LocationLogOverlay';
import { employeeAPI, orderAPI, inventoryAPI, clientAPI } from '../services/api';
import { connectSocket, disconnectSocket, onLocationUpdate, onTrackingStopped } from '../services/socket';
import { colorForEmployee, CLIENT_COLOR } from '../lib/markerColors';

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
    const token = Cookies.get('merchant_token');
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
  }, [router, fetchLocations, fetchStats, fetchClients]);

  // ─── Socket.io: real-time location updates ───────────────────────────
  useEffect(() => {
    const merchant = merchantData.current;
    if (!merchant?.id) {
      setSocketStatus('no-merchant');
      return;
    }

    // Connect to Socket.io
    const socket = connectSocket(merchant.id);

    // Update connection status
    const onConnect = () => setSocketStatus('connected');
    const onDisconnect = () => setSocketStatus('disconnected');
    const onError = () => setSocketStatus('error');

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onError);

    // Subscribe to live location updates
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

    // Cleanup on unmount
    return () => {
      unsubscribe();
      unsubscribeStopped();
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onError);
      disconnectSocket();
    };
  }, []);

  // ─── Background polling for locations (fallback) + stats ─────────────
  useEffect(() => {
    // Poll stats every 60 seconds
    const statsInterval = setInterval(fetchStats, 60000);
    // Poll locations every 2 minutes as fallback (in case socket drops)
    const locInterval = setInterval(fetchLocations, 120000);

    return () => {
      clearInterval(statsInterval);
      clearInterval(locInterval);
    };
  }, [fetchLocations, fetchStats]);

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
