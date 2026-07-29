const { queryWithClient } = require('../config/db');
const { queryPaginated } = require('../utils/pagination');

/**
 * How long after its last ping a tracking employee is still considered live.
 *
 * Belt and braces alongside the is_tracking flag: if the app is killed, loses
 * power or crashes, it never gets to report "stopped", so the flag alone would
 * leave a pin on the map indefinitely. Generous enough to survive one missed
 * report at the 2-minute cadence.
 */
const LIVE_PING_WINDOW = '6 minutes';

const PUBLIC_COLUMNS =
  'employee_id, merchant_id, name, phone_number, employee_code, status, assigned_region, created_at';

const Employee = {
  /**
   * Create a new employee (salesman).
   */
  async create({ merchantId, name, phoneNumber, passwordHash, employeeCode, assignedRegion }) {
    const sql = `
      INSERT INTO employees (merchant_id, name, phone_number, password_hash, employee_code, assigned_region)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING ${PUBLIC_COLUMNS}
    `;
    const { rows } = await queryWithClient(sql, [merchantId, name, phoneNumber, passwordHash, employeeCode, assignedRegion || null]);
    return rows[0];
  },

  /**
   * Find an employee by phone number within one merchant.
   *
   * Phone numbers are only unique per merchant (migration 006), so every
   * "is this number taken?" check must be merchant-scoped — otherwise merchant A
   * learns about merchant B's employees from the 409.
   */
  async findByPhoneForMerchant(phoneNumber, merchantId) {
    const { rows } = await queryWithClient(
      'SELECT * FROM employees WHERE phone_number = $1 AND merchant_id = $2',
      [phoneNumber, merchantId]
    );
    return rows[0] || null;
  },

  /**
   * Find every employee holding this phone number, across all merchants.
   * Only the login path may use this — one person can work for two merchants,
   * and login disambiguates with the (globally unique) employee_code.
   */
  async findAllByPhone(phoneNumber) {
    const { rows } = await queryWithClient(
      `SELECT e.*, m.login_start_time, m.timezone, m.country_code, m.dial_code
       FROM employees e
       JOIN merchants m ON e.merchant_id = m.merchant_id
       WHERE e.phone_number = $1`,
      [phoneNumber]
    );
    return rows;
  },

  /**
   * Find employee by ID.
   */
  async findById(id) {
    const { rows } = await queryWithClient(
      `SELECT e.*, m.login_start_time, m.timezone, m.country_code, m.dial_code
       FROM employees e
       JOIN merchants m ON e.merchant_id = m.merchant_id
       WHERE e.employee_id = $1`,
      [id]
    );
    return rows[0] || null;
  },

  /**
   * Find employee by employee_code.
   */
  async findByCode(code) {
    const { rows } = await queryWithClient(
      `SELECT e.*, m.login_start_time, m.timezone, m.country_code, m.dial_code
       FROM employees e
       JOIN merchants m ON e.merchant_id = m.merchant_id
       WHERE e.employee_code = $1`,
      [code]
    );
    return rows[0] || null;
  },

  /**
   * Get all employees belonging to a merchant.
   */
  async findByMerchant(merchantId) {
    const { rows } = await queryWithClient(
      `SELECT ${PUBLIC_COLUMNS} FROM employees WHERE merchant_id = $1 ORDER BY created_at DESC`,
      [merchantId]
    );
    return rows;
  },

  /**
   * Get paginated employees for a merchant, with total count.
   * Supports optional search by name or employee_code.
   * Returns { rows, total }.
   */
  async findByMerchantPaginated(merchantId, page = 1, limit = 10, search) {
    const conditions = ['merchant_id = $1'];
    const params = [merchantId];

    if (search && search.trim()) {
      conditions.push('(name ILIKE $2 OR employee_code ILIKE $2)');
      params.push(`%${search.trim()}%`);
    }

    return queryPaginated({
      select: PUBLIC_COLUMNS,
      from: 'employees',
      conditions,
      params,
      orderBy: 'created_at DESC',
      page,
      limit,
    });
  },

  /**
   * Self-service profile update (name and phone only — never the region).
   * Scoped by merchant_id like every other write, so the
   * UNIQUE (merchant_id, phone_number) constraint is what guards the new number.
   */
  async updateProfile(id, merchantId, fields) {
    return this.update(id, merchantId, { name: fields.name, phoneNumber: fields.phoneNumber });
  },

  /**
   * Update employee fields (name, phone_number, assigned_region).
   */
  async update(id, merchantId, fields) {
    const setClauses = [];
    const params = [];
    let idx = 1;

    if (fields.name !== undefined) {
      setClauses.push(`name = $${idx++}`);
      params.push(fields.name);
    }
    if (fields.phoneNumber !== undefined) {
      setClauses.push(`phone_number = $${idx++}`);
      params.push(fields.phoneNumber);
    }
    if (fields.assignedRegion !== undefined) {
      setClauses.push(`assigned_region = $${idx++}`);
      params.push(fields.assignedRegion);
    }

    if (setClauses.length === 0) return null;

    params.push(id, merchantId);
    const sql = `
      UPDATE employees SET ${setClauses.join(', ')}
      WHERE employee_id = $${idx++} AND merchant_id = $${idx}
      RETURNING ${PUBLIC_COLUMNS}
    `;
    const { rows } = await queryWithClient(sql, params);
    return rows[0] || null;
  },

  /**
   * Update employee status, scoped to the owning merchant.
   */
  async updateStatus(id, merchantId, status) {
    const { rows } = await queryWithClient(
      `UPDATE employees SET status = $1
       WHERE employee_id = $2 AND merchant_id = $3
       RETURNING ${PUBLIC_COLUMNS}`,
      [status, id, merchantId]
    );
    return rows[0] || null;
  },

  /**
   * Delete an employee (cascades to location_logs, orders, etc.).
   * @returns {Promise<boolean>} whether a row was removed
   */
  async delete(id, merchantId) {
    const { rowCount } = await queryWithClient(
      'DELETE FROM employees WHERE employee_id = $1 AND merchant_id = $2',
      [id, merchantId]
    );
    return rowCount > 0;
  },

  /**
   * Update FCM token for push notifications.
   */
  async updateFcmToken(id, fcmToken) {
    await queryWithClient('UPDATE employees SET fcm_token = $1 WHERE employee_id = $2', [fcmToken, id]);
  },

  /**
   * Update employee's password hash.
   */
  async updatePassword(id, passwordHash) {
    await queryWithClient('UPDATE employees SET password_hash = $1 WHERE employee_id = $2', [passwordHash, id]);
  },

  /**
   * Latest position of every employee currently out tracking.
   *
   * Deliberately excludes employees who are not tracking and those whose last
   * ping has gone stale — otherwise stopping tracking or logging out left a
   * pin on the merchant's map with nothing to distinguish it from a live one.
   */
  async getLatestLocations(merchantId) {
    const sql = `
      SELECT DISTINCT ON (e.employee_id)
        e.employee_id, e.name, e.phone_number, e.status, e.is_tracking,
        ll.latitude, ll.longitude, ll.timestamp AS last_location_time
      FROM employees e
      JOIN location_logs ll ON e.employee_id = ll.employee_id
      WHERE e.merchant_id = $1
        AND e.status = 'active'
        AND e.is_tracking = TRUE
        AND ll.timestamp > NOW() - INTERVAL '${LIVE_PING_WINDOW}'
      ORDER BY e.employee_id, ll.timestamp DESC
    `;
    const { rows } = await queryWithClient(sql, [merchantId]);
    return rows;
  },

  /**
   * Flip an employee's tracking flag.
   * @returns {Promise<object|null>} the updated row
   */
  async setTracking(employeeId, isTracking) {
    const { rows } = await queryWithClient(
      `UPDATE employees
       SET is_tracking = $1, tracking_updated_at = NOW()
       WHERE employee_id = $2
       RETURNING employee_id, merchant_id, name, is_tracking`,
      [isTracking, employeeId]
    );
    return rows[0] || null;
  },
};

module.exports = Employee;
