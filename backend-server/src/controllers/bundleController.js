const { runInTransaction } = require('../config/db');
const Bundle = require('../models/Bundle');
const Inventory = require('../models/Inventory');
const Service = require('../models/Service');
const { parsePagination, paginatedResponse } = require('../utils/pagination');
const { buildOrderBy, TEXT } = require('../utils/sorting');
const { resolveBundlePrice, bundleStockLimit } = require('../utils/bundlePricing');
const { auditFromRequest, ACTIONS } = require('../utils/audit');

/**
 * What the contents come to at their own prices — the figure every pricing
 * mode starts from.
 */
const COMPONENT_TOTAL_SQL = `(SELECT COALESCE(SUM(COALESCE(inv.price, sv.price) * bc.quantity), 0)
       FROM bundle_components bc
       LEFT JOIN inventory inv ON bc.product_id = inv.product_id
       LEFT JOIN services  sv  ON bc.service_id = sv.service_id
       WHERE bc.bundle_id = bundles.bundle_id)`;

/**
 * The price a customer pays, mirroring resolveBundlePrice in
 * utils/bundlePricing.js. Kept in SQL only so the database can order by it;
 * the value sent to a client is still computed in JS, which is authoritative.
 * The two agree to the paisa, and ordering does not depend on the last one.
 */
const BUNDLE_PRICE_SQL = `
  CASE bundles.pricing_mode
    WHEN 'fixed_price'   THEN bundles.fixed_price
    WHEN 'discount_flat' THEN GREATEST(0, ${COMPONENT_TOTAL_SQL} - COALESCE(bundles.discount_flat, 0))
    ELSE ${COMPONENT_TOTAL_SQL} * (100 - COALESCE(bundles.discount_percent, 0)) / 100
  END`;

/**
 * How many of this bundle the parts on hand allow.
 *
 * Only product components limit it — labour never runs out — so a bundle made
 * purely of services yields NULL here, which NULLS LAST then files at the
 * bottom. That matches `stock_limit: null` meaning "not stock-limited", which
 * is emphatically not "none left".
 */
const BUNDLE_BUILDABLE_SQL = `
  (SELECT MIN(inv.quantity_available / bc.quantity)
   FROM bundle_components bc
   JOIN inventory inv ON bc.product_id = inv.product_id
   WHERE bc.bundle_id = bundles.bundle_id AND bc.item_kind = 'product')`;

const SORTABLE = {
  columns: {
    bundle_name: TEXT('bundle_name'),
    price: BUNDLE_PRICE_SQL,
    buildable: BUNDLE_BUILDABLE_SQL,
    last_updated: 'last_updated',
  },
  // Presented in category sections, so category leads the ordering whatever
  // the merchant sorts by — the chosen column then orders rows inside each
  // section. A section that is not contiguous cannot be rendered as one.
  groupBy: { key: 'category', expr: TEXT('category') },
  defaultKey: 'bundle_name',
  defaultDir: 'asc',
  tiebreaker: 'bundle_id',
};

/**
 * Attach contents, the resolved price and how many can be built.
 *
 * Price is computed rather than stored: component prices change, and a stored
 * bundle price would drift away from its contents silently. What the customer
 * paid is snapshotted onto the order line at sale time instead.
 */
function present(bundle, components) {
  const pricing = resolveBundlePrice(bundle, components);
  return {
    ...bundle,
    components,
    list_total: pricing.listTotal,
    price: pricing.price,
    savings: pricing.savings,
    // null = nothing in it is stock-limited (a labour-only bundle).
    stock_limit: bundleStockLimit(components),
  };
}

/**
 * Check that every component belongs to this merchant before it is written.
 * Without this a merchant could put another merchant's part in their bundle by
 * passing its id directly.
 */
async function validateComponents(components, merchantId) {
  if (!Array.isArray(components) || components.length === 0) {
    return { error: 'A bundle needs at least one product or service in it.' };
  }

  const seen = new Set();
  for (const c of components) {
    const key = `${c.kind}:${c.id}`;
    if (seen.has(key)) {
      return { error: 'The same item is listed twice. Use its quantity instead.' };
    }
    seen.add(key);

    if (c.kind === 'product') {
      const product = await Inventory.findById(c.id, merchantId);
      if (!product) return { error: 'One of the products could not be found.' };
    } else if (c.kind === 'service') {
      const service = await Service.findById(c.id, merchantId);
      if (!service) return { error: 'One of the services could not be found.' };
    } else {
      return { error: 'A bundle can only contain products and services.' };
    }
  }
  return { ok: true };
}

