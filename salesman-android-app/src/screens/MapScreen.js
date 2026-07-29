import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  ScrollView,
  Dimensions,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import MapView, { Marker } from 'react-native-maps';
import * as Location from 'expo-location';
import { useTheme } from '../context/ThemeContext';
import {
  startBackgroundTracking,
  stopBackgroundTracking,
  isTrackingActive,
  flushLocationQueue,
} from '../location/backgroundLocationTracker';
import { useFocusEffect } from '@react-navigation/native';
import { getCurrentPosition, watchPosition } from '../services/locationService';
import { orderAPI, clientAPI } from '../services/api';

const SESSION_START_KEY = 'tracking_session_start';
const CUMULATIVE_KEY = 'tracking_cumulative_seconds';
const TRACKING_DATE_KEY = 'tracking_date';

// Past week tracking keys
const WEEKLY_TRACKING_KEY = 'tracking_weekly_log';
const WEEKLY_LOG_DATE_KEY = 'tracking_weekly_log_date';

const SCREEN_HEIGHT = Dimensions.get('window').height;
const MAP_HEIGHT = SCREEN_HEIGHT * 0.42;

// Zoom span used when centring on the salesman — roughly a few streets across.
const CENTER_DELTA = 0.01;
const CENTER_ANIMATION_MS = 500;

