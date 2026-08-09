import * as TaskManager from 'expo-task-manager';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { locationAPI, isNetworkError } from '../services/api';
import { handleGeofenceVerdict, ensureNotificationPermission, clearGeofenceState } from './geofenceAlerts';

export const LOCATION_TASK_NAME = 'BACKGROUND_LOCATION_TASK';

// Queue for offline locations — sent when connectivity resumes
const QUEUE_KEY = 'location_queue';
const MAX_QUEUE_SIZE = 500; // Drop oldest entries beyond this cap
const BATCH_SIZE = 200;     // Server caps a single batch at 200 entries

// How often a position is reported while tracking is on.
//
// The server's live-pin window is sized against this (Employee.js,
// LIVE_PING_WINDOW) — roughly four missed reports. Changing one without the
// other either drops pins off the map early or leaves stopped salesmen on it.
export const REPORT_INTERVAL_MS = 30000; // 30 seconds

// Android's fused provider serves every location request in the process at the
// FASTEST rate any of them asks for. The map screen's foreground watch runs at
// a few seconds, so the background task was being handed those same updates and
// reporting ~40x more often than intended — but only while that screen was
// open, which is why two devices logged wildly different cadences.
//
// timeInterval is a hint, not a guarantee, so the cadence is enforced here
// instead: a delivery is ignored unless a full interval has elapsed since the
// last one we acted on.
const LAST_REPORT_KEY = 'location_last_report_at';
// Accept a delivery that lands fractionally early rather than waiting a whole
// extra interval for the next one.
const INTERVAL_TOLERANCE_MS = 5000;

/**
 * Whether enough time has passed to report again. Records the attempt when it
 * returns true, so bursts of deliveries collapse to one report per interval.
 */
async function shouldReportNow() {
  try {
    const last = parseInt(await AsyncStorage.getItem(LAST_REPORT_KEY), 10) || 0;
    if (Date.now() - last < REPORT_INTERVAL_MS - INTERVAL_TOLERANCE_MS) return false;
    await AsyncStorage.setItem(LAST_REPORT_KEY, String(Date.now()));
    return true;
  } catch {
    // Storage unavailable — better to report than to go silent.
    return true;
  }
}

/**
 * Start background location tracking.
 * Reports every REPORT_INTERVAL_MS; see the note on that constant.
 */
export async function startBackgroundTracking() {
  const hasStarted = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  if (hasStarted) {
    console.log('Background tracking already running');
    return;
  }

  // Clear the throttle so switching tracking on reports straight away.
  await AsyncStorage.removeItem(LAST_REPORT_KEY).catch(() => {});

  // Asked at the start of a session rather than at app launch: the permission
  // prompt then arrives with context, and only for salesmen who actually track.
  await ensureNotificationPermission();

  // Announce the session before the first ping, so the pin appears promptly.
  await reportTrackingState(true);

  await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
    accuracy: Location.Accuracy.Balanced,
    timeInterval: REPORT_INTERVAL_MS,
    // MUST stay 0. A positive distanceInterval withholds updates until the
    // device has moved that far, so a stationary or slow-moving salesman
    // reported at wildly irregular intervals — or not at all — and the
    // merchant dashboard could not tell "parked" from "app is dead".
    // The cadence is driven by timeInterval alone; a stationary device is
    // meant to keep sending a heartbeat.
    distanceInterval: 0,
    // Don't let Android batch updates and deliver them in a burst later.
    deferredUpdatesInterval: 0,
    deferredUpdatesDistance: 0,
    foregroundService: {
      notificationTitle: '📍 Salesman Tracker',
      notificationBody: 'Tracking your location in the background',
      notificationColor: '#6366f1',
    },
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
  });
}

/**
 * Stop background location tracking.
 */
export async function stopBackgroundTracking() {
  // Every step is guarded. This runs inside the logout path, and an
  // exception here used to abort logout before the token was cleared —
  // leaving the app signed in against a dead session, retrying forever.
  try {
    const hasStarted = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
    if (hasStarted) {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
    }
  } catch (err) {
    // TaskNotFoundException: the task was never registered — Expo Go on
    // Android has no background location at all. Either way it is not
    // running, which is what was being asked for.
    console.warn('Could not stop the location task (already stopped?):', err.message);
  }

  // Always tell the server, even if the task had already stopped — the flag may
  // still be set from a previous session that ended without reporting.
  await reportTrackingState(false);
}

/**
 * Report whether this salesman is out tracking.
 *
 * Never throws: failing to tell the server must not block starting or stopping
 * tracking locally. If a "start" is lost the server self-heals on the next
 * ping; if a "stop" is lost the dashboard drops the pin once pings go stale.
 */
