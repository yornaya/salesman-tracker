const { runInTransaction } = require('../config/db');
const Order = require('../models/Order');
const OrderItem = require('../models/OrderItem');
const Inventory = require('../models/Inventory');
const Client = require('../models/Client');
const { parsePagination, paginatedResponse } = require('../utils/pagination');
const { buildOrderBy, TEXT } = require('../utils/sorting');
const { resolveLine, stockToRestore, OrderLineError } = require('../utils/orderLines');
const { auditFromRequest, ACTIONS } = require('../utils/audit');

/**
 * Sortable order columns. `items` and `total` live in order_items, so they are
 * correlated subqueries — the alternative, a GROUP BY, would change the shape
 * of the count query that shares this FROM clause.
 */
const SORTABLE = {
  columns: {
    client: TEXT('c.business_name'),
    salesman: TEXT('e.name'),
    items: '(SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.order_id)',
    total: `(SELECT COALESCE(SUM(oi.unit_price * oi.quantity), 0)
             FROM order_items oi WHERE oi.order_id = o.order_id)`,
    status: TEXT('o.status'),
    created_at: 'o.created_at',
  },
  defaultKey: 'created_at',
  defaultDir: 'desc',
  tiebreaker: 'o.order_id',
};

/**
 * Return whatever an order's lines are holding to stock. Called when an order
 * is cancelled or when its item list is being replaced.
 *
 * The three kinds give back different things: a product line gives back
 * itself, a service line gives back nothing, and a bundle line gives back each
 * of the components it consumed. stockToRestore works that out; items whose
 * product has since been deleted carry product_id = NULL and are skipped by
 * Inventory.restoreStock.
 */
async function restoreItemStock(items, merchantId, client) {
  const componentsByItem = await OrderItem.componentsForItems(
    items.filter((i) => i.item_kind === 'bundle').map((i) => i.order_item_id),
    client
  );

  for (const move of stockToRestore(items, componentsByItem)) {
    await Inventory.restoreStock(move.productId, merchantId, move.quantity, client);
  }
}

/**
 * Price and reserve one requested line, then write it down.
 * Shared by placing an order and by replacing an order's items.
 */
async function writeOrderLine(orderId, raw, merchantId, client) {
  const line = await resolveLine(raw, merchantId, client);

  for (const move of line.stockMoves) {
    await Inventory.deductStock(move.productId, merchantId, move.quantity, client);
  }

  const orderItem = await OrderItem.create({ orderId, ...line }, client);

  if (line.components) {
    await OrderItem.createComponents(orderItem.order_item_id, line.components, client);
  }

  return { ...orderItem, components: line.components || [] };
}

