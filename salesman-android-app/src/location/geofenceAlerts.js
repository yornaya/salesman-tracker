import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants, { ExecutionEnvironment } from 'expo-constants';

/**
 * Telling the salesman they have left their working area.
 *
 * The verdict rides back on the ping response, so no extra request is needed —
 * the server has already decided whether this crossing is worth mentioning
 * (it alerts on the transition, then at most once per quiet period), and this
 * only has to present it.
 *
 * Two routes out, because the background task and the UI live in different
 * places: an OS notification fires from wherever the ping happened, and the
 * verdict is written to AsyncStorage for the in-app banner to pick up. A
 * module-level emitter would not do — the location task can run in its own JS
 * context, and anything held only in memory there never reaches the UI.
 *
 * The AsyncStorage half always works. The notification half needs a
 * development build; see NOTIFICATIONS_AVAILABLE.
 */

export const GEOFENCE_STATE_KEY = 'geofence_state';

const CHANNEL_ID = 'geofence';

/**
 * Expo Go dropped expo-notifications' Android support in SDK 53, and merely
 * importing the module there logs a red error at startup. Detecting the
 * sandbox and never touching the module keeps that noise out of a developer's
 * console, and keeps a missing capability from looking like a crash.
 *
 * In a development or production build this is true and notifications work
 * normally. The in-app banner is unaffected either way.
 */
export const NOTIFICATIONS_AVAILABLE =
  Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;

let notifications = null;
let handlerConfigured = false;

/**
 * Load expo-notifications on first use rather than at import.
 *
 * A top-level import runs the native module's setup as the app boots — which
 * is exactly what produced the startup error in Expo Go, before any of this
 * code had been called.
 */
function getNotifications() {
  if (!NOTIFICATIONS_AVAILABLE) return null;
  if (notifications) return notifications;
  try {
    // eslint-disable-next-line global-require
    notifications = require('expo-notifications');
    return notifications;
  } catch (err) {
    console.warn('expo-notifications unavailable:', err.message);
    return null;
  }
}

/**
 * Ask for permission and set up the Android channels.
 * Safe to call repeatedly; returns whether notifications can be shown.
 */
export async function ensureNotificationPermission() {
  const Notifications = getNotifications();
  if (!Notifications) return false;

  try {
    if (!handlerConfigured) {
      Notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowAlert: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
        }),
      });
      handlerConfigured = true;
    }

    // Android 8+ takes importance from the channel, not from the notification,
    // so a default-importance channel would never make a sound or show as a
    // heads-up alert. An immediate notification (trigger: null) posts to the
    // channel literally named "default", which is why that one is raised too —
    // configuring only a custom channel here would be silently ineffective.
    const channel = {
      name: 'Working area alerts',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#ef4444',
    };
    await Notifications.setNotificationChannelAsync('default', channel);
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, channel);

    const { status } = await Notifications.getPermissionsAsync();
    if (status === 'granted') return true;

    const asked = await Notifications.requestPermissionsAsync();
    return asked.status === 'granted';
  } catch (err) {
    console.warn('Notification setup failed:', err.message);
    return false;
  }
}

const formatDistance = (m) =>
  m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;

/**
 * Act on the geofence verdict attached to a ping response.
 *
 * Never throws: an alert failing must not cost the salesman their location
 * report, which has already been recorded by the time this runs.
 *
 * @param {{fenced, outside, distanceM, radiusM, transition, alert}} geofence
 */
export async function handleGeofenceVerdict(geofence) {
  try {
    if (!geofence || !geofence.fenced) {
      // Unfenced salesmen must not keep a stale banner from a previous account
      // signed in on this device.
      await AsyncStorage.removeItem(GEOFENCE_STATE_KEY);
      return;
    }

    const state = {
      outside: Boolean(geofence.outside),
      distanceM: geofence.distanceM,
      radiusM: geofence.radiusM,
      // How far past the boundary — the number the salesman can act on.
      overshootM: Math.max(0, (geofence.distanceM || 0) - (geofence.radiusM || 0)),
      at: Date.now(),
    };
    // Written first and unconditionally: the in-app banner is the one channel
    // that works everywhere, so it must not depend on notifications.
    await AsyncStorage.setItem(GEOFENCE_STATE_KEY, JSON.stringify(state));

    // The server decides when to speak; this just obeys.
    if (!geofence.alert) return;

    const Notifications = getNotifications();
    if (!Notifications) return;

    const outside = geofence.transition !== 'returned' && geofence.outside;

    await Notifications.scheduleNotificationAsync({
      content: {
        title: outside ? '📍 Outside your working area' : '✅ Back in your working area',
        body: outside
          ? `You are ${formatDistance(state.overshootM)} beyond the ${formatDistance(state.radiusM)} area. Your merchant has been told.`
          : 'You are back inside the area you were assigned.',
        sound: true,
        ...(outside ? { color: '#ef4444' } : {}),
      },
      // null = deliver immediately.
      trigger: null,
    });
  } catch (err) {
    console.warn('Geofence alert failed:', err.message);
  }
}

/** Read the last known verdict, for the in-app banner. */
export async function readGeofenceState() {
  try {
    const raw = await AsyncStorage.getItem(GEOFENCE_STATE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Clear on logout, so one salesman's banner never greets the next. */
export async function clearGeofenceState() {
  await AsyncStorage.removeItem(GEOFENCE_STATE_KEY).catch(() => {});
}
