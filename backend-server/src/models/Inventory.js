const { queryWithClient } = require('../config/db');
const { queryPaginated } = require('../utils/pagination');
const { likeTerm } = require('../utils/likeTerm');

const Inventory = {
  /**
   * Create a new product.
   */
  async create({ merchantId, productName, category, quantityAvailable, price }) {
    const sql = `
      INSERT INTO inventory (merchant_id, product_name, category, quantity_available, price)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING product_id, merchant_id, product_name, category, quantity_available, price, last_updated
    `;
    const { rows } = await queryWithClient(sql, [merchantId, productName, category || null, quantityAvailable || 0, price]);
    return rows[0];
  },

  /**
   * Get all products for a merchant.
   */
  async findByMerchant(merchantId) {
    const { rows } = await queryWithClient(
      'SELECT * FROM inventory WHERE merchant_id = $1 ORDER BY product_name ASC',
      [merchantId]
    );
    return rows;
  },

  /**
   * Get paginated products for a merchant, with total count.
   * Supports optional search by product_name or category.
   * Returns { rows, total }.
   */
  async findByMerchantPaginated(merchantId, page = 1, limit = 10, search, { orderBy } = {}) {
    const conditions = ['merchant_id = $1'];
    const params = [merchantId];

    if (search && search.trim()) {
      conditions.push(`(product_name ILIKE $2 OR category ILIKE $2)`);
      params.push(likeTerm(search));
    }

    return queryPaginated({
      select: '*',
      from: 'inventory',
      conditions,
      params,
      orderBy: orderBy || 'LOWER(product_name) ASC, product_id',
      page,
      limit,
    });
  },

  /**
   * Find product by ID (with merchant validation).
   * @param {object} [client] - Optional pg client for transaction support
   */
  async findById(productId, merchantId, client) {
    const { rows } = await queryWithClient(
      'SELECT * FROM inventory WHERE product_id = $1 AND merchant_id = $2',
      [productId, merchantId],
      client
    );
    return rows[0] || null;
  },

  /**
   * Update product details.
   */
  async update(productId, merchantId, fields) {
    const setClauses = [];
    const params = [];
    let idx = 1;

    if (fields.productName !== undefined) {
      setClauses.push(`product_name = $${idx++}`);
      params.push(fields.productName);
    }
    if (fields.category !== undefined) {
      setClauses.push(`category = $${idx++}`);
      params.push(fields.category);
    }
    if (fields.quantityAvailable !== undefined) {
      setClauses.push(`quantity_available = $${idx++}`);
      params.push(fields.quantityAvailable);
    }
    if (fields.price !== undefined) {
      setClauses.push(`price = $${idx++}`);
      params.push(fields.price);
    }

    if (setClauses.length === 0) return null;

    setClauses.push(`last_updated = NOW()`);
    params.push(productId, merchantId);

    const sql = `
      UPDATE inventory SET ${setClauses.join(', ')}
      WHERE product_id = $${idx++} AND merchant_id = $${idx}
      RETURNING product_id, merchant_id, product_name, category, quantity_available, price, last_updated
    `;
    const { rows } = await queryWithClient(sql, params);
    return rows[0] || null;
  },

  /**
   * Delete a product.
   * Historical order_items are preserved: migration 005 made product_id
   * nullable, so the FK's ON DELETE SET NULL fires and the unit_price /
   * product_name snapshots on the row keep the order readable.
   * @param {object} [client] - Optional pg client for transaction support
   */
  async delete(productId, merchantId, client) {
    const { rows } = await queryWithClient(
      'DELETE FROM inventory WHERE product_id = $1 AND merchant_id = $2 RETURNING product_id, product_name',
      [productId, merchantId],
      client
    );
    // The row, not a boolean: callers need the name for the audit trail, and
    // `null` is just as falsy for the "did anything happen" check.
    return rows[0] || null;
  },

  /**
   * Atomically reduce stock. Throws if insufficient quantity.
   * @param {object} [client] - Optional pg client for transaction support
   */
  async deductStock(productId, merchantId, quantity, client) {
    const sql = `
      UPDATE inventory
      SET quantity_available = quantity_available - $1,
          last_updated = NOW()
      WHERE product_id = $2 AND merchant_id = $3 AND quantity_available >= $1
      RETURNING product_id, product_name, quantity_available, price
    `;
    const { rows } = await queryWithClient(sql, [quantity, productId, merchantId], client);
    if (rows.length === 0) {
      const product = await this.findById(productId, merchantId, client);
      if (!product) throw new Error('Product not found');
      throw new Error(`Insufficient stock for "${product.product_name}". Available: ${product.quantity_available}`);
    }
    return rows[0];
  },

  /**
   * Bundles that would lose a component if this product were deleted.
   * bundle_components cascades, so without this check deleting a part would
   * silently change what every bundle containing it is.
   */
  async bundlesContaining(productId, merchantId) {
    const sql = `
      SELECT b.bundle_id, b.bundle_name
      FROM bundle_components bc
      JOIN bundles b ON bc.bundle_id = b.bundle_id
      WHERE bc.product_id = $1 AND b.merchant_id = $2
      ORDER BY LOWER(b.bundle_name)
    `;
    const { rows } = await queryWithClient(sql, [productId, merchantId]);
    return rows;
  },

  /**
   * Atomically return stock to a product — the compensating action for
   * deductStock. Used when an order is cancelled or its items are replaced.
   *
   * A no-op if the product has since been deleted (product_id went NULL on the
   * order_item), which is why this doesn't throw on zero rows.
   * @param {object} [client] - Optional pg client for transaction support
   */
  async restoreStock(productId, merchantId, quantity, client) {
    if (!productId || !quantity) return null;
    const sql = `
      UPDATE inventory
      SET quantity_available = quantity_available + $1,
          last_updated = NOW()
      WHERE product_id = $2 AND merchant_id = $3
      RETURNING product_id, product_name, quantity_available, price
    `;
    const { rows } = await queryWithClient(sql, [quantity, productId, merchantId], client);
    return rows[0] || null;
  },
};

module.exports = Inventory;
