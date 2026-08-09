const Inventory = require('../models/Inventory');
const Service = require('../models/Service');
const Bundle = require('../models/Bundle');
const { resolveBundlePrice } = require('./bundlePricing');

/**
 * Turning a requested order line into something that can be written down.
 *
 * The three kinds differ in exactly two ways — what they cost and what stock
 * they consume — so resolving a line answers both, and nothing else has to
 * branch on kind afterwards.
 *
 * Nothing here mutates: a line reports the stock it *would* consume, and the
 * caller applies those moves inside its transaction. That keeps pricing
 * testable without a database write, and keeps every deduction for an order in
 * one place where a failure rolls the whole order back.
 */

/**
 * Accepts both the current shape ({ kind, id, quantity }) and the original
 * product-only shape ({ productId, quantity }), so an older app build keeps
 * working against a newer server.
 */
function normaliseLine(raw) {
  const kind = raw.kind || 'product';
  const id = raw.id || raw.productId || raw.serviceId || raw.bundleId;
  const quantity = parseInt(raw.quantity, 10) || 0;
  return { kind, id, quantity };
}

class OrderLineError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * @returns {{
 *   itemKind, productId, serviceId, bundleId,
 *   itemName, unitPrice, listPrice, quantity,
 *   stockMoves: Array<{productId, quantity}>,
 *   components: Array|null
 * }}
 */
async function resolveLine(raw, merchantId, client) {
  const { kind, id, quantity } = normaliseLine(raw);

  if (!id) throw new OrderLineError('Every order line must name an item.');
  if (quantity < 1) throw new OrderLineError('Every order line needs a quantity of at least 1.');

  if (kind === 'product') {
    const product = await Inventory.findById(id, merchantId, client);
    if (!product) throw new OrderLineError('One or more products could not be found.', 404);

    const price = parseFloat(product.price).toFixed(2);
    return {
      itemKind: 'product',
      productId: product.product_id,
      serviceId: null,
      bundleId: null,
      itemName: product.product_name,
      unitPrice: price,
      listPrice: price,
      quantity,
      stockMoves: [{ productId: product.product_id, quantity }],
      components: null,
    };
  }

  if (kind === 'service') {
    const service = await Service.findById(id, merchantId, client);
    if (!service) throw new OrderLineError('One or more services could not be found.', 404);
    if (!service.is_active) {
      throw new OrderLineError(`"${service.service_name}" is no longer offered and cannot be ordered.`);
    }

    const price = parseFloat(service.price).toFixed(2);
    return {
      itemKind: 'service',
      productId: null,
      serviceId: service.service_id,
      bundleId: null,
      itemName: service.service_name,
      unitPrice: price,
      listPrice: price,
      quantity,
      // Labour consumes no stock — this is the whole reason services exist
      // separately from zero-quantity products.
      stockMoves: [],
      components: null,
    };
  }

  if (kind === 'bundle') {
    const bundle = await Bundle.findById(id, merchantId, client);
    if (!bundle) throw new OrderLineError('One or more bundles could not be found.', 404);
    if (!bundle.is_active) {
      throw new OrderLineError(`"${bundle.bundle_name}" is no longer offered and cannot be ordered.`);
    }

    const components = await Bundle.componentsFor(bundle.bundle_id, client);
    if (components.length === 0) {
      throw new OrderLineError(`"${bundle.bundle_name}" has nothing in it and cannot be ordered.`);
    }

    // An archived service inside a bundle would otherwise be sold silently.
    const dead = components.find((c) => c.item_kind === 'service' && !c.component_active);
    if (dead) {
      throw new OrderLineError(
        `"${bundle.bundle_name}" contains "${dead.item_name}", which is no longer offered.`
      );
    }

    const pricing = resolveBundlePrice(bundle, components);

    return {
      itemKind: 'bundle',
      productId: null,
      serviceId: null,
      bundleId: bundle.bundle_id,
      itemName: bundle.bundle_name,
      unitPrice: pricing.price,
      // The contents at their own prices, so the saving survives on the order
      // even after the bundle is re-priced later.
      listPrice: pricing.listTotal,
      quantity,
      // Ordering two of a bundle consumes two of everything in it.
      stockMoves: components
        .filter((c) => c.item_kind === 'product')
        .map((c) => ({ productId: c.product_id, quantity: c.quantity * quantity })),
      // Snapshotted so the order still says what was in the bundle after its
      // contents are edited.
      components: components.map((c) => ({
        itemKind: c.item_kind,
        productId: c.product_id,
        serviceId: c.service_id,
        itemName: c.item_name,
        quantity: c.quantity,
        unitPrice: parseFloat(c.unit_price || 0).toFixed(2),
      })),
    };
  }

  throw new OrderLineError('An order line must be a product, a service or a bundle.');
}

/**
 * The stock a set of saved order lines is holding, for giving back on cancel
 * or when an order's items are replaced.
 *
 * Mirrors resolveLine's stockMoves: products give back themselves, services
 * give back nothing, bundles give back each component product.
 */
function stockToRestore(items, componentsByItem = {}) {
  const moves = [];
  for (const item of items) {
    const kind = item.item_kind || 'product';

    if (kind === 'product') {
      if (item.product_id) moves.push({ productId: item.product_id, quantity: item.quantity });
    } else if (kind === 'bundle') {
      for (const c of componentsByItem[item.order_item_id] || []) {
        // A component whose product was deleted has product_id NULL; there is
        // nothing left to credit it to.
        if (c.item_kind === 'product' && c.product_id) {
          moves.push({ productId: c.product_id, quantity: c.quantity * item.quantity });
        }
      }
    }
    // services: nothing to restore
  }
  return moves;
}

module.exports = { resolveLine, stockToRestore, normaliseLine, OrderLineError };
