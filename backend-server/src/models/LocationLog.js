const { queryWithClient } = require('../config/db');
const { queryPaginated } = require('../utils/pagination');

const PING_COLUMNS = `
  ll.log_id,
  ll.employee_id,
  e.name AS employee_name,
  ll.latitude,
  ll.longitude,
  ll.timestamp
`;

const PING_FROM = 'location_logs ll JOIN employees e ON ll.employee_id = e.employee_id';

const LocationLog = {
  /**
   * Insert a new location log entry.
   */
  async create({ employeeId, latitude, longitude }) {
    const sql = `
      INSERT INTO location_logs (employee_id, latitude, longitude)
      VALUES ($1, $2, $3)
      RETURNING log_id, employee_id, latitude, longitude, timestamp
    `;
    const { rows } = await queryWithClient(sql, [employeeId, latitude, longitude]);
    return rows[0];
  },

  /**
   * Bulk insert location logs (for offline batches).
   * Preserves client-side timestamps via the recorded_at column.
   */
  async bulkCreate(entries) {
    if (!entries.length) return [];
    // Each entry: { employeeId, latitude, longitude, recordedAt }
    const values = entries.map((_, i) =>
      `($${i * 4 + 1}, $${i * 4 + 2}, $${i * 4 + 3}, $${i * 4 + 4})`
    ).join(',');
    const flat = entries.flatMap((e) => [
      e.employeeId,
      e.latitude,
      e.longitude,
      e.recordedAt || null,
    ]);
    const sql = `
      INSERT INTO location_logs (employee_id, latitude, longitude, recorded_at) VALUES ${values}
      RETURNING log_id, employee_id, latitude, longitude, timestamp, recorded_at
    `;
    const { rows } = await queryWithClient(sql, flat);
    return rows;
  },

  /**
   * Get recent location pings for all employees belonging to a merchant.
   * Used by the merchant dashboard to show the recent location log.
   */
  async getRecentByMerchant(merchantId, limit = 50) {
    const sql = `
      SELECT ${PING_COLUMNS}
      FROM ${PING_FROM}
      WHERE e.merchant_id = $1
      ORDER BY ll.timestamp DESC
      LIMIT $2
    `;
    const { rows } = await queryWithClient(sql, [merchantId, limit]);
    return rows;
  },

  /**
   * Get paginated recent location pings for a merchant, with total count.
   * Returns { rows, total }.
   */
  async getRecentByMerchantPaginated(merchantId, page = 1, limit = 50, { employeeId } = {}) {
    const conditions = ['e.merchant_id = $1'];
    const params = [merchantId];

    // Narrowing to one salesman is what lets the dashboard paginate each
    // salesman's log independently instead of slicing one interleaved feed.
    if (employeeId) {
      conditions.push('ll.employee_id = $2');
      params.push(employeeId);
    }

    return queryPaginated({
      select: PING_COLUMNS,
      from: PING_FROM,
      conditions,
      params,
      // log_id breaks ties: two pings can share a timestamp to the millisecond.
      orderBy: 'll.timestamp DESC, ll.log_id',
      page,
      limit,
    });
  },

  /**
   * One row per salesman who has ever reported a position, with how many
   * pings they have and when the last one arrived.
   *
   * The dashboard renders a collapsed section per salesman from this, so it
   * can show the roster without pulling anybody's pings until asked.
   */
  async summaryByMerchant(merchantId) {
    const sql = `
      SELECT
        e.employee_id,
        e.name AS employee_name,
        e.is_tracking,
        COUNT(ll.log_id)   AS ping_count,
        MAX(ll.timestamp)  AS last_timestamp
      FROM employees e
      JOIN location_logs ll ON ll.employee_id = e.employee_id
      WHERE e.merchant_id = $1
      GROUP BY e.employee_id, e.name, e.is_tracking
      ORDER BY MAX(ll.timestamp) DESC
    `;
    const { rows } = await queryWithClient(sql, [merchantId]);
    return rows.map((r) => ({
      ...r,
      ping_count: parseInt(r.ping_count, 10),
    }));
  },

  /**
   * Get location history for an employee within a date range.
   * `from` / `to` are validated as ISO-8601 by the route validator.
   */
  async getHistory(employeeId, { limit = 100, offset = 0, from, to }) {
    let sql = 'SELECT * FROM location_logs WHERE employee_id = $1';
    const params = [employeeId];
    let paramIndex = 2;

    if (from) {
      sql += ` AND timestamp >= $${paramIndex++}`;
      params.push(from);
    }
    if (to) {
      sql += ` AND timestamp <= $${paramIndex++}`;
      params.push(to);
    }

    sql += ' ORDER BY timestamp DESC';
    sql += ` LIMIT $${paramIndex++} OFFSET $${paramIndex++}`;
    params.push(limit, offset);

    const { rows } = await queryWithClient(sql, params);
    return rows;
  },
};

module.exports = LocationLog;
