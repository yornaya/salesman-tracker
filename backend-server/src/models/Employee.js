const { queryWithClient } = require('../config/db');
const { queryPaginated } = require('../utils/pagination');
const { likeTerm } = require('../utils/likeTerm');

/**
 * How long after its last ping a tracking employee is still considered live.
 *
 * Belt and braces alongside the is_tracking flag: if the app is killed, loses
 * power or crashes, it never gets to report "stopped", so the flag alone would
 * leave a pin on the map indefinitely.
 *
 * Sized at roughly four missed reports. This tracks the app's cadence: at the
 * old 2-minute interval it was 6 minutes, and it came down with the move to
 * 30-second pings — otherwise a salesman who stopped would sit on the map for
 * twelve cycles rather than a few.
 */
const LIVE_PING_WINDOW = '2 minutes';

const PUBLIC_COLUMNS =
  'employee_id, merchant_id, name, phone_number, employee_code, status, assigned_region, created_at, '
  + 'geofence_latitude, geofence_longitude, geofence_radius_m, is_outside_geofence';

const Employee = {
  /**
   * Create a new employee (salesman).
   */
  async create({ merchantId, name, phoneNumber, passwordHash, employeeCode, assignedRegion,
                 geofenceLatitude, geofenceLongitude, geofenceRadiusM }) {
    const sql = `
      INSERT INTO employees (
        merchant_id, name, phone_number, password_hash, employee_code, assigned_region,
        geofence_latitude, geofence_longitude, geofence_radius_m
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING ${PUBLIC_COLUMNS}
    `;
    // The three geofence columns are set or cleared together — migration 013
    // rejects a half-set fence, which would otherwise never fire.
    const fenced = geofenceRadiusM != null && geofenceLatitude != null && geofenceLongitude != null;
    const { rows } = await queryWithClient(sql, [
      merchantId, name, phoneNumber, passwordHash, employeeCode, assignedRegion || null,
      fenced ? geofenceLatitude : null,
      fenced ? geofenceLongitude : null,
      fenced ? geofenceRadiusM : null,
    ]);
    return rows[0];
  },

  /**
   * Find the employee holding this phone number, anywhere on the platform.
   *
   * A number identifies exactly one salesman (migration 015), so this is the
   * duplicate check for both create and update. It deliberately looks past the
   * calling merchant: a number already in use elsewhere still cannot be taken,
   * and the caller is told only that it is taken, never by whom.
   */
  async findByPhoneAnywhere(phoneNumber) {
    const { rows } = await queryWithClient(
      'SELECT * FROM employees WHERE phone_number = $1',
      [phoneNumber]
    );
    return rows[0] || null;
  },

  /**
   * Every employee holding this phone number — at most one since migration 015.
   *
   * Kept returning a list rather than a row so the login path keeps its
   * defensive branch for more than one match. The constraint should make that
   * unreachable; if it ever fires, something has gone wrong at the schema
   * level and refusing to guess is the right response.
   */
  /**
   * Resolve a login by phone number alone.
   *
   * phone_number is UNIQUE platform-wide (migration 015), so this is at most
   * one row by construction — the number is a complete identifier and no
   * employee code is needed to disambiguate it.
   */
  async findOneByPhone(phoneNumber) {
    const { rows } = await queryWithClient(
      `SELECT e.*, m.login_start_time, m.timezone, m.country_code, m.dial_code
       FROM employees e
       JOIN merchants m ON e.merchant_id = m.merchant_id
       WHERE e.phone_number = $1`,
      [phoneNumber]
    );
    return rows[0] || null;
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
      params.push(likeTerm(search));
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
   * Scoped by merchant_id like every other write; the platform-wide
   * UNIQUE (phone_number) constraint is what guards the new number.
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

    // The fence moves as a unit. `null` clears it; omitting it leaves it be.
    if (fields.geofence !== undefined) {
      const g = fields.geofence;
      const fenced = g && g.radiusM != null && g.latitude != null && g.longitude != null;
      setClauses.push(`geofence_latitude = $${idx++}`);
      params.push(fenced ? g.latitude : null);
      setClauses.push(`geofence_longitude = $${idx++}`);
      params.push(fenced ? g.longitude : null);
      setClauses.push(`geofence_radius_m = $${idx++}`);
      params.push(fenced ? g.radiusM : null);
      // Removing or moving a fence settles any breach it had raised, so the
      // salesman is not left flagged against a boundary that no longer exists.
      setClauses.push('is_outside_geofence = FALSE');
      setClauses.push('geofence_alerted_at = NULL');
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
   *
   * Suspending bumps token_version as well. The status check in authMiddleware
   * already blocks a suspended salesman on their next request, so this is not
   * about the suspension itself — it is about what happens afterwards. Without
   * the bump, reactivating someone silently brings every token issued before
   * the suspension back to life, including one on a phone that was the reason
   * for suspending them.
   *
   * Reactivation deliberately does not bump: there is nothing to invalidate,
   * and the salesman signs in fresh anyway.
   */
  async updateStatus(id, merchantId, status) {
    // Decided here rather than with a CASE on $1 in the statement: reusing the
    // one parameter as both a varchar assignment and a text comparison makes
    // Postgres refuse with "inconsistent types deduced for parameter $1", and
    // a bind parameter says what is happening more plainly than the SQL did.
    const versionBump = status === 'active' ? 0 : 1;

    const { rows } = await queryWithClient(
      `UPDATE employees
       SET status = $1,
           token_version = token_version + $2
       WHERE employee_id = $3 AND merchant_id = $4
       RETURNING ${PUBLIC_COLUMNS}`,
      [status, versionBump, id, merchantId]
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
   *
   * Bumps token_version alongside it, so every session opened with the old
   * password ends. This covers both cases that matter: a salesman changing
   * their own password because it was seen, and a merchant resetting it for
   * someone whose phone was lost — in the second, the person holding the
   * phone is exactly who must be signed out.
   *
   * @returns {Promise<number|null>} the new token version
   */
  async updatePassword(id, passwordHash) {
    const { rows } = await queryWithClient(
      `UPDATE employees
       SET password_hash = $1, token_version = token_version + 1
       WHERE employee_id = $2
       RETURNING token_version`,
      [passwordHash, id]
    );
    return rows[0] ? rows[0].token_version : null;
  },

  /**
   * Invalidate every token issued for this employee so far.
   * @returns {Promise<number|null>} the new version, or null if no such row
   */
  async revokeTokens(id) {
    const { rows } = await queryWithClient(
      `UPDATE employees SET token_version = token_version + 1
       WHERE employee_id = $1 RETURNING token_version`,
      [id]
    );
    return rows[0] ? rows[0].token_version : null;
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
  /**
   * Record where a salesman stands relative to their fence.
   * `alertedAt` is only written when the merchant was actually told, so the
   * quiet period is measured from the last alert rather than the last ping.
   */
  async setGeofenceState(employeeId, isOutside, alertedAt, client) {
    const sets = ['is_outside_geofence = $1'];
    const params = [isOutside];
    if (alertedAt) {
      sets.push('geofence_alerted_at = NOW()');
    }
    params.push(employeeId);
    const { rows } = await queryWithClient(
      `UPDATE employees SET ${sets.join(', ')} WHERE employee_id = $${params.length}
       RETURNING employee_id, merchant_id, name, is_outside_geofence, geofence_alerted_at`,
      params,
      client
    );
    return rows[0] || null;
  },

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

  /**
   * Record a failed login attempt and the backoff it earns.
   * @param {Date|null} lockedUntil - when the account may try again
   */
  async recordFailedLogin(id, attempts, lockedUntil) {
    await queryWithClient(
      `UPDATE employees
       SET failed_login_attempts = $1, locked_until = $2
       WHERE employee_id = $3`,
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
      `UPDATE employees
       SET failed_login_attempts = 0, locked_until = NULL
       WHERE employee_id = $1 AND (failed_login_attempts <> 0 OR locked_until IS NOT NULL)`,
      [id]
    );
  },
};

module.exports = Employee;
