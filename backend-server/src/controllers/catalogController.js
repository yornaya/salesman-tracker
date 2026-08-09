const Inventory = require('../models/Inventory');
const Service = require('../models/Service');
const Bundle = require('../models/Bundle');
const { resolveBundlePrice, bundleStockLimit } = require('../utils/bundlePricing');

/**
 * Everything sellable, in one shape.
 *
 * The salesman app builds one order from parts, labour and bundles, so it gets
 * one list rather than three round-trips it would immediately have to merge.
 * Every entry carries the same fields, so the app can render and price a line
 * without branching on kind — except for stock, which genuinely differs.
 */
const catalogController = {
  async list(req, res) {
    try {
      const merchantId = req.merchantId;
      // A salesman sees only what is currently on offer. A merchant previewing
      // the catalogue can ask for everything.
      const activeOnly = req.authRole === 'employee' ? true : req.query.status !== 'all';

      const [products, services, bundles] = await Promise.all([
        Inventory.findByMerchant(merchantId),
        Service.findByMerchant(merchantId, { activeOnly }),
        Bundle.findByMerchant(merchantId, { activeOnly }),
      ]);

      const componentsByBundle = await Bundle.componentsForMany(bundles.map((b) => b.bundle_id));

      const items = [
        ...products.map((p) => ({
          kind: 'product',
          id: p.product_id,
          name: p.product_name,
          category: p.category,
          description: null,
          price: parseFloat(p.price).toFixed(2),
          list_total: parseFloat(p.price).toFixed(2),
          savings: '0.00',
          // Parts are the only thing that can run out.
          stock: p.quantity_available,
          duration_minutes: null,
          components: null,
        })),

        ...services.map((s) => ({
          kind: 'service',
          id: s.service_id,
          name: s.service_name,
          category: s.category,
          description: s.description,
          price: parseFloat(s.price).toFixed(2),
          list_total: parseFloat(s.price).toFixed(2),
          savings: '0.00',
          // Labour never runs out; null means "not stock-tracked", which the
          // app must not confuse with zero.
          stock: null,
          duration_minutes: s.duration_minutes,
          components: null,
        })),

        ...bundles.map((b) => {
          const components = componentsByBundle[b.bundle_id] || [];
          const pricing = resolveBundlePrice(b, components);
          return {
            kind: 'bundle',
            id: b.bundle_id,
            name: b.bundle_name,
            category: b.category,
            description: b.description,
            price: pricing.price,
            list_total: pricing.listTotal,
            savings: pricing.savings,
            // How many can be built from the parts on hand.
            stock: bundleStockLimit(components),
            duration_minutes: null,
            components: components.map((c) => ({
              kind: c.item_kind,
              id: c.product_id || c.service_id,
              name: c.item_name,
              quantity: c.quantity,
              unit_price: c.unit_price === null ? null : parseFloat(c.unit_price).toFixed(2),
            })),
          };
        }),
      ];

      // Category first, then name inside it — the same order the merchant
      // site shows, so the app can draw a heading wherever the category
      // changes without sorting anything itself.
      //
      // Uncategorised sorts last rather than first: an empty string would
      // otherwise lead the list, putting the least descriptive group at the
      // top of the screen.
      const byCategory = (a, b) => {
        const ca = (a.category || '').trim();
        const cb = (b.category || '').trim();
        if (!ca !== !cb) return ca ? -1 : 1;
        const byCat = ca.localeCompare(cb, undefined, { sensitivity: 'base' });
        if (byCat !== 0) return byCat;
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      };
      items.sort(byCategory);

      res.json({
        items,
        counts: { products: products.length, services: services.length, bundles: bundles.length },
      });
    } catch (err) {
      console.error('List catalog error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },
};

module.exports = catalogController;
