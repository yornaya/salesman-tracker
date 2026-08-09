const { queryWithClient } = require('../config/db');

const Merchant = {
  /**
   * Create a new merchant account.
   */
  async create({ businessName, email, passwordHash, loginStartTime, timezone, countryCode, dialCode }) {
    const sql = `
      INSERT INTO merchants (business_name, email, password_hash, login_start_time, timezone, country_code, dial_code)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING merchant_id, business_name, email, login_start_time, timezone, country_code, dial_code, created_at
    `;
    const { rows } = await queryWithClient(sql, [
      businessName,
      email,
      passwordHash,
      loginStartTime || '08:00:00',
      timezone || 'UTC',
      countryCode,
      dialCode,
    ]);
    return rows[0];
  },

  /**
   * Find merchant by email.
   */
  async findByEmail(email) {
    const { rows } = await queryWithClient('SELECT * FROM merchants WHERE email = $1', [email]);
    return rows[0] || null;
  },

  /**
   * Find merchant by ID.
   */
  async findById(id) {
    const { rows } = await queryWithClient(
      `SELECT merchant_id, business_name, email, login_start_time, timezone,
              country_code, dial_code, created_at, token_version
       FROM merchants WHERE merchant_id = $1`,
      [id]
    );
    return rows[0] || null;
  },

  /**
   * Find merchant by ID including the password hash — auth flows only.
   */
  async findByIdWithSecret(id) {
    const { rows } = await queryWithClient('SELECT * FROM merchants WHERE merchant_id = $1', [id]);
    return rows[0] || null;
  },

  /**
   * Update merchant login start time (and optionally their timezone).
   */
  async updateLoginStartTime(id, loginStartTime, timezone) {
    const { rows } = await queryWithClient(
      `UPDATE merchants
       SET login_start_time = $1,
           timezone = COALESCE($2, timezone)
       WHERE merchant_id = $3
       RETURNING merchant_id, business_name, login_start_time, timezone`,
      [loginStartTime, timezone || null, id]
    );
    return rows[0];
  },

  /**
   * Update merchant's password hash.
   *
   * Bumps token_version in the same statement: a password change that left
   * old sessions alive would be no use to someone changing it because their
   * token was taken. The caller gets a token for the new version back so the
   * merchant who made the change is not signed out by their own action.
   */
  async updatePassword(id, passwordHash) {
    const { rows } = await queryWithClient(
      `UPDATE merchants
       SET password_hash = $1, token_version = token_version + 1
       WHERE merchant_id = $2
       RETURNING token_version`,
      [passwordHash, id]
    );
    return rows[0] ? rows[0].token_version : null;
  },

  /**
   * Invalidate every token issued for this merchant so far.
   * @returns {Promise<number|null>} the new version, or null if no such row
   */
  async revokeTokens(id) {
    const { rows } = await queryWithClient(
      `UPDATE merchants SET token_version = token_version + 1
       WHERE merchant_id = $1 RETURNING token_version`,
      [id]
    );
    return rows[0] ? rows[0].token_version : null;
  },

  /**
   * Record a failed login attempt and the backoff it earns.
   * @param {Date|null} lockedUntil - when the account may try again
   */
  async recordFailedLogin(id, attempts, lockedUntil) {
    await queryWithClient(
      `UPDATE merchants
       SET failed_login_attempts = $1, locked_until = $2
       WHERE merchant_id = $3`,
      [attempts, lockedUntil, id]
    );
  },

  /**
   * Clear the failure streak after a successful sign-in.
   *
   * Guarded so an ordinary login does not write to the row on every request —
   * the overwhelming majority of sign-ins have nothing to clear.
   */
  async clearLoginFailures(id) {
    await queryWithClient(
      `UPDATE merchants
       SET failed_login_attempts = 0, locked_until = NULL
       WHERE merchant_id = $1 AND (failed_login_attempts <> 0 OR locked_until IS NOT NULL)`,
      [id]
    );
  },
};

module.exports = Merchant;