export async function reportTrackingState(isTracking) {
  try {
    await locationAPI.setTracking(isTracking);
  } catch (err) {
    console.warn(`Failed to report tracking=${isTracking}:`, err.message);
  }
}

/**
 * Note on the `skipAuthLogout` flag inside locationAPI.setTracking:
 *
 * logout calls stopBackgroundTracking, which reports tracking=false. If that
 * report 401s and the interceptor treats it as "log the user out", it calls
 * logout again — which reports tracking=false again. That recursion fires a
 * request per turn and is what exhausted the rate limiter and produced a wall
 * of 429s followed by 401s.
 */

/**
 * Check if background tracking is active.
 */
export async function isTrackingActive() {
  return Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
}

/**
 * Clear all tracking session data from AsyncStorage.
 * Called on logout/force-logout so one employee's tracking time
 * doesn't leak to another employee logging in on the same device.
 */
export async function clearTrackingData() {
  try {
    await AsyncStorage.multiRemove([
      'tracking_session_start',
      'tracking_cumulative_seconds',
      'tracking_date',
      'tracking_weekly_log',
      'tracking_weekly_log_date',
    ]);
    // The working area belongs to the salesman who was signed in, not to the
    // device — leaving it behind would greet the next one with a stale banner.
    await clearGeofenceState();
  } catch {}
}

/**
 * Flush queued locations stored offline.
 *
 * Drains the ENTIRE queue in successive batches — sending only the first 200
 * meant a salesman offline for a day needed several app restarts to catch up.
 * Each batch leaves storage only once the server has accepted it, so a mid-drain
 * failure keeps the remainder queued.
 *
 * @returns {Promise<number>} how many pings were successfully sent
 */
export async function flushLocationQueue() {
  let sent = 0;

  try {
    for (;;) {
      const queueStr = await AsyncStorage.getItem(QUEUE_KEY);
      if (!queueStr) break;

      const queue = JSON.parse(queueStr);
      if (queue.length === 0) {
        await AsyncStorage.removeItem(QUEUE_KEY);
        break;
      }

      const batch = queue.slice(0, BATCH_SIZE);
      await locationAPI.batchReport(batch);

      const remaining = queue.slice(batch.length);
      if (remaining.length > 0) {
        await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));
      } else {
        await AsyncStorage.removeItem(QUEUE_KEY);
      }

      sent += batch.length;
      if (remaining.length === 0) break;
    }

    if (sent > 0) console.log(`Flushed ${sent} queued locations`);
  } catch (err) {
    console.warn('Failed to flush location queue:', err.message);
  }

  return sent;
}

/**
 * Append a ping to the offline queue, dropping the oldest entries past the cap.
 */
async function enqueueLocation(entry) {
  try {
    const queueStr = (await AsyncStorage.getItem(QUEUE_KEY)) || '[]';
    const queue = JSON.parse(queueStr);
    queue.push(entry);

    if (queue.length > MAX_QUEUE_SIZE) {
      queue.splice(0, queue.length - MAX_QUEUE_SIZE);
    }

    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch (storageErr) {
    console.error('Failed to queue location:', storageErr.message);
  }
}

// ─── Task Definition ───────────────────────────────────────────────────
// This runs in the background when a new location is available.

TaskManager.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
  if (error) {
    console.error('Background location task error:', error);
    return;
  }

  if (!data?.locations?.length) return;

  // Enforce the reporting cadence here — see shouldReportNow.
  if (!(await shouldReportNow())) return;

  const { latitude, longitude } = data.locations[data.locations.length - 1].coords;
  const recordedAt = new Date().toISOString();

  try {
    // Try to send immediately
    const res = await locationAPI.report(latitude, longitude);
    console.log('📍 Location reported:', latitude, longitude);

    // The server attaches its geofence verdict to the response, so leaving the
    // working area is noticed on the same round-trip that reported it.
    await handleGeofenceVerdict(res?.data?.geofence);

    // Connectivity is clearly back — drain anything queued while it was down.
    // This is what makes the queue self-healing without an app restart.
    await flushLocationQueue();
  } catch (err) {
    if (isNetworkError(err)) {
      // Genuinely offline: queue and retry later.
      console.warn('Offline — queuing location');
      await enqueueLocation({ latitude, longitude, timestamp: recordedAt });
      return;
    }

    const status = err.response?.status;
    if (status === 401 || status === 403) {
      // Expired token or a suspended account. Queueing would retry forever, so
      // stop tracking; the next foreground launch sends the user to Login.
      console.warn(`Auth rejected (${status}) — stopping background tracking`);
      await stopBackgroundTracking().catch(() => {});
      return;
    }

    // Anything else (400 validation, 5xx) won't be fixed by resending this ping.
    console.warn(`Location report failed (${status}) — dropping ping`);
  }
});
