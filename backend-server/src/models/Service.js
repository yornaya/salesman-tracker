const { queryWithClient } = require('../config/db');
const { queryPaginated } = require('../utils/pagination');
const { likeTerm } = require('../utils/likeTerm');

const COLUMNS = `
  service_id, merchant_id, service_name, category, description,
  price, duration_minutes, is_active, created_at, last_updated
`;

/**
 * Services are the labour half of the catalogue — repair, assembly, callouts.
 *
 * Deliberately no quantity: labour has no stock to run out of. A service that
 * is no longer offered is archived (is_active = FALSE) rather than deleted, so
 * historic orders keep naming something real.
 */
const Service = {
  async create({ merchantId, serviceName, category, description, price, durationMinutes }, client) {
    const sql = `
      INSERT INTO services (merchant_id, service_name, category, description, price, duration_minutes)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING ${COLUMNS}
    `;
    const { rows } = await queryWithClient(
      sql,
      [merchantId, serviceName, category || null, description || null, price, durationMinutes || null],
      client
    );
    return rows[0];
  },

  async findByMerchant(merchantId, { activeOnly = false } = {}) {
    const sql = `
      SELECT ${COLUMNS} FROM services
      WHERE merchant_id = $1 ${activeOnly ? 'AND is_active = TRUE' : ''}
      ORDER BY LOWER(service_name) ASC, service_id
    `;
    const { rows } = await queryWithClient(sql, [merchantId]);
    return rows;
  },

  async findByMerchantPaginated(merchantId, page = 1, limit = 10, search, { activeOnly = false, orderBy } = {}) {
    const conditions = ['merchant_id = $1'];
    const params = [merchantId];

    if (activeOnly) conditions.push('is_active = TRUE');

    if (search && search.trim()) {
      conditions.push('(service_name ILIKE $2 OR category ILIKE $2 OR description ILIKE $2)');
      params.push(likeTerm(search));
    }

    return queryPaginated({
      select: COLUMNS,
      from: 'services',
      conditions,
      params,
      orderBy: orderBy || 'LOWER(service_name) ASC, service_id',
      page,
      limit,
    });
  },

  async findById(serviceId, merchantId, client) {
    const { rows } = await queryWithClient(
      `SELECT ${COLUMNS} FROM services WHERE service_id = $1 AND merchant_id = $2`,
      [serviceId, merchantId],
      client
    );
    return rows[0] || null;
  },

  async update(serviceId, merchantId, fields) {
    const setClauses = [];
    const params = [];
    let idx = 1;

    const assignable = {
      service_name: fields.serviceName,
      category: fields.category,
      description: fields.description,
      price: fields.price,
      duration_minutes: fields.durationMinutes,
      is_active: fields.isActive,
    };

    for (const [column, value] of Object.entries(assignable)) {
      if (value !== undefined) {
        setClauses.push(`${column} = $${idx++}`);
        params.push(value);
      }
    }

    if (setClauses.length === 0) return this.findById(serviceId, merchantId);

    params.push(serviceId, merchantId);
    const sql = `
      UPDATE services SET ${setClauses.join(', ')}, last_updated = NOW()
      WHERE service_id = $${idx} AND merchant_id = $${idx + 1}
      RETURNING ${COLUMNS}
    `;
    const { rows } = await queryWithClient(sql, params);
    return rows[0] || null;
  },

  async setActive(serviceId, merchantId, isActive) {
    const { rows } = await queryWithClient(
      `UPDATE services SET is_active = $1, last_updated = NOW()
       WHERE service_id = $2 AND merchant_id = $3 RETURNING ${COLUMNS}`,
      [isActive, serviceId, merchantId]
    );
    return rows[0] || null;
  },

  /**
   * Bundles that would lose a component if this service were deleted.
   * The controller uses this to refuse with something more useful than a
   * foreign-key error.
   */
  async bundlesContaining(serviceId, merchantId) {
    const sql = `
      SELECT b.bundle_id, b.bundle_name
      FROM bundle_components bc
      JOIN bundles b ON bc.bundle_id = b.bundle_id
      WHERE bc.service_id = $1 AND b.merchant_id = $2
      ORDER BY LOWER(b.bundle_name)
    `;
    const { rows } = await queryWithClient(sql, [serviceId, merchantId]);
    return rows;
  },

  /** Whether any order line has ever named this service. */
  async orderCount(serviceId, merchantId) {
    const sql = `
      SELECT COUNT(*) AS count
      FROM order_items oi
      JOIN orders o  ON oi.order_id = o.order_id
      JOIN employees e ON o.employee_id = e.employee_id
      WHERE oi.service_id = $1 AND e.merchant_id = $2
    `;
    const { rows } = await queryWithClient(sql, [serviceId, merchantId]);
    return parseInt(rows[0].count, 10);
  },

  async delete(serviceId, merchantId) {
    const { rows } = await queryWithClient(
      'DELETE FROM services WHERE service_id = $1 AND merchant_id = $2 RETURNING service_id, service_name',
      [serviceId, merchantId]
    );
    return rows[0] || null;
  },
};

module.exports = Service;
