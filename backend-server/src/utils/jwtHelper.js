const jwt = require('jsonwebtoken');
const env = require('../config/env');

/**
 * Generate an access token for a user.
 *
 * `tokenVersion` is what makes a token revocable. It is stamped in here and
 * compared against the account row on every request, so bumping the row's
 * version invalidates every token issued before the bump. Callers pass the
 * account's current version; omitting it means version 0, which matches the
 * column default and keeps tokens minted before this existed working.
 *
 * @param {object} payload  - Data to embed (e.g. { id, role, tokenVersion })
 * @returns {string}
 */
function generateToken(payload) {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN,
  });
}

/**
 * The scope claim on a token that may only open a Socket.io connection.
 *
 * The dashboard keeps its real token in an httpOnly cookie, which page
 * JavaScript cannot read — that is the point of putting it there. A Socket.io
 * handshake needs a token in JavaScript, so the browser asks for one of these
 * instead: valid for a minute, and refused by every HTTP route.
 *
 * Without the scope it would be an ordinary access token handed to page
 * scripts, which would undo the httpOnly cookie entirely.
 */
const SOCKET_SCOPE = 'socket';

/** Long enough to survive a slow connection, short enough to be worthless. */
const SOCKET_TOKEN_TTL = '60s';

/**
 * Mint a token that can open a socket and nothing else.
 * @param {object} payload - { id, role, tokenVersion }
 */
function generateSocketToken(payload) {
  return jwt.sign({ ...payload, scope: SOCKET_SCOPE }, env.JWT_SECRET, {
    expiresIn: SOCKET_TOKEN_TTL,
  });
}

/**
 * Verify and decode a token, distinguishing expiry from tampering so callers
 * can tell the client "sign in again" rather than "this token is invalid".
 *
 * @param {string} token
 * @returns {{ payload: object|null, expired: boolean }}
 */
function verifyToken(token) {
  try {
    return { payload: jwt.verify(token, env.JWT_SECRET), expired: false };
  } catch (err) {
    return { payload: null, expired: err.name === 'TokenExpiredError' };
  }
}

/**
 * Whether a decoded token still matches the account it claims to be for.
 *
 * A token with no `tokenVersion` is treated as version 0 rather than rejected,
 * so tokens issued before revocation existed stay valid until they expire. Any
 * account that has since bumped past 0 rejects them anyway, which is the case
 * that matters.
 *
 * @param {object} payload - decoded token payload
 * @param {object} account - the row loaded from the database
 * @returns {boolean}
 */
function tokenMatchesAccount(payload, account) {
  const claimed = Number.isInteger(payload?.tokenVersion) ? payload.tokenVersion : 0;
  const current = Number.isInteger(account?.token_version) ? account.token_version : 0;
  return claimed === current;
}

module.exports = {
  generateToken,
  generateSocketToken,
  verifyToken,
  tokenMatchesAccount,
  SOCKET_SCOPE,
  SOCKET_TOKEN_TTL,
};
