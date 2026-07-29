const express = require('express');
const router = express.Router();
const inventoryController = require('../controllers/inventoryController');
const { authenticateMerchant, authenticateBoth } = require('../middleware/authMiddleware');
const validators = require('../middleware/validators');

// ─── Merchant-only routes ─────────────────────────────────────────────
router.post('/', authenticateMerchant, validators.createProduct, inventoryController.create);
router.put('/:id', authenticateMerchant, validators.updateProduct, inventoryController.update);
router.delete('/:id', authenticateMerchant, validators.deleteProduct, inventoryController.remove);

// ─── Shared routes (merchant + employee) ───────────────────────────────
router.get('/', authenticateBoth, inventoryController.list);
router.get('/:id', authenticateBoth, validators.getProductById, inventoryController.getById);

module.exports = router;
