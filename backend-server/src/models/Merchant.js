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
              country_code, dial_code, created_at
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
   */
  async updatePassword(id, passwordHash) {
    await queryWithClient('UPDATE merchants SET password_hash = $1 WHERE merchant_id = $2', [passwordHash, id]);
  },
};

module.exports = Merchant;