function formatHHMMSS(seconds) {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const MONTHLY_GOAL = 50000;

function formatCurrency(amount) {
  return `₹${Number(amount).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

function getTodayDateStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function MapScreen() {
  const { colors, isDark } = useTheme();
  const mapRef = useRef(null);
  const timerRef = useRef(null);
  const [region, setRegion] = useState({
    latitude: 20.5937,
    longitude: 78.9629,
    latitudeDelta: 0.05,
    longitudeDelta: 0.05,
  });
  const [currentLocation, setCurrentLocation] = useState(null);
  const [hasLocationPermission, setHasLocationPermission] = useState(false);
  const [centering, setCentering] = useState(false);
  const [tracking, setTracking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [trackingDuration, setTrackingDuration] = useState(0);
  const [pastWeekDuration, setPastWeekDuration] = useState(0);

  // The merchant's client shops, pinned on the map so the salesman can see
  // who is nearby. Read-only — the client book is managed on the website.
  const [clients, setClients] = useState([]);
  const [employeeName, setEmployeeName] = useState('');
  const [orderStats, setOrderStats] = useState({ today: 0, week: 0, month: 0, todayValue: 0, weekValue: 0, monthValue: 0 });
  const [statsLoading, setStatsLoading] = useState(true);

  // Change-password and logout live on the Profile tab, not here.

  const computeDuration = useCallback(async () => {
    try {
      const today = getTodayDateStr();
      const storedDate = await AsyncStorage.getItem(TRACKING_DATE_KEY);

      // Reset if it's a new day
      if (storedDate !== today) {
        await AsyncStorage.setItem(CUMULATIVE_KEY, '0');
        await AsyncStorage.setItem(TRACKING_DATE_KEY, today);
      }

      const cumulativeStr = await AsyncStorage.getItem(CUMULATIVE_KEY);
      const cumulative = parseInt(cumulativeStr, 10) || 0;

      const sessionStartStr = await AsyncStorage.getItem(SESSION_START_KEY);
      if (sessionStartStr) {
        const sessionStart = parseInt(sessionStartStr, 10);
        const now = Date.now();
        const sessionElapsed = Math.floor((now - sessionStart) / 1000);
        const total = cumulative + sessionElapsed;
        // Cap at 24 hours (86400 seconds)
        setTrackingDuration(Math.min(total, 86400));
      } else {
        setTrackingDuration(Math.min(cumulative, 86400));
      }
    } catch {
      // ignore
    }
  }, []);

  // Compute past week tracking time (excluding today)
  const computePastWeek = useCallback(async () => {
    try {
      const logStr = await AsyncStorage.getItem(WEEKLY_TRACKING_KEY);
      if (!logStr) {
        setPastWeekDuration(0);
        return;
      }
      const log = JSON.parse(logStr);
      const today = getTodayDateStr();
      let total = 0;
      for (const [date, seconds] of Object.entries(log)) {
        if (date !== today) {
          total += parseInt(seconds, 10) || 0;
        }
      }
      setPastWeekDuration(total);
    } catch {
      setPastWeekDuration(0);
    }
  }, []);

  // Merge start-of-session duration into today's log for weekly tracking
  const logTodayDuration = useCallback(async () => {
    try {
      const cumulativeStr = await AsyncStorage.getItem(CUMULATIVE_KEY);
      const cumulative = parseInt(cumulativeStr, 10) || 0;
      const today = getTodayDateStr();

      const logStr = await AsyncStorage.getItem(WEEKLY_TRACKING_KEY);
      const log = logStr ? JSON.parse(logStr) : {};

      // Keep only last 7 days
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      const cutoff = `${sevenDaysAgo.getFullYear()}-${String(sevenDaysAgo.getMonth() + 1).padStart(2, '0')}-${String(sevenDaysAgo.getDate()).padStart(2, '0')}`;

      const cleaned = {};
      for (const [date, secs] of Object.entries(log)) {
        if (date >= cutoff) {
          cleaned[date] = secs;
        }
      }

      cleaned[today] = cumulative;
      await AsyncStorage.setItem(WEEKLY_TRACKING_KEY, JSON.stringify(cleaned));
      await AsyncStorage.setItem(WEEKLY_LOG_DATE_KEY, today);
    } catch {}
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadEmployeeData();
      fetchOrderStats();
      fetchClients();
      computePastWeek();
    }, [])
  );

  useEffect(() => {
    initMap();
    logTodayDuration();
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  // Debounced weekly log — persists to AsyncStorage every 30s instead of every second
  const debouncedLogRef = useRef(null);
  const scheduleLog = useCallback(() => {
    if (debouncedLogRef.current) clearTimeout(debouncedLogRef.current);
    debouncedLogRef.current = setTimeout(() => {
      logTodayDuration();
      computePastWeek();
    }, 30000);
  }, [logTodayDuration, computePastWeek]);

  useEffect(() => {
    computeDuration();
    // Log immediately when tracking starts
    logTodayDuration();
    timerRef.current = setInterval(() => {
      computeDuration();
      // Debounced persist (writes at most once per 30s)
      scheduleLog();
    }, 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (debouncedLogRef.current) clearTimeout(debouncedLogRef.current);
    };
  }, [tracking, computeDuration, logTodayDuration, scheduleLog, computePastWeek]);

  const loadEmployeeData = async () => {
    try {
      const employeeStr = await AsyncStorage.getItem('employee_data');
      if (employeeStr) {
        const emp = JSON.parse(employeeStr);
        setEmployeeName(emp.name || emp.phone_number || 'Salesman');
      }
    } catch {}
  };

  const fetchClients = async () => {
    try {
      const res = await clientAPI.list();
      setClients(res.data.clients || []);
    } catch (err) {
      // Non-fatal: the map still shows the salesman's own position.
      console.warn('Failed to load clients:', err.message);
    }
  };

  const fetchOrderStats = async () => {
    try {
      const res = await orderAPI.myStats();
      setOrderStats(res.data);
    } catch (err) {
      console.warn('Failed to load order stats:', err.message);
    } finally {
      setStatsLoading(false);
    }
  };

  const initMap = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      setHasLocationPermission(status === 'granted');

      if (status !== 'granted') {
        Alert.alert('Permission Denied', 'Location permission is needed for tracking.');
        return;
      }

      // Seed the map immediately; the watch below then keeps it current.
      try {
        const coords = await getCurrentPosition();
        applyLocation(coords, { recenter: true });
      } catch (err) {
        // No fix yet (common on a cold emulator). Not fatal — the watch will
        // deliver one shortly, and the centre button can force a retry.
        console.warn('Initial fix unavailable:', err.message);
      }

      const active = await isTrackingActive();
      setTracking(active);
      await flushLocationQueue();
      await computeDuration();
    } catch (err) {
      console.warn('Map init error:', err.message);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Record a new position, optionally moving the camera to it.
   *
   * The camera is only moved on an explicit recenter — otherwise panning the
   * map would be undone by the next position update a second later.
   */
  const applyLocation = useCallback((coords, { recenter = false } = {}) => {
    setCurrentLocation(coords);
    setRegion((prev) => ({
      ...prev,
      latitude: coords.latitude,
      longitude: coords.longitude,
    }));

    if (recenter && mapRef.current) {
      mapRef.current.animateToRegion(
        {
          latitude: coords.latitude,
          longitude: coords.longitude,
          latitudeDelta: CENTER_DELTA,
          longitudeDelta: CENTER_DELTA,
        },
        CENTER_ANIMATION_MS
      );
    }
  }, []);

  // ─── Live position ────────────────────────────────────────────────────
  // The marker used to be pinned to whatever fix existed when the screen first
  // mounted, so moving the device (or replaying a route on an emulator) left it
  // sitting at a stale point. Subscribe while the tab is focused and release on
  // blur so we aren't burning GPS on a background tab.
  useFocusEffect(
    useCallback(() => {
      let subscription = null;
      let cancelled = false;

      (async () => {
        try {
          const { status } = await Location.getForegroundPermissionsAsync();
          if (status !== 'granted' || cancelled) return;

          subscription = await watchPosition((coords) => {
            if (!cancelled) applyLocation(coords);
          });
        } catch (err) {
          console.warn('Location watch failed:', err.message);
        }
      })();

      return () => {
        cancelled = true;
        subscription?.remove();
      };
    }, [applyLocation])
  );

  /**
   * Centre the map on the salesman.
   *
   * Always does something: with no fix yet it goes and fetches one rather than
   * returning silently, which is what made the button look dead.
   */
  const centerOnSalesman = useCallback(async () => {
    if (centering) return;
    setCentering(true);

    try {
      if (!hasLocationPermission) {
        const { status } = await Location.requestForegroundPermissionsAsync();
        setHasLocationPermission(status === 'granted');
        if (status !== 'granted') {
          Alert.alert(
            'Location Permission Needed',
            'Allow location access to centre the map on your position.'
          );
          return;
        }
      }

      const coords = currentLocation || (await getCurrentPosition());
      applyLocation(coords, { recenter: true });
    } catch (err) {
      Alert.alert(
        'Location Unavailable',
        `Could not get your current location.\n\n${err.message}`
      );
    } finally {
      setCentering(false);
    }
  }, [centering, hasLocationPermission, currentLocation, applyLocation]);

  const toggleTracking = async () => {
    try {
      if (tracking) {
        const sessionStartStr = await AsyncStorage.getItem(SESSION_START_KEY);
        if (sessionStartStr) {
          const sessionStart = parseInt(sessionStartStr, 10);
          const elapsed = Math.floor((Date.now() - sessionStart) / 1000);
          const cumulativeStr = await AsyncStorage.getItem(CUMULATIVE_KEY);
          const cumulative = parseInt(cumulativeStr, 10) || 0;
          const newTotal = Math.min(cumulative + elapsed, 86400);
          await AsyncStorage.setItem(CUMULATIVE_KEY, String(newTotal));
        }
        await stopBackgroundTracking();
        await AsyncStorage.removeItem(SESSION_START_KEY);
        setTracking(false);
        await computeDuration();
        await logTodayDuration();
        await computePastWeek();
      } else {
        const today = getTodayDateStr();
        const storedDate = await AsyncStorage.getItem(TRACKING_DATE_KEY);
        if (storedDate !== today) {
          await AsyncStorage.setItem(CUMULATIVE_KEY, '0');
          await AsyncStorage.setItem(TRACKING_DATE_KEY, today);
        }

        // Flush any queued locations from offline periods before starting fresh tracking
        await flushLocationQueue();

        const now = Date.now();
        await AsyncStorage.setItem(SESSION_START_KEY, String(now));
        await startBackgroundTracking();
        setTracking(true);
        await computeDuration();
      }
    } catch (err) {
      Alert.alert('Error', `Failed to ${tracking ? 'stop' : 'start'} tracking: ${err.message}`);
    }
  };

  if (loading) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: colors.bg }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={[styles.loadingText, { color: colors.textMuted }]}>Getting your location...</Text>
      </View>
    );
  }

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.bg }]} bounces={false}>
      {/* Greeting */}
      <View style={[styles.greetingBar, { backgroundColor: colors.bgCard }]}>
        <View>
          <Text style={[styles.greetingName, { color: colors.text }]}>Hi, {employeeName}!</Text>
          <Text style={[styles.greetingSub, { color: colors.textMuted }]}>{tracking ? '📍 Currently on duty' : '📍 Off duty'}</Text>
        </View>
      </View>

      {/* MAP */}
      <View style={styles.mapContainer}>
        <MapView
          ref={mapRef}
          style={styles.map}
          initialRegion={region}
          // The OS blue dot renders straight from the location provider, so it
          // stays correct even if our own state is momentarily behind.
          showsUserLocation
          showsMyLocationButton={false}
          scrollEnabled={true}
          zoomEnabled={true}
          customMapStyle={isDark ? colors.mapStyle : []}
        >
          {/* Clients in red, matching the merchant dashboard. The salesman's
              own position is drawn by showsUserLocation — the OS blue dot and
              accuracy ring — so no marker of our own goes here. */}
          {clients.map((client) => (
            <Marker
              key={client.client_id}
              coordinate={{ latitude: client.latitude, longitude: client.longitude }}
              title={client.business_name}
              description={client.address || client.phone_number}
              pinColor="red"
            />
          ))}
        </MapView>

        <View style={styles.mapOverlay}>
          <TouchableOpacity
            style={[styles.startStopBtn, tracking ? styles.stopBtn : styles.startBtn]}
            onPress={toggleTracking}
          >
            <Text style={styles.startStopBtnText}>{tracking ? '⏹ Stop' : '▶ Start'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.centerBtn}
            onPress={centerOnSalesman}
            disabled={centering}
            accessibilityLabel="Centre map on my location"
          >
            {centering ? (
              <ActivityIndicator size="small" color="#6366f1" />
            ) : (
              <Text style={styles.centerBtnText}>📍</Text>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {clients.length > 0 && (
        <View style={[styles.legend, { backgroundColor: colors.bgCard }]}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#4285F4' }]} />
            <Text style={[styles.legendText, { color: colors.textMuted }]}>You</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#ef4444' }]} />
            <Text style={[styles.legendText, { color: colors.textMuted }]}>
              {clients.length} client{clients.length === 1 ? '' : 's'}
            </Text>
          </View>
        </View>
      )}

      {/* Active Today Timer */}
      <View style={[styles.timerCard, { backgroundColor: colors.bgCard }]}>
        <View style={[styles.timerDot, { backgroundColor: tracking ? colors.success : colors.textLight }]} />
        <Text style={[styles.timerLabel, { color: colors.textSecondary }]}>Active Today:</Text>
        <Text style={[styles.timerValue, { color: colors.primary }]}>{formatHHMMSS(trackingDuration)}</Text>
      </View>

      {/* Past Week Summary (excludes today) */}
      <View style={[styles.weekCard, { backgroundColor: colors.bgPrimaryLight }]}>
        <Text style={styles.weekIcon}>📊</Text>
        <Text style={[styles.weekLabel, { color: colors.primary }]}>Total Past Week:</Text>
        <Text style={[styles.weekValue, { color: colors.primary }]}>{formatHHMMSS(pastWeekDuration)}</Text>
      </View>

      {/* Order Stats */}
      <View style={styles.statsSection}>
        <Text style={[styles.statsHeading, { color: colors.text }]}>📋 My Orders</Text>
        {statsLoading ? (
          <ActivityIndicator size="small" color="#6366f1" style={{ marginTop: 12 }} />
        ) : (
          <View style={styles.statsRow}>
            <StatCard label="This Month" count={orderStats.month} icon="📅" color={colors.primary} colors={colors} />
            <StatCard label="This Week" count={orderStats.week} icon="📊" color={colors.info} colors={colors} />
            <StatCard label="Today" count={orderStats.today} icon="📌" color={colors.success} colors={colors} />
          </View>
        )}
      </View>

      {/* My Performance */}
      <View style={styles.performanceSection}>
        <Text style={[styles.statsHeading, { color: colors.text }]}>💰 My Performance</Text>
        {statsLoading ? (
          <ActivityIndicator size="small" color="#f59e0b" style={{ marginTop: 12 }} />
        ) : (
          <>
            <View style={styles.statsRow}>
              <ValueCard label="This Month" value={orderStats.monthValue} icon="📅" color={colors.primary} colors={colors} />
              <ValueCard label="This Week" value={orderStats.weekValue} icon="📊" color={colors.info} colors={colors} />
              <ValueCard label="Today" value={orderStats.todayValue} icon="📌" color={colors.success} colors={colors} />
            </View>
            {orderStats.monthValue > 0 && (
              <View style={[styles.progressContainer, { backgroundColor: colors.bgCard }]}>
                <View style={[styles.progressBar, { backgroundColor: colors.bgMuted }]}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.min((orderStats.monthValue / MONTHLY_GOAL) * 100, 100)}%`,
                        backgroundColor: orderStats.monthValue >= MONTHLY_GOAL ? colors.success : colors.warning,
                      },
                    ]}
                  />
                </View>
                <Text style={[styles.progressText, { color: colors.textMuted }]}>
                  {formatCurrency(orderStats.monthValue)} of {formatCurrency(MONTHLY_GOAL)} goal
                </Text>
              </View>
            )}
          </>
        )}
      </View>

      <View style={{ height: 32 }} />
    </ScrollView>
  );
}

