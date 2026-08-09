const base = require('./app.json');

/**
 * Dynamic Expo config.
 *
 * app.json stays the source of truth for everything static; this exists for
 * the one setting that has to differ between a development build and a release
 * one — whether Android permits cleartext HTTP at all.
 *
 * The app sends a seven-day bearer token on every request. Over plain HTTP that
 * is readable by anything on the path, which for salesmen on café and customer
 * Wi-Fi is a routine situation rather than a hypothetical. api.js already
 * refuses to start a release pointed at an http:// URL; this is the layer
 * underneath, where the platform itself blocks the connection even if some
 * future code path builds a URL that bypasses that check.
 *
 * Development keeps cleartext because the emulator loopback (10.0.2.2) has no
 * TLS to offer.
 */

/**
 * Whether this build is meant to reach a real, HTTPS backend.
 *
 * EAS sets EXPO_PUBLIC_API_URL per build profile. Keying off the URL rather
 * than a profile name means a new profile cannot accidentally opt out of this:
 * anything not pointed at https is treated as a development build.
 */
const apiUrl = process.env.EXPO_PUBLIC_API_URL || '';
const isHttpsBuild = /^https:\/\//i.test(apiUrl);

module.exports = {
  ...base.expo,
  android: {
    ...base.expo.android,
    // false in release, true only while developing against the emulator.
    usesCleartextTraffic: !isHttpsBuild,
  },
};
