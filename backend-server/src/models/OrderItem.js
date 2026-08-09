const { queryWithClient } = require('../config/db');

const RETURNING = `
  order_item_id, order_id, item_kind, product_id, service_id, bundle_id,
  quantity, unit_price, list_price, item_name
`;

/**
 * An order line names exactly one of a product, a service or a bundle.
 *
 * item_name and unit_price are snapshotted at sale time, so a line stays
 * readable and correctly priced after the catalogue moves on — the id column
 * goes NULL if the item is deleted (migrations 005 and 012), and the snapshot
 * is then all that is left of it.
 */
const OrderItem = {
  async create({ orderId, itemKind = 'product', productId, serviceId, bundleId,
                 quantity, unitPrice, listPrice, itemName }, client) {
    const sql = `
      INSERT INTO order_items (
        order_id, item_kind, product_id, service_id, bundle_id,
        quantity, unit_price, list_price, item_name
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING ${RETURNING}
    `;
    const { rows } = await queryWithClient(
      sql,
      [
        orderId, itemKind, productId || null, serviceId || null, bundleId || null,
        quantity, unitPrice, listPrice ?? unitPrice, itemName || null,
      ],
      client
    );
    return rows[0];
  },

  /** Record what a bundle line contained at the moment it was sold. */
  async createComponents(orderItemId, components = [], client) {
    for (const c of components) {
      await queryWithClient(
        `INSERT INTO order_item_components
           (order_item_id, item_kind, product_id, service_id, item_name, quantity, unit_price)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          orderItemId, c.itemKind, c.productId || null, c.serviceId || null,
          c.itemName, c.quantity, c.unitPrice,
        ],
        client
      );
    }
  },

  /**
   * The live name is preferred over the snapshot, so a renamed part reads
   * correctly on old orders; the snapshot carries lines whose item is gone.
   */
  async findByOrder(orderId, client) {
    const sql = `
      SELECT oi.*,
             COALESCE(inv.product_name, sv.service_name, bn.bundle_name, oi.item_name) AS item_name,
             COALESCE(inv.category, sv.category, bn.category) AS category
      FROM order_items oi
      LEFT JOIN inventory inv ON oi.product_id = inv.product_id
      LEFT JOIN services  sv  ON oi.service_id = sv.service_id
      LEFT JOIN bundles   bn  ON oi.bundle_id  = bn.bundle_id
      WHERE oi.order_id = $1
      ORDER BY oi.order_item_id
    `;
    const { rows } = await queryWithClient(sql, [orderId], client);
    return this.attachComponents(rows, client);
  },

  async deleteByOrder(orderId, client) {
    // order_item_components cascade from order_items.
    await queryWithClient('DELETE FROM order_items WHERE order_id = $1', [orderId], client);
  },

  async findByOrders(orderIds) {
    if (!orderIds.length) return {};

    const sql = `
      SELECT oi.*,
             COALESCE(inv.product_name, sv.service_name, bn.bundle_name, oi.item_name) AS item_name,
             COALESCE(inv.category, sv.category, bn.category) AS category
      FROM order_items oi
      LEFT JOIN inventory inv ON oi.product_id = inv.product_id
      LEFT JOIN services  sv  ON oi.service_id = sv.service_id
      LEFT JOIN bundles   bn  ON oi.bundle_id  = bn.bundle_id
      WHERE oi.order_id = ANY($1)
      ORDER BY oi.order_item_id
    `;
    const { rows } = await queryWithClient(sql, [orderIds]);
    const withComponents = await this.attachComponents(rows);

    const grouped = {};
    for (const row of withComponents) {
      (grouped[row.order_id] ||= []).push(row);
    }
    return grouped;
  },

  /** Bundle lines carry their contents; other kinds get an empty list. */
  async attachComponents(items, client) {
    const bundleItemIds = items
      .filter((i) => i.item_kind === 'bundle')
      .map((i) => i.order_item_id);

    if (bundleItemIds.length === 0) {
      return items.map((i) => ({ ...i, components: [] }));
    }

    const byItem = await this.componentsForItems(bundleItemIds, client);
    return items.map((i) => ({ ...i, components: byItem[i.order_item_id] || [] }));
  },

  async componentsForItems(orderItemIds, client) {
    if (!orderItemIds.length) return {};
    const { rows } = await queryWithClient(
      `SELECT * FROM order_item_components
       WHERE order_item_id = ANY($1)
       ORDER BY item_kind, item_name`,
      [orderItemIds],
      client
    );

    const grouped = {};
    for (const row of rows) {
      (grouped[row.order_item_id] ||= []).push(row);
    }
    return grouped;
  },
};

module.exports = OrderItem;
