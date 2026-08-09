import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { readGeofenceState } from '../location/geofenceAlerts';

// The verdict is written by the background task, so it has to be polled: the
// task can run in its own JS context and nothing held in memory there reaches
// the UI. One read every few seconds is cheap next to a 30-second ping.
const POLL_MS = 5000;

// A verdict older than this is from a session that has stopped reporting.
// Showing it would tell a salesman they are out of area when nothing is being
// tracked at all.
const STALE_AFTER_MS = 3 * 60 * 1000;

/**
 * The salesman's standing relative to their working area.
 *
 * Each consumer polls on its own. An earlier version shared one interval
 * between the pinned banner and the popup through module-level state; that
 * saved a single AsyncStorage read every five seconds and cost a lifecycle
 * nothing owned — a component mounting between ticks got nothing until the
 * next one, and the interval could outlive its last subscriber. Two cheap
 * reads are the better trade.
 *
 * @returns {{outside, distanceM, radiusM, overshootM, at}|null}
 *   null when the salesman is inside, unfenced, or not tracking.
 */
export default function useGeofenceStatus() {
  const [state, setState] = useState(null);

  useEffect(() => {
    let cancelled = false;

    const read = async () => {
      const next = await readGeofenceState();
      if (cancelled) return;
      const fresh = next && Date.now() - (next.at || 0) < STALE_AFTER_MS;
      setState(fresh ? next : null);
    };

    read();
    const timer = setInterval(read, POLL_MS);

    // Returning to the app should not wait out a whole interval.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') read();
    });

    return () => {
      cancelled = true;
      clearInterval(timer);
      sub.remove();
    };
  }, []);

  return state;
}
