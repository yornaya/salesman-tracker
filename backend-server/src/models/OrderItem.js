const { queryWithClient } = require('../config/db');

const OrderItem = {
  /**
   * Create an order item entry.
   * product_name is snapshotted alongside unit_price so the line stays readable
   * if the product is later deleted (product_id then goes NULL — migration 005).
   * @param {object}   params
   * @param {object}   [client] - Optional pg client for transaction support
   */
  async create({ orderId, productId, quantity, unitPrice, productName }, client) {
    const sql = `
      INSERT INTO order_items (order_id, product_id, quantity, unit_price, product_name)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING order_item_id, order_id, product_id, quantity, unit_price, product_name
    `;
    const { rows } = await queryWithClient(
      sql,
      [orderId, productId, quantity, unitPrice, productName || null],
      client
    );
    return rows[0];
  },

  /**
   * Get all items for a given order — prefers the live product name and falls
   * back to the snapshot taken when the order was placed.
   * @param {object} [client] - Optional pg client for transaction support
   */
  async findByOrder(orderId, client) {
    const sql = `
      SELECT oi.*, COALESCE(inv.product_name, oi.product_name) AS product_name, inv.category
      FROM order_items oi
      LEFT JOIN inventory inv ON oi.product_id = inv.product_id
      WHERE oi.order_id = $1
    `;
    const { rows } = await queryWithClient(sql, [orderId], client);
    return rows;
  },

  /**
   * Delete all items for a given order.
   * @param {object} [client] - Optional pg client for transaction support
   */
  async deleteByOrder(orderId, client) {
    await queryWithClient('DELETE FROM order_items WHERE order_id = $1', [orderId], client);
  },

  /**
   * Get order items for multiple orders (batch).
   */
  async findByOrders(orderIds) {
    if (!orderIds.length) return {};

    const placeholders = orderIds.map((_, i) => `$${i + 1}`).join(',');
    const sql = `
      SELECT oi.*, COALESCE(inv.product_name, oi.product_name) AS product_name, inv.category
      FROM order_items oi
      LEFT JOIN inventory inv ON oi.product_id = inv.product_id
      WHERE oi.order_id IN (${placeholders})
    `;
    const { rows } = await queryWithClient(sql, orderIds);

    // Group by order_id
    const grouped = {};
    for (const row of rows) {
      const oid = row.order_id;
      if (!grouped[oid]) grouped[oid] = [];
      grouped[oid].push(row);
    }
    return grouped;
  },
};

module.exports = OrderItem;
