const jwt = require('jsonwebtoken');
const env = require('../config/env');

/**
 * Generate an access token for a user.
 * @param {object} payload  - Data to embed (e.g. { id, role })
 * @returns {string}
 */
function generateToken(payload) {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN,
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

module.exports = { generateToken, verifyToken };
