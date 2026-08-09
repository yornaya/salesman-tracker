const express = require('express');
const router = express.Router();
const auditController = require('../controllers/auditController');
const { authenticateMerchant } = require('../middleware/authMiddleware');
const validators = require('../middleware/validators');

// Merchants only. A salesman has no business reading the record of what was
// done to their account.
router.use(authenticateMerchant);

// GET /api/audit — this merchant's trail, newest first
router.get('/', validators.listAuditLog, auditController.list);

// GET /api/audit/actions — the vocabulary, for a filter dropdown
router.get('/actions', auditController.actions);

module.exports = router;
