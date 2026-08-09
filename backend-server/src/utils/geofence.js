/**
 * Deciding whether a salesman is where they are supposed to be.
 *
 * A merchant can pin a salesman to a centre and a radius. Every ping while
 * they are tracking is checked against it. The subtlety is not the distance —
 * it is *when to speak*: at a 30-second cadence, alerting on every ping while
 * someone is out of area would be 120 alerts an hour. So an alert fires on the
 * crossing, and then at most once per RE_ALERT_MS while they stay out.
 */

const EARTH_RADIUS_M = 6371000;

/** How long before a salesman who is still outside is mentioned again. */
const RE_ALERT_MS = 10 * 60 * 1000;

/**
 * GPS is noisy — a stationary phone can wander tens of metres. Without slack,
 * a salesman sitting on the boundary would flap in and out all day.
 */
const BOUNDARY_SLACK_M = 25;

const toRad = (deg) => (deg * Math.PI) / 180;

/**
 * Great-circle distance in metres.
 *
 * Haversine treats the earth as a sphere, which is wrong by up to ~0.5%. Over
 * a geofence measured in hundreds of metres that is well under GPS noise, and
 * it avoids depending on a geospatial extension being installed.
 */
function distanceMetres(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(a)));
}

/**
 * What, if anything, this ping means for the salesman's geofence.
 *
 * @param {object} employee - geofence_latitude/longitude/radius_m,
 *                            is_outside_geofence, geofence_alerted_at
 * @param {{latitude: number, longitude: number}} ping
 * @param {Date} [now]
 * @returns {{
 *   fenced: boolean,      // does this salesman have a fence at all
 *   outside: boolean,     // are they beyond it right now
 *   distanceM: number|null,
 *   radiusM: number|null,
 *   transition: 'none'|'left'|'returned',
 *   shouldAlert: boolean, // tell the merchant and the salesman
 * }}
 */
function evaluateGeofence(employee, ping, now = new Date()) {
  const radius = employee.geofence_radius_m;
  const lat = employee.geofence_latitude;
  const lng = employee.geofence_longitude;

  // Migration 013 keeps these three set or unset together, so testing one is
  // enough to know whether a fence exists.
  if (!radius || lat === null || lat === undefined || lng === null || lng === undefined) {
    return { fenced: false, outside: false, distanceM: null, radiusM: null, transition: 'none', shouldAlert: false };
  }

  const distanceM = distanceMetres(
    parseFloat(lat), parseFloat(lng),
    parseFloat(ping.latitude), parseFloat(ping.longitude)
  );

  const wasOutside = Boolean(employee.is_outside_geofence);
  // Asymmetric threshold (hysteresis): it takes a clear breach to trip, and a
  // clear return to clear. Using the same number for both is what makes a
  // salesman standing on the line alternate every ping.
  const outside = wasOutside
    ? distanceM > radius - BOUNDARY_SLACK_M
    : distanceM > radius + BOUNDARY_SLACK_M;

  let transition = 'none';
  if (outside && !wasOutside) transition = 'left';
  else if (!outside && wasOutside) transition = 'returned';

  let shouldAlert = transition === 'left';
  if (outside && transition === 'none') {
    // Still out. Mention it again only once the quiet period has passed.
    const last = employee.geofence_alerted_at ? new Date(employee.geofence_alerted_at).getTime() : 0;
    shouldAlert = now.getTime() - last >= RE_ALERT_MS;
  }

  return {
    fenced: true,
    outside,
    distanceM,
    radiusM: radius,
    transition,
    shouldAlert,
  };
}

module.exports = { evaluateGeofence, distanceMetres, RE_ALERT_MS, BOUNDARY_SLACK_M };