const bundleController = {
  // ─── CREATE (merchant) ───────────────────────────────────────────────
  async create(req, res) {
    try {
      const merchantId = req.merchantId;
      const { components = [] } = req.body;

      const check = await validateComponents(components, merchantId);
      if (check.error) return res.status(400).json({ error: check.error });

      const bundle = await runInTransaction(async (client) =>
        Bundle.create({ merchantId, ...req.body, components }, client)
      );

      const saved = await Bundle.componentsFor(bundle.bundle_id);
      res.status(201).json({ message: 'Bundle created.', bundle: present(bundle, saved) });
    } catch (err) {
      console.error('Create bundle error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── LIST (merchant + employee) ──────────────────────────────────────
  async list(req, res) {
    try {
      const { page, limit, search, isPaginated } = parsePagination(req.query);
      const activeOnly =
        req.authRole === 'employee' ? true : req.query.status === 'active';

      if (isPaginated) {
        const { orderBy, sortBy, sortDir } = buildOrderBy(req.query, SORTABLE);
        const result = await Bundle.findByMerchantPaginated(
          req.merchantId, page, limit, search, { activeOnly, orderBy }
        );
        const byBundle = await Bundle.componentsForMany(result.rows.map((b) => b.bundle_id));
        result.rows = result.rows.map((b) => present(b, byBundle[b.bundle_id] || []));
        return res.json({ ...paginatedResponse('bundles', result, page, limit), sortBy, sortDir });
      }

      const bundles = await Bundle.findByMerchant(req.merchantId, { activeOnly });
      const byBundle = await Bundle.componentsForMany(bundles.map((b) => b.bundle_id));
      res.json({ bundles: bundles.map((b) => present(b, byBundle[b.bundle_id] || [])) });
    } catch (err) {
      console.error('List bundles error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  async getById(req, res) {
    try {
      const bundle = await Bundle.findById(req.params.id, req.merchantId);
      if (!bundle) return res.status(404).json({ error: 'Bundle not found.' });
      const components = await Bundle.componentsFor(bundle.bundle_id);
      res.json({ bundle: present(bundle, components) });
    } catch (err) {
      console.error('Get bundle error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  async update(req, res) {
    try {
      const merchantId = req.merchantId;
      const bundleId = req.params.id;
      const { components } = req.body;

      const existing = await Bundle.findById(bundleId, merchantId);
      if (!existing) return res.status(404).json({ error: 'Bundle not found.' });

      // Omitting `components` leaves the contents alone; sending them replaces
      // the lot, so an empty array would strip the bundle bare.
      if (components !== undefined) {
        const check = await validateComponents(components, merchantId);
        if (check.error) return res.status(400).json({ error: check.error });
      }

      const bundle = await runInTransaction(async (client) => {
        const updated = await Bundle.update(bundleId, merchantId, req.body, client);
        if (components !== undefined) {
          await Bundle.replaceComponents(bundleId, components, client);
        }
        return updated;
      });

      const saved = await Bundle.componentsFor(bundleId);
      res.json({ message: 'Bundle updated.', bundle: present(bundle, saved) });
    } catch (err) {
      console.error('Update bundle error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  async setStatus(req, res) {
    try {
      const bundle = await Bundle.setActive(req.params.id, req.merchantId, req.body.isActive);
      if (!bundle) return res.status(404).json({ error: 'Bundle not found.' });
      const components = await Bundle.componentsFor(bundle.bundle_id);
      res.json({
        message: bundle.is_active ? 'Bundle restored.' : 'Bundle archived.',
        bundle: present(bundle, components),
      });
    } catch (err) {
      console.error('Set bundle status error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  async remove(req, res) {
    try {
      const bundleId = req.params.id;
      const merchantId = req.merchantId;

      const bundle = await Bundle.findById(bundleId, merchantId);
      if (!bundle) return res.status(404).json({ error: 'Bundle not found.' });

      const orders = await Bundle.orderCount(bundleId, merchantId);
      if (orders > 0) {
        return res.status(409).json({
          error: `This bundle appears on ${orders} order${orders === 1 ? '' : 's'} and cannot be deleted. Archive it instead.`,
          canArchive: true,
        });
      }

      const deleted = await Bundle.delete(bundleId, merchantId);

      await auditFromRequest(req, {
        action: ACTIONS.BUNDLE_DELETE,
        entityType: 'bundle',
        entityId: deleted.bundle_id,
        entityLabel: deleted.bundle_name,
      });

      res.json({ message: 'Bundle deleted.' });
    } catch (err) {
      console.error('Delete bundle error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },
};

module.exports = bundleController;
module.exports._present = present;