function StatCard({ label, count, icon, color, colors: themeColors }) {
  return (
    <View style={[styles.statCard, { backgroundColor: themeColors.bgCard }]}>
      <Text style={styles.statIcon}>{icon}</Text>
      <Text style={[styles.statCount, { color }]}>{count}</Text>
      <Text style={[styles.statLabel, { color: themeColors.textLight }]}>{label}</Text>
    </View>
  );
}

function ValueCard({ label, value, icon, color, colors: themeColors }) {
  return (
    <View style={[styles.valueCard, { backgroundColor: themeColors.bgCard }]}>
      <Text style={styles.valueIcon}>{icon}</Text>
      <Text style={[styles.valueAmount, { color }]}>{formatCurrency(value)}</Text>
      <Text style={[styles.valueLabel, { color: themeColors.textLight }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f8fafc' },
  loadingText: { marginTop: 12, color: '#64748b', fontSize: 15 },

  greetingBar: {
    backgroundColor: '#fff', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 20, paddingTop: 56, paddingBottom: 16, borderBottomLeftRadius: 20, borderBottomRightRadius: 20,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 3,
  },
  greetingName: { fontSize: 22, fontWeight: '700', color: '#0f172a' },
  greetingSub: { fontSize: 13, color: '#64748b', marginTop: 2 },
  mapContainer: {
    height: MAP_HEIGHT, marginHorizontal: 16, marginTop: 16, borderRadius: 16, overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 8, elevation: 4,
  },
  map: { flex: 1 },
  mapOverlay: { position: 'absolute', bottom: 12, left: 12, right: 12, flexDirection: 'row', justifyContent: 'space-between' },
  startStopBtn: {
    paddingHorizontal: 28, paddingVertical: 12, borderRadius: 24,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.2, shadowRadius: 6, elevation: 5,
  },
  startBtn: { backgroundColor: '#6366f1' },
  stopBtn: { backgroundColor: '#ef4444' },
  startStopBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  centerBtn: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: '#fff',
    justifyContent: 'center', alignItems: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.15, shadowRadius: 4, elevation: 4,
  },
  centerBtnText: { fontSize: 20 },

  legend: {
    flexDirection: 'row', alignItems: 'center', gap: 16,
    marginHorizontal: 16, marginTop: 10, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 10,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 9, height: 9, borderRadius: 5 },
  legendText: { fontSize: 12, fontWeight: '500' },

  timerCard: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff',
    marginHorizontal: 16, marginTop: 14, paddingVertical: 14, paddingHorizontal: 18, borderRadius: 14,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 2,
  },
  timerDot: { width: 10, height: 10, borderRadius: 5, marginRight: 10 },
  timerLabel: { fontSize: 16, fontWeight: '600', color: '#475569', marginRight: 8 },
  timerValue: { fontSize: 22, fontWeight: '800', color: '#6366f1', fontVariant: ['tabular-nums'] },

  weekCard: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#eef2ff',
    marginHorizontal: 16, marginTop: 8, paddingVertical: 12, paddingHorizontal: 18, borderRadius: 14,
  },
  weekIcon: { fontSize: 16, marginRight: 10 },
  weekLabel: { fontSize: 14, fontWeight: '600', color: '#4338ca', marginRight: 8 },
  weekValue: { fontSize: 18, fontWeight: '800', color: '#4338ca', fontVariant: ['tabular-nums'] },

  statsSection: { marginHorizontal: 16, marginTop: 16 },
  statsHeading: { fontSize: 17, fontWeight: '700', color: '#0f172a', marginBottom: 12 },
  statsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  statCard: {
    flex: 1, backgroundColor: '#fff', borderRadius: 14, paddingVertical: 16, paddingHorizontal: 8, alignItems: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 2,
  },
  statIcon: { fontSize: 22, marginBottom: 6 },
  statCount: { fontSize: 26, fontWeight: '800' },
  statLabel: { fontSize: 11, fontWeight: '500', color: '#94a3b8', marginTop: 4, textTransform: 'uppercase', letterSpacing: 0.5 },

  performanceSection: { marginHorizontal: 16, marginTop: 16 },
  valueCard: {
    flex: 1, backgroundColor: '#fff', borderRadius: 14, paddingVertical: 14, paddingHorizontal: 6, alignItems: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 2,
  },
  valueIcon: { fontSize: 18, marginBottom: 4 },
  valueAmount: { fontSize: 18, fontWeight: '800' },
  valueLabel: { fontSize: 10, fontWeight: '500', color: '#94a3b8', marginTop: 3, textTransform: 'uppercase', letterSpacing: 0.5 },

  progressContainer: {
    marginTop: 12, backgroundColor: '#fff', borderRadius: 12, padding: 14,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 4, elevation: 2,
  },
  progressBar: { height: 8, backgroundColor: '#f1f5f9', borderRadius: 4, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 4 },
  progressText: { fontSize: 12, color: '#64748b', marginTop: 8, textAlign: 'center', fontWeight: '500' },
});
