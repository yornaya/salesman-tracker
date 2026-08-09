const { queryWithClient } = require('../config/db');
const { queryPaginated } = require('../utils/pagination');
const { likeTerm } = require('../utils/likeTerm');

/**
 * Allowed status transitions. `delivered` and `cancelled` are terminal — this
 * matters for stock, because cancelling restores stock exactly once and a
 * terminal state guarantees it can't be restored twice.
 */
const STATUS_TRANSITIONS = {
  pending: ['confirmed', 'shipped', 'cancelled'],
  confirmed: ['shipped', 'cancelled'],
  shipped: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

const Order = {
  STATUS_TRANSITIONS,

  /**
   * Whether `from` → `to` is a legal status change.
   */
  canTransition(from, to) {
    return (STATUS_TRANSITIONS[from] || []).includes(to);
  },

  /**
   * Create a new order and return it with items.
   * @param {object}   params
   * @param {object}   [client] - Optional pg client for transaction support
   */
  async create({ employeeId, clientId, status, remarks }, client) {
    const sql = `
      INSERT INTO orders (employee_id, client_id, status, remarks, updated_at)
      VALUES ($1, $2, $3, $4, NOW())
      RETURNING order_id, employee_id, client_id, status, remarks, created_at, updated_at
    `;
    const { rows } = await queryWithClient(
      sql,
      // Remarks are optional; store NULL rather than '' so "has remarks" is a
      // single check everywhere downstream.
      [employeeId, clientId, status || 'pending', remarks || null],
      client
    );
    return rows[0];
  },

  /**
   * Find order by ID, scoped to a merchant or employee.
   * @param {string} orderId
   * @param {object} scope - { merchantId?: string, employeeId?: string }
   * @param {object} [client] - Optional pg client for transaction support
   */
  async findById(orderId, scope = {}, client) {
    const conditions = ['o.order_id = $1'];
    const params = [orderId];
    let idx = 2;

    if (scope.merchantId) {
      conditions.push(`e.merchant_id = $${idx++}`);
      params.push(scope.merchantId);
    }
    if (scope.employeeId) {
      conditions.push(`o.employee_id = $${idx++}`);
      params.push(scope.employeeId);
    }

    const whereClause = conditions.join(' AND ');

    const { rows } = await queryWithClient(
      `SELECT o.*, e.name AS employee_name, e.phone_number AS employee_phone,
              c.business_name AS client_name,
        c.phone_number AS client_contact,
        c.address AS client_address,
        c.latitude AS client_latitude,
        c.longitude AS client_longitude
       FROM orders o
       JOIN employees e ON o.employee_id = e.employee_id
       LEFT JOIN clients c ON o.client_id = c.client_id
       WHERE ${whereClause}`,
      params,
      client
    );
    return rows[0] || null;
  },

  /**
   * Same as findById but takes a row lock, so a concurrent status change can't
   * interleave with a stock adjustment on the same order.
   */
  async findByIdForUpdate(orderId, merchantId, client) {
    const { rows } = await queryWithClient(
      `SELECT o.*
       FROM orders o
       WHERE o.order_id = $1
         AND o.employee_id IN (SELECT employee_id FROM employees WHERE merchant_id = $2)
       FOR UPDATE`,
      [orderId, merchantId],
      client
    );
    return rows[0] || null;
  },

  /**
   * Get all orders for a merchant (via employees).
   */
  async findByMerchant(merchantId) {
    const sql = `
      SELECT o.*, e.name AS employee_name,
             c.business_name AS client_name,
        c.phone_number AS client_contact,
        c.address AS client_address,
        c.latitude AS client_latitude,
        c.longitude AS client_longitude
      FROM orders o
      JOIN employees e ON o.employee_id = e.employee_id
      LEFT JOIN clients c ON o.client_id = c.client_id
      WHERE e.merchant_id = $1
      ORDER BY o.created_at DESC
    `;
    const { rows } = await queryWithClient(sql, [merchantId]);
    return rows;
  },

  /**
   * Get paginated orders for a merchant with optional status filter and search.
   * Search matches order_id (partial), employee_name, or client_name.
   *
   * With no status filter this returns *every* order including cancelled ones,
   * matching findByMerchant so the two paths can't disagree on the total.
   * Returns { rows, total }.
   */
  async findByMerchantPaginated(merchantId, page = 1, limit = 10, status, search, { orderBy } = {}) {
    const conditions = ['e.merchant_id = $1'];
    const params = [merchantId];
    let idx = 2;

    if (status && status !== 'all') {
      conditions.push(`o.status = $${idx++}`);
      params.push(status);
    }

    if (search && search.trim()) {
      conditions.push(`(
        o.order_id::text ILIKE $${idx} OR
        e.name ILIKE $${idx} OR
        c.business_name ILIKE $${idx}
      )`);
      params.push(likeTerm(search));
      idx++;
    }

    return queryPaginated({
      select: `o.*, e.name AS employee_name, c.business_name AS client_name,
        c.phone_number AS client_contact,
        c.address AS client_address,
        c.latitude AS client_latitude,
        c.longitude AS client_longitude`,
      from: `orders o
             JOIN employees e ON o.employee_id = e.employee_id
             LEFT JOIN clients c ON o.client_id = c.client_id`,
      conditions,
      params,
      orderBy: orderBy || 'o.created_at DESC, o.order_id',
      page,
      limit,
    });
  },

  /**
   * Order counts for a merchant, for the dashboard summary cards.
   * `active` excludes cancelled orders; `total` counts everything.
   */
  async countByMerchant(merchantId) {
    const sql = `
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE o.status != 'cancelled') AS active
      FROM orders o
      JOIN employees e ON o.employee_id = e.employee_id
      WHERE e.merchant_id = $1
    `;
    const { rows } = await queryWithClient(sql, [merchantId]);
    return {
      total: parseInt(rows[0].total, 10),
      active: parseInt(rows[0].active, 10),
    };
  },

  /**
   * Get orders placed by a specific employee.
   * Supports optional search by order_id (partial) or client_name.
   */
  async findByEmployee(employeeId, search) {
    const conditions = ['o.employee_id = $1'];
    const params = [employeeId];
    let idx = 2;

    if (search && search.trim()) {
      conditions.push(`(o.order_id::text ILIKE $${idx} OR c.business_name ILIKE $${idx})`);
      params.push(likeTerm(search));
      idx++;
    }

    const whereClause = conditions.join(' AND ');
    const { rows } = await queryWithClient(
      `SELECT o.*, c.business_name AS client_name,
        c.phone_number AS client_contact,
        c.address AS client_address,
        c.latitude AS client_latitude,
        c.longitude AS client_longitude
       FROM orders o
       LEFT JOIN clients c ON o.client_id = c.client_id
       WHERE ${whereClause}
       ORDER BY o.created_at DESC`,
      params
    );
    return rows;
  },

  /**
   * Log an order status change for history tracking.
   * @param {object} [client] - Optional pg client for transaction support
   */
  async logStatusChange(orderId, oldStatus, newStatus, changedBy = 'merchant', client) {
    const sql = `
      INSERT INTO order_status_log (order_id, old_status, new_status, changed_by)
      VALUES ($1, $2, $3, $4)
      RETURNING *
    `;
    const { rows } = await queryWithClient(sql, [orderId, oldStatus, newStatus, changedBy], client);
    return rows[0];
  },

  /**
   * Get the full status change history for an order, oldest first.
   */
  async getStatusHistory(orderId) {
    const sql = `
      SELECT * FROM order_status_log
      WHERE order_id = $1
      ORDER BY created_at ASC
    `;
    const { rows } = await queryWithClient(sql, [orderId]);
    return rows;
  },

  /**
   * Update order status, scoped to owning merchant.
   * @param {object} [client] - Optional pg client for transaction support
   */
  async updateStatus(orderId, status, merchantId, client) {
    const { rows } = await queryWithClient(
      `UPDATE orders SET status = $1, updated_at = NOW()
       WHERE order_id = $2
         AND employee_id IN (SELECT employee_id FROM employees WHERE merchant_id = $3)
       RETURNING *`,
      [status, orderId, merchantId],
      client
    );
    return rows[0] || null;
  },

  /**
   * Update order client details (name, contact, address).
   * Only allowed for pending/confirmed orders, scoped to owning merchant.
   * @param {object} [client] - Optional pg client for transaction support
   */
  async updateOrder(orderId, fields, merchantId, client) {
    const setClauses = [];
    const params = [];
    let idx = 1;

    // Client details live on the clients row, so the only thing an edit can
    // change here is *which* client the order belongs to.
    if (fields.clientId !== undefined) {
      setClauses.push(`client_id = $${idx++}`);
      params.push(fields.clientId);
    }

    // Clearing remarks is a real edit, so '' is stored as NULL rather than
    // being treated as "leave alone" — that distinction is `undefined`.
    if (fields.remarks !== undefined) {
      setClauses.push(`remarks = $${idx++}`);
      params.push(fields.remarks === null ? null : String(fields.remarks).trim() || null);
    }

    if (setClauses.length === 0) return null;

    params.push(orderId, merchantId);
    const sql = `
      UPDATE orders SET ${setClauses.join(', ')}, updated_at = NOW()
      WHERE order_id = $${idx}
        AND status IN ('pending', 'confirmed')
        AND employee_id IN (SELECT employee_id FROM employees WHERE merchant_id = $${idx + 1})
      RETURNING *
    `;
    const { rows } = await queryWithClient(sql, params, client);
    return rows[0] || null;
  },

  /**
   * Touch updated_at without changing any other field.
   * @param {object} [client] - Optional pg client for transaction support
   */
  async touch(orderId, client) {
    const { rows } = await queryWithClient(
      'UPDATE orders SET updated_at = NOW() WHERE order_id = $1 RETURNING *',
      [orderId],
      client
    );
    return rows[0] || null;
  },

  /**
   * Delete an order (only delivered or cancelled), scoped to owning merchant.
   * @param {object} [client] - Optional pg client for transaction support
   * @returns {Promise<boolean>} whether a row was removed
   */
  async delete(orderId, merchantId, client) {
    const { rows } = await queryWithClient(
      `DELETE FROM orders
       WHERE order_id = $1
         AND status IN ('delivered', 'cancelled')
         AND employee_id IN (SELECT employee_id FROM employees WHERE merchant_id = $2)
       RETURNING order_id`,
      [orderId, merchantId],
      client
    );
    return rows.length > 0;
  },

  /**
   * Get order statistics for an employee.
   */
  async getStats(employeeId) {
    const sql = `
      SELECT
        COUNT(DISTINCT o.order_id) FILTER (WHERE o.created_at::date = CURRENT_DATE AND o.status != 'cancelled')
          AS today_count,
        COUNT(DISTINCT o.order_id) FILTER (WHERE o.created_at::date >= date_trunc('week', CURRENT_DATE)::date AND o.status != 'cancelled')
          AS week_count,
        COUNT(DISTINCT o.order_id) FILTER (WHERE o.created_at::date >= date_trunc('month', CURRENT_DATE)::date AND o.status != 'cancelled')
          AS month_count,
        COALESCE(SUM(oi.unit_price * oi.quantity) FILTER (WHERE o.created_at::date = CURRENT_DATE AND o.status != 'cancelled'), 0)
          AS today_value,
        COALESCE(SUM(oi.unit_price * oi.quantity) FILTER (WHERE o.created_at::date >= date_trunc('week', CURRENT_DATE)::date AND o.status != 'cancelled'), 0)
          AS week_value,
        COALESCE(SUM(oi.unit_price * oi.quantity) FILTER (WHERE o.created_at::date >= date_trunc('month', CURRENT_DATE)::date AND o.status != 'cancelled'), 0)
          AS month_value
      FROM orders o
      LEFT JOIN order_items oi ON o.order_id = oi.order_id
      WHERE o.employee_id = $1
    `;
    const { rows } = await queryWithClient(sql, [employeeId]);
    return rows[0];
  },
};

module.exports = Order;