const orderController = {
  // ─── PLACE ORDER (employee) ──────────────────────────────────────────
  async placeOrder(req, res) {
    try {
      const { clientId, items, remarks } = req.body;
      const employeeId = req.employeeId;
      const merchantId = req.merchantId;

      // Salesmen may only order against their merchant's vetted client book.
      // Scoping the lookup by merchantId is what stops one merchant's salesman
      // naming another merchant's client.
      const clientRecord = await Client.findById(clientId, merchantId);
      if (!clientRecord) {
        return res.status(404).json({ error: 'Client not found.' });
      }
      if (!clientRecord.is_active) {
        return res.status(400).json({
          error: 'This client has been archived and cannot receive new orders.',
        });
      }

      const result = await runInTransaction(async (client) => {
        const order = await Order.create(
          { employeeId, clientId, status: 'pending', remarks },
          client
        );

        const orderItems = [];
        for (const item of items) {
          orderItems.push(await writeOrderLine(order.order_id, item, merchantId, client));
        }

        return { order, items: orderItems };
      });

      res.status(201).json({
        message: 'Order placed successfully.',
        order: {
          ...result.order,
          client_name: clientRecord.business_name,
          client_contact: clientRecord.phone_number,
          client_address: clientRecord.address,
          items: result.items,
        },
      });
    } catch (err) {
      console.error('Place order error:', err.message);

      // A rejected line already carries the right status and a message naming
      // the item, so it is passed straight through.
      if (err instanceof OrderLineError) {
        return res.status(err.status).json({ error: err.message });
      }
      if (err.message.includes('Insufficient stock')) {
        return res.status(400).json({ error: err.message });
      }
      if (err.message.includes('Product not found')) {
        return res.status(400).json({ error: 'One or more products could not be found.' });
      }
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── LIST ORDERS (merchant) ──────────────────────────────────────────
  async listForMerchant(req, res) {
    try {
      const { page, limit, search, isPaginated } = parsePagination(req.query);
      const status = req.query.status || undefined;

      if (isPaginated || status) {
        const { orderBy, sortBy, sortDir } = buildOrderBy(req.query, SORTABLE);
        const result = await Order.findByMerchantPaginated(
          req.merchantId,
          page,
          limit,
          status,
          search,
          { orderBy }
        );

        // Fetch items for the returned orders only
        const orderIds = result.rows.map((o) => o.order_id);
        const itemsByOrder = orderIds.length > 0 ? await OrderItem.findByOrders(orderIds) : {};

        result.rows = result.rows.map((order) => ({
          ...order,
          items: itemsByOrder[order.order_id] || [],
        }));

        return res.json({ ...paginatedResponse('orders', result, page, limit), sortBy, sortDir });
      }

      // Default: return all (backward compat)
      const orders = await Order.findByMerchant(req.merchantId);
      const orderIds = orders.map((o) => o.order_id);
      const itemsByOrder = await OrderItem.findByOrders(orderIds);

      const enriched = orders.map((order) => ({
        ...order,
        items: itemsByOrder[order.order_id] || [],
      }));

      res.json({ orders: enriched });
    } catch (err) {
      console.error('List orders error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── ORDER COUNTS (merchant dashboard) ───────────────────────────────
  async getMerchantStats(req, res) {
    try {
      const counts = await Order.countByMerchant(req.merchantId);
      res.json(counts);
    } catch (err) {
      console.error('Merchant order stats error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── LIST ORDERS (employee) ──────────────────────────────────────────
  async listForEmployee(req, res) {
    try {
      const search = req.query.search || '';
      const orders = await Order.findByEmployee(req.employeeId, search);
      const orderIds = orders.map((o) => o.order_id);
      const itemsByOrder = await OrderItem.findByOrders(orderIds);

      const enriched = orders.map((order) => ({
        ...order,
        items: itemsByOrder[order.order_id] || [],
      }));

      res.json({ orders: enriched });
    } catch (err) {
      console.error('List employee orders error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── GET ORDER DETAILS (scoped to caller) ────────────────────────────
  async getById(req, res) {
    try {
      const scope = {};
      if (req.authRole === 'merchant') {
        scope.merchantId = req.merchantId;
      } else if (req.authRole === 'employee') {
        scope.employeeId = req.employeeId;
      }

      const order = await Order.findById(req.params.id, scope);
      if (!order) return res.status(404).json({ error: 'Order not found.' });

      const [items, statusHistory] = await Promise.all([
        OrderItem.findByOrder(order.order_id),
        Order.getStatusHistory(order.order_id),
      ]);

      res.json({ order: { ...order, items, statusHistory } });
    } catch (err) {
      console.error('Get order error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── ORDER STATS (employee) ──────────────────────────────────────────
  async getStats(req, res) {
    try {
      const stats = await Order.getStats(req.employeeId);
      res.json({
        today: parseInt(stats.today_count, 10) || 0,
        week: parseInt(stats.week_count, 10) || 0,
        month: parseInt(stats.month_count, 10) || 0,
        todayValue: parseFloat(stats.today_value) || 0,
        weekValue: parseFloat(stats.week_value) || 0,
        monthValue: parseFloat(stats.month_value) || 0,
      });
    } catch (err) {
      console.error('Order stats error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── UPDATE ORDER STATUS (merchant only, scoped) ─────────────────────
  // Cancelling restores the reserved stock, in the same transaction as the
  // status change. `cancelled` is a terminal state, so this happens once.
  async updateStatus(req, res) {
    try {
      const { status } = req.body;
      const merchantId = req.merchantId;
      const orderId = req.params.id;

      const result = await runInTransaction(async (client) => {
        const current = await Order.findByIdForUpdate(orderId, merchantId, client);
        if (!current) return { error: 'not-found' };

        if (current.status === status) {
          return { error: 'no-op', from: current.status };
        }
        if (!Order.canTransition(current.status, status)) {
          return { error: 'illegal-transition', from: current.status };
        }

        if (status === 'cancelled') {
          const items = await OrderItem.findByOrder(orderId, client);
          await restoreItemStock(items, merchantId, client);
        }

        const order = await Order.updateStatus(orderId, status, merchantId, client);
        await Order.logStatusChange(orderId, current.status, status, 'merchant', client);

        return { order };
      });

      if (result.error === 'not-found') {
        return res.status(404).json({ error: 'Order not found.' });
      }
      if (result.error === 'no-op') {
        return res.status(400).json({ error: `Order is already ${status}.` });
      }
      if (result.error === 'illegal-transition') {
        const allowed = Order.STATUS_TRANSITIONS[result.from] || [];
        return res.status(400).json({
          error: allowed.length
            ? `Cannot change status from ${result.from} to ${status}. Allowed: ${allowed.join(', ')}.`
            : `Orders that are ${result.from} cannot change status.`,
        });
      }

      res.json({ message: 'Order status updated.', order: result.order });
    } catch (err) {
      console.error('Update order status error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── UPDATE ORDER (merchant only, pending/confirmed only, scoped) ────
  // Client details and the item list are changed in ONE transaction: if a
  // product lookup fails, nothing at all is written.
  async updateOrder(req, res) {
    try {
      const { clientId, items, remarks } = req.body;
      const merchantId = req.merchantId;
      const orderId = req.params.id;

      // Reassigning the order to a different client — must be one of ours.
      if (clientId) {
        const clientRecord = await Client.findById(clientId, merchantId);
        if (!clientRecord) {
          return res.status(404).json({ error: 'Client not found.' });
        }
      }

      const result = await runInTransaction(async (client) => {
        const current = await Order.findByIdForUpdate(orderId, merchantId, client);
        if (!current || !['pending', 'confirmed'].includes(current.status)) {
          return { error: 'not-editable' };
        }

        let order = await Order.updateOrder(
          orderId,
          { clientId, remarks },
          merchantId,
          client
        ) || current;

        if (!items) {
          return { order };
        }

        // Replacing the item list: give back everything the old items reserved,
        // then reserve for the new ones. An insufficient-stock throw rolls the
        // whole thing back, old items included.
        const oldItems = await OrderItem.findByOrder(orderId, client);
        await restoreItemStock(oldItems, merchantId, client);
        await OrderItem.deleteByOrder(orderId, client);

        const newItems = [];
        for (const item of items) {
          newItems.push(await writeOrderLine(orderId, item, merchantId, client));
        }

        order = await Order.touch(orderId, client) || order;
        order.items = newItems;
        return { order };
      });

      if (result.error === 'not-editable') {
        return res.status(400).json({
          error: 'Order not found or cannot be edited (only pending/confirmed orders can be edited).',
        });
      }

      res.json({ message: 'Order updated.', order: result.order });
    } catch (err) {
      console.error('Update order error:', err.message);
      if (err instanceof OrderLineError) {
        return res.status(err.status).json({ error: err.message });
      }
      if (err.message.includes('Insufficient stock')) {
        return res.status(400).json({ error: err.message });
      }
      if (err.message.includes('Product not found')) {
        return res.status(400).json({ error: 'One or more products could not be found.' });
      }
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── DELETE ORDER (merchant only, delivered/cancelled only, scoped) ──
  // No stock adjustment here on purpose: `delivered` legitimately consumed the
  // stock, and `cancelled` already returned it in updateStatus.
  async deleteOrder(req, res) {
    try {
      const deleted = await Order.delete(req.params.id, req.merchantId);
      if (!deleted) {
        return res.status(400).json({
          error: 'Order not found or cannot be deleted (only delivered/cancelled orders can be deleted).',
        });
      }
      await auditFromRequest(req, {
        action: ACTIONS.ORDER_DELETE,
        entityType: 'order',
        entityId: req.params.id,
      });

      res.json({ message: 'Order deleted.' });
    } catch (err) {
      console.error('Delete order error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },
};

module.exports = orderController;
