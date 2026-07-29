const Inventory = require('../models/Inventory');
const { parsePagination, paginatedResponse } = require('../utils/pagination');
const { buildOrderBy, TEXT } = require('../utils/sorting');

/** Columns the product table may be sorted by, keyed as the UI names them. */
const SORTABLE = {
  columns: {
    product_name: TEXT('product_name'),
    // "Group by category" is category-then-name: the rows arrive contiguous,
    // so the page can draw a heading each time the category changes.
    category: { expr: TEXT('category'), then: `${TEXT('product_name')} ASC` },
    stock: 'quantity_available',
    price: 'price',
    last_updated: 'last_updated',
  },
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
      const deleted = await Inventory.delete(req.params.id, req.merchantId);
      if (!deleted) return res.status(404).json({ error: 'Product not found.' });
      res.json({ message: 'Product deleted.' });
    } catch (err) {
      console.error('Delete product error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },
};

module.exports = inventoryController;
