import * as Location from 'expo-location';

/**
 * Request location permissions (including background).
 *
 * This is the only entry point the app needs — one-shot reads call
 * Location.getCurrentPositionAsync directly (MapScreen.initMap), and continuous
 * tracking goes through location/backgroundLocationTracker.
 */
export async function requestLocationPermissions() {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (!foreground.granted) {
    throw new Error('Foreground location permission denied');
  }

  const background = await Location.requestBackgroundPermissionsAsync();
  if (!background.granted) {
    console.warn('Background location permission denied — tracking will only work in foreground');
  }

  return true;
}

/**
 * Read the device's position once, preferring a fast cached fix.
 *
 * `getCurrentPositionAsync` can block for a long time — or reject outright — on
 * an emulator that has no fix yet, which is how the map ended up with a null
 * position and a dead "centre on me" button. Seed from the last known fix when
 * there is one, then let the caller refresh from the live watch.
 *
 * @returns {Promise<{latitude: number, longitude: number}>}
 */
export async function getCurrentPosition({ maxAgeMs = 30000, timeoutMs = 15000 } = {}) {
  const last = await Location.getLastKnownPositionAsync({ maxAge: maxAgeMs });
  if (last) {
    return { latitude: last.coords.latitude, longitude: last.coords.longitude };
  }

  const fresh = await Promise.race([
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Timed out waiting for a location fix.')), timeoutMs)
    ),
  ]);

  return { latitude: fresh.coords.latitude, longitude: fresh.coords.longitude };
}

/**
 * Subscribe to foreground position updates.
 *
 * This is what keeps the map marker on the salesman as they move. It is
 * separate from the background task in location/backgroundLocationTracker —
 * that one reports to the server, this one only drives the UI.
 *
 * `distanceInterval: 0` matters: any positive value makes the emulator's route
 * playback look like it teleports, because updates are withheld until the
 * threshold is crossed.
 *
 * @param {(coords: {latitude: number, longitude: number, accuracy: number|null}) => void} onChange
 * @returns {Promise<{remove: () => void}>} subscription — always remove it on unmount
 */
export async function watchPosition(onChange, { intervalMs = 3000 } = {}) {
  return Location.watchPositionAsync(
    {
      accuracy: Location.Accuracy.High,
      timeInterval: intervalMs,
      distanceInterval: 0,
    },
    (location) => {
      onChange({
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        accuracy: location.coords.accuracy ?? null,
      });
    }
  );
}

export default { requestLocationPermissions, getCurrentPosition, watchPosition };
