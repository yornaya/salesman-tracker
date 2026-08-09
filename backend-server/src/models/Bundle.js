const { queryWithClient } = require('../config/db');
const { queryPaginated } = require('../utils/pagination');
const { likeTerm } = require('../utils/likeTerm');

const COLUMNS = `
  bundle_id, merchant_id, bundle_name, category, description,
  pricing_mode, discount_percent, discount_flat, fixed_price,
  is_active, created_at, last_updated
`;

/**
 * Components are read with the live name, price and stock of whatever they
 * point at, so a bundle always reflects the current catalogue. What the
 * customer actually paid is snapshotted separately onto the order line.
 */
const COMPONENT_SELECT = `
  SELECT
    bc.bundle_component_id, bc.bundle_id, bc.item_kind,
    bc.product_id, bc.service_id, bc.quantity,
    COALESCE(inv.product_name, sv.service_name) AS item_name,
    COALESCE(inv.price, sv.price)               AS unit_price,
    inv.quantity_available,
    inv.category                                AS product_category,
    COALESCE(sv.is_active, TRUE)                AS component_active
  FROM bundle_components bc
  LEFT JOIN inventory inv ON bc.product_id = inv.product_id
  LEFT JOIN services  sv  ON bc.service_id = sv.service_id
`;

const Bundle = {
  /**
   * Create a bundle and its contents together. Callers pass a transaction
   * client: a bundle with no components is not a bundle, so the two writes
   * belong in one unit.
   */
  async create({ merchantId, bundleName, category, description, pricingMode,
                 discountPercent, discountFlat, fixedPrice, components = [] }, client) {
    const sql = `
      INSERT INTO bundles (
        merchant_id, bundle_name, category, description,
        pricing_mode, discount_percent, discount_flat, fixed_price
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING ${COLUMNS}
    `;
    const { rows } = await queryWithClient(
      sql,
      [
        merchantId, bundleName, category || null, description || null, pricingMode,
        // Only the number belonging to the chosen mode is stored; the others
        // stay NULL so a later mode change cannot pick up a stale figure.
        pricingMode === 'discount_percent' ? discountPercent : null,
        pricingMode === 'discount_flat' ? discountFlat : null,
        pricingMode === 'fixed_price' ? fixedPrice : null,
      ],
      client
    );

    const bundle = rows[0];
    await this.replaceComponents(bundle.bundle_id, components, client);
    return bundle;
  },

  /** Swap a bundle's contents wholesale. */
  async replaceComponents(bundleId, components, client) {
    await queryWithClient('DELETE FROM bundle_components WHERE bundle_id = $1', [bundleId], client);

    for (const c of components) {
      await queryWithClient(
        `INSERT INTO bundle_components (bundle_id, item_kind, product_id, service_id, quantity)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          bundleId,
          c.kind,
          c.kind === 'product' ? c.id : null,
          c.kind === 'service' ? c.id : null,
          c.quantity || 1,
        ],
        client
      );
    }
  },

  async componentsFor(bundleId, client) {
    const { rows } = await queryWithClient(
      `${COMPONENT_SELECT} WHERE bc.bundle_id = $1 ORDER BY bc.item_kind, LOWER(COALESCE(inv.product_name, sv.service_name))`,
      [bundleId],
      client
    );
    return rows;
  },

  /** Components for many bundles at once, grouped by bundle_id. */
  async componentsForMany(bundleIds) {
    if (!bundleIds.length) return {};
    const { rows } = await queryWithClient(
      `${COMPONENT_SELECT} WHERE bc.bundle_id = ANY($1)
       ORDER BY bc.item_kind, LOWER(COALESCE(inv.product_name, sv.service_name))`,
      [bundleIds]
    );

    const grouped = {};
    for (const row of rows) {
      (grouped[row.bundle_id] ||= []).push(row);
    }
    return grouped;
  },

  async findByMerchant(merchantId, { activeOnly = false } = {}) {
    const sql = `
      SELECT ${COLUMNS} FROM bundles
      WHERE merchant_id = $1 ${activeOnly ? 'AND is_active = TRUE' : ''}
      ORDER BY LOWER(bundle_name) ASC, bundle_id
    `;
    const { rows } = await queryWithClient(sql, [merchantId]);
    return rows;
  },

  async findByMerchantPaginated(merchantId, page = 1, limit = 10, search, { activeOnly = false, orderBy } = {}) {
    const conditions = ['merchant_id = $1'];
    const params = [merchantId];

    if (activeOnly) conditions.push('is_active = TRUE');

    if (search && search.trim()) {
      conditions.push('(bundle_name ILIKE $2 OR category ILIKE $2 OR description ILIKE $2)');
      params.push(likeTerm(search));
    }

    return queryPaginated({
      select: COLUMNS,
      from: 'bundles',
      conditions,
      params,
      orderBy: orderBy || 'LOWER(bundle_name) ASC, bundle_id',
      page,
      limit,
    });
  },

  async findById(bundleId, merchantId, client) {
    const { rows } = await queryWithClient(
      `SELECT ${COLUMNS} FROM bundles WHERE bundle_id = $1 AND merchant_id = $2`,
      [bundleId, merchantId],
      client
    );
    return rows[0] || null;
  },

  async update(bundleId, merchantId, fields, client) {
    const setClauses = [];
    const params = [];
    let idx = 1;

    const assignable = {
      bundle_name: fields.bundleName,
      category: fields.category,
      description: fields.description,
      is_active: fields.isActive,
    };

    for (const [column, value] of Object.entries(assignable)) {
      if (value !== undefined) {
        setClauses.push(`${column} = $${idx++}`);
        params.push(value);
      }
    }

    // Pricing moves as a unit: changing the mode clears the other two numbers,
    // so a bundle can never carry a discount left over from a previous mode.
    if (fields.pricingMode !== undefined) {
      setClauses.push(`pricing_mode = $${idx++}`);
      params.push(fields.pricingMode);
      setClauses.push(`discount_percent = $${idx++}`);
      params.push(fields.pricingMode === 'discount_percent' ? fields.discountPercent : null);
      setClauses.push(`discount_flat = $${idx++}`);
      params.push(fields.pricingMode === 'discount_flat' ? fields.discountFlat : null);
      setClauses.push(`fixed_price = $${idx++}`);
      params.push(fields.pricingMode === 'fixed_price' ? fields.fixedPrice : null);
    }

    if (setClauses.length === 0) return this.findById(bundleId, merchantId, client);

    params.push(bundleId, merchantId);
    const sql = `
      UPDATE bundles SET ${setClauses.join(', ')}, last_updated = NOW()
      WHERE bundle_id = $${idx} AND merchant_id = $${idx + 1}
      RETURNING ${COLUMNS}
    `;
    const { rows } = await queryWithClient(sql, params, client);
    return rows[0] || null;
  },

  async setActive(bundleId, merchantId, isActive) {
    const { rows } = await queryWithClient(
      `UPDATE bundles SET is_active = $1, last_updated = NOW()
       WHERE bundle_id = $2 AND merchant_id = $3 RETURNING ${COLUMNS}`,
      [isActive, bundleId, merchantId]
    );
    return rows[0] || null;
  },

  async orderCount(bundleId, merchantId) {
    const sql = `
      SELECT COUNT(*) AS count
      FROM order_items oi
      JOIN orders o    ON oi.order_id = o.order_id
      JOIN employees e ON o.employee_id = e.employee_id
      WHERE oi.bundle_id = $1 AND e.merchant_id = $2
    `;
    const { rows } = await queryWithClient(sql, [bundleId, merchantId]);
    return parseInt(rows[0].count, 10);
  },

  async delete(bundleId, merchantId) {
    const { rows } = await queryWithClient(
      'DELETE FROM bundles WHERE bundle_id = $1 AND merchant_id = $2 RETURNING bundle_id, bundle_name',
      [bundleId, merchantId]
    );
    return rows[0] || null;
  },
};

module.exports = Bundle;
