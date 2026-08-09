const Inventory = require('../models/Inventory');
const { parsePagination, paginatedResponse } = require('../utils/pagination');
const { buildOrderBy, TEXT } = require('../utils/sorting');
const { auditFromRequest, ACTIONS } = require('../utils/audit');

/** Columns the product table may be sorted by, keyed as the UI names them. */
const SORTABLE = {
  columns: {
    product_name: TEXT('product_name'),
    stock: 'quantity_available',
    price: 'price',
    last_updated: 'last_updated',
  },
  // Products are always presented in category sections, so category leads the
  // ordering whatever the merchant sorts by — price, stock and last-updated
  // then order rows *inside* each section rather than across the whole table.
  groupBy: { key: 'category', expr: TEXT('category') },
  defaultKey: 'product_name',
  defaultDir: 'asc',
  tiebreaker: 'product_id',
};

const inventoryController = {
  // ─── CREATE PRODUCT (merchant only) ──────────────────────────────────
  async create(req, res) {
    try {
      const { productName, category, quantityAvailable, price } = req.body;

      const product = await Inventory.create({
        merchantId: req.merchantId,
        productName,
        category,
        quantityAvailable,
        price,
      });

      res.status(201).json({ message: 'Product created.', product });
    } catch (err) {
      console.error('Create product error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── LIST PRODUCTS (merchant + employee) ─────────────────────────────
  async list(req, res) {
    try {
      const merchantId = req.merchantId;
      const { page, limit, search, isPaginated } = parsePagination(req.query);

      // If pagination params provided, use paginated query
      if (isPaginated) {
        const { orderBy, sortBy, sortDir } = buildOrderBy(req.query, SORTABLE);
        const result = await Inventory.findByMerchantPaginated(
          merchantId, page, limit, search, { orderBy }
        );
        // Echo the sort actually applied, so a rejected key doesn't leave the
        // table's arrow pointing at a column it isn't ordered by.
        return res.json({ ...paginatedResponse('products', result, page, limit), sortBy, sortDir });
      }

      // Default: return all (backward compat for Android app)
      const products = await Inventory.findByMerchant(merchantId);
      res.json({ products });
    } catch (err) {
      console.error('List inventory error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── GET SINGLE PRODUCT ──────────────────────────────────────────────
  async getById(req, res) {
    try {
      const product = await Inventory.findById(req.params.id, req.merchantId);
      if (!product) return res.status(404).json({ error: 'Product not found.' });
      res.json({ product });
    } catch (err) {
      console.error('Get product error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── UPDATE PRODUCT (merchant only) ──────────────────────────────────
  async update(req, res) {
    try {
      const { productName, category, quantityAvailable, price } = req.body;
      const product = await Inventory.update(req.params.id, req.merchantId, {
        productName,
        category,
        quantityAvailable,
        price,
      });
      if (!product) return res.status(404).json({ error: 'Product not found.' });
      res.json({ message: 'Product updated.', product });
    } catch (err) {
      console.error('Update product error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── DELETE PRODUCT (merchant only) ──────────────────────────────────
  async remove(req, res) {
    try {
      // A part inside a bundle cannot just vanish — the bundle would quietly
      // become a different bundle. Name the offenders rather than failing on a
      // foreign key or, worse, cascading the component away.
      const bundles = await Inventory.bundlesContaining(req.params.id, req.merchantId);
      if (bundles.length > 0) {
        return res.status(409).json({
          error: `This product is part of ${bundles.length} bundle${bundles.length === 1 ? '' : 's'}. Remove it from them first.`,
          bundles: bundles.map((b) => b.bundle_name),
        });
      }

      const deleted = await Inventory.delete(req.params.id, req.merchantId);
      if (!deleted) return res.status(404).json({ error: 'Product not found.' });

      await auditFromRequest(req, {
        action: ACTIONS.PRODUCT_DELETE,
        entityType: 'product',
        entityId: deleted.product_id,
        entityLabel: deleted.product_name,
      });

      res.json({ message: 'Product deleted.' });
    } catch (err) {
      console.error('Delete product error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },
};

module.exports = inventoryController;
