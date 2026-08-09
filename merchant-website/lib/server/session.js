/**
 * The merchant's session cookie, as seen by the Next server.
 *
 * The token used to live in a cookie set by page JavaScript, which meant page
 * JavaScript could read it back — so any XSS on the dashboard was a complete
 * account takeover for seven days. It is now set here, with HttpOnly, and the
 * browser attaches it to same-origin requests without any script ever seeing
 * the value.
 *
 * That only works because the API is reached through this app's own /api/*
 * routes rather than directly: a cookie for localhost:3000 is not sent to
 * localhost:5000, and making it cross-site would mean SameSite=None, which is
 * weaker than what this replaces.
 */

const TOKEN_COOKIE = 'merchant_session';

/**
 * A second, deliberately readable cookie saying only "someone is signed in".
 *
 * Pages guard themselves by checking for a session before rendering. They used
 * to read the token to do it, which is no longer possible. This carries no
 * capability — forging it gets you a dashboard that 401s on its first request
 * and bounces you back to the login page.
 */
const FLAG_COOKIE = 'merchant_signed_in';

/** Matches the backend's JWT_EXPIRES_IN default. */
const MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

function isSecureRequest(req) {
  // Behind a TLS-terminating proxy the socket is plain HTTP, so the forwarded
  // header is the only evidence. Falls back to the socket for direct serving.
  return req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket?.encrypted);
}

/** Set both cookies on a response. */
function setSession(req, res, token) {
  const secure = isSecureRequest(req);

  res.setHeader('Set-Cookie', [
    [
      `${TOKEN_COOKIE}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      // Strict, not Lax: nothing here is meant to be reached by following a
      // link from another site, and Strict is the stronger CSRF position.
      'SameSite=Strict',
      `Max-Age=${MAX_AGE_SECONDS}`,
      secure ? 'Secure' : null,
    ].filter(Boolean).join('; '),
    [
      `${FLAG_COOKIE}=1`,
      'Path=/',
      'SameSite=Strict',
      `Max-Age=${MAX_AGE_SECONDS}`,
      secure ? 'Secure' : null,
    ].filter(Boolean).join('; '),
  ]);
}

/** Clear both cookies. */
function clearSession(req, res) {
  const secure = isSecureRequest(req);
  const expire = (name, httpOnly) =>
    [
      `${name}=`,
      'Path=/',
      httpOnly ? 'HttpOnly' : null,
      'SameSite=Strict',
      'Max-Age=0',
      secure ? 'Secure' : null,
    ].filter(Boolean).join('; ');

  res.setHeader('Set-Cookie', [expire(TOKEN_COOKIE, true), expire(FLAG_COOKIE, false)]);
}

/** The token for this request, or null. */
function getToken(req) {
  const raw = req.cookies?.[TOKEN_COOKIE];
  return raw ? decodeURIComponent(raw) : null;
}

module.exports = {
  TOKEN_COOKIE,
  FLAG_COOKIE,
  MAX_AGE_SECONDS,
  setSession,
  clearSession,
  getToken,
};
