const express = require('express');
const router = express.Router();
const catalogController = require('../controllers/catalogController');
const { authenticateBoth } = require('../middleware/authMiddleware');

// Products, services and bundles in one list. The salesman app builds an order
// from all three, so merging them server-side saves it three round-trips.
router.get('/', authenticateBoth, catalogController.list);

module.exports = router;
