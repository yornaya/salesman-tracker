const express = require('express');
const router = express.Router();
const serviceController = require('../controllers/serviceController');
const { authenticateMerchant, authenticateBoth } = require('../middleware/authMiddleware');
const validators = require('../middleware/validators');

// Salesmen read the service list to quote from it; only the merchant defines it.
router.get('/', authenticateBoth, serviceController.list);
router.get('/:id', authenticateBoth, validators.serviceById, serviceController.getById);

router.post('/', authenticateMerchant, validators.createService, serviceController.create);
router.put('/:id', authenticateMerchant, validators.updateService, serviceController.update);
router.patch('/:id/status', authenticateMerchant, validators.setServiceStatus, serviceController.setStatus);
router.delete('/:id', authenticateMerchant, validators.serviceById, serviceController.remove);

module.exports = router;
