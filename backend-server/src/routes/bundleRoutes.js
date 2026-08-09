const express = require('express');
const router = express.Router();
const bundleController = require('../controllers/bundleController');
const { authenticateMerchant, authenticateBoth } = require('../middleware/authMiddleware');
const validators = require('../middleware/validators');

router.get('/', authenticateBoth, bundleController.list);
router.get('/:id', authenticateBoth, validators.bundleById, bundleController.getById);

router.post('/', authenticateMerchant, validators.createBundle, bundleController.create);
router.put('/:id', authenticateMerchant, validators.updateBundle, bundleController.update);
router.patch('/:id/status', authenticateMerchant, validators.setBundleStatus, bundleController.setStatus);
router.delete('/:id', authenticateMerchant, validators.bundleById, bundleController.remove);

module.exports = router;
