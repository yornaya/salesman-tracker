const crypto = require('crypto');
const env = require('../config/env');

/**
 * Expiring signatures for uploaded storefront photos.
 *
 * The files are served as static assets because an <img> tag cannot carry an
 * Authorization header. Until now the only thing protecting them was an
 * unguessable 32-hex filename — which is real protection against enumeration,
 * but makes every URL a permanent capability. Once one leaks (a forwarded
 * mail, a screenshot, a browser history sync) it works forever, for anyone,
 * with no way to withdraw it short of deleting the file.
 *
 * A signature bounded in time turns that into a lease. The URL still needs no
 * header, so nothing about how the frontend loads images changes, but a copy
 * taken today stops working tomorrow.
 *
 * Keyed off JWT_SECRET rather than a key of its own: it is already required,
 * already validated at boot, and rotating it should invalidate these too.
 * Domain-separated with a prefix so a signature here can never be confused
 * with anything else signed by the same secret.
 */

const DOMAIN = 'upload-url-v1';

/**
 * How long a link stays good.
 *
 * A day, not an hour: these URLs are embedded in a dashboard someone may leave
 * open, and images silently turning into broken icons mid-session is its own
 * kind of bug. Long enough to be invisible in use, short enough that a leaked
 * link is a bad day rather than a permanent hole.
 */
const TTL_MS = 24 * 60 * 60 * 1000;

/** Clock skew allowance between whoever signed and whoever verifies. */
const SKEW_MS = 60 * 1000;

function sign(relativePath, expiresAt) {
  return crypto
    .createHmac('sha256', env.JWT_SECRET)
    .update(`${DOMAIN}:${relativePath}:${expiresAt}`)
    .digest('base64url');
}

/**
 * Build a signed, expiring URL for a stored path.
 * @param {string|null} relativePath - e.g. "clients/a1b2….jpg"
 * @param {number} [now]
 * @returns {string|null}
 */
function signedUrl(relativePath, now = Date.now()) {
  if (!relativePath) return null;
  const expiresAt = now + TTL_MS;
  const signature = sign(relativePath, expiresAt);
  return `/uploads/${relativePath}?e=${expiresAt}&s=${signature}`;
}

/**
 * Check a signature against the path it claims to cover.
 *
 * @param {string} relativePath - path as resolved from the request URL
 * @param {string} expiresAt    - the `e` query parameter
 * @param {string} signature    - the `s` query parameter
 * @param {number} [now]
 * @returns {{valid: boolean, reason?: string}}
 */
function verifyUrl(relativePath, expiresAt, signature, now = Date.now()) {
  if (!expiresAt || !signature) return { valid: false, reason: 'unsigned' };

  const expiry = Number(expiresAt);
  if (!Number.isFinite(expiry)) return { valid: false, reason: 'malformed' };
  if (expiry + SKEW_MS < now) return { valid: false, reason: 'expired' };

  const expected = sign(relativePath, expiresAt);

  // timingSafeEqual throws on a length mismatch, so compare lengths first —
  // and only on values already known to be base64url, never user text of
  // arbitrary size.
  const given = Buffer.from(String(signature));
  const want = Buffer.from(expected);
  if (given.length !== want.length) return { valid: false, reason: 'mismatch' };
  if (!crypto.timingSafeEqual(given, want)) return { valid: false, reason: 'mismatch' };

  return { valid: true };
}

module.exports = { signedUrl, verifyUrl, TTL_MS, SKEW_MS };
