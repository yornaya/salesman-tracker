const express = require('express');
const router = express.Router();
const orderController = require('../controllers/orderController');
const { authenticateMerchant, authenticateEmployee, authenticateBoth } = require('../middleware/authMiddleware');
const validators = require('../middleware/validators');

// ─── Employee routes ───────────────────────────────────────────────────
router.post('/', authenticateEmployee, validators.placeOrder, orderController.placeOrder);
router.get('/my-orders', authenticateEmployee, orderController.listForEmployee);
router.get('/my-stats', authenticateEmployee, orderController.getStats);

// ─── Merchant routes ───────────────────────────────────────────────────
router.get('/', authenticateMerchant, orderController.listForMerchant);
router.get('/stats', authenticateMerchant, orderController.getMerchantStats);
router.patch('/:id/status', authenticateMerchant, validators.updateOrderStatus, orderController.updateStatus);

// ─── Merchant-only: edit order details (pending/confirmed only) ────────
router.put('/:id', authenticateMerchant, validators.updateOrder, orderController.updateOrder);

// ─── Merchant-only: delete order (delivered/cancelled only) ─────────────
router.delete('/:id', authenticateMerchant, validators.deleteOrder, orderController.deleteOrder);

// ─── Shared (merchant + employee) ──────────────────────────────────────
router.get('/:id', authenticateBoth, validators.getOrderById, orderController.getById);

module.exports = router;
