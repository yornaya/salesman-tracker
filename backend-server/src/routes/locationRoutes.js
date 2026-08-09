const express = require('express');
const router = express.Router();
const locationController = require('../controllers/locationController');
const { authenticateMerchant, authenticateEmployee, authenticateBoth } = require('../middleware/authMiddleware');
const { enforceTimeRestriction } = require('../middleware/timeRestrictionMiddleware');
const validators = require('../middleware/validators');

// POST /api/locations — report single location (employee)
// Time restriction ensures employees can only report during allowed hours
router.post('/', authenticateEmployee, enforceTimeRestriction, validators.reportLocation, locationController.reportLocation);

// POST /api/locations/batch — batch report (employee, offline sync)
router.post('/batch', authenticateEmployee, enforceTimeRestriction, validators.batchReportLocation, locationController.batchReport);

// PATCH /api/locations/tracking — salesman reports start/stop of a session
router.patch('/tracking', authenticateEmployee, validators.setTracking, locationController.setTracking);

// GET /api/locations/recent — get recent pings for merchant dashboard log
router.get('/recent', authenticateMerchant, locationController.getRecentPings);
router.get('/summary', authenticateMerchant, locationController.getPingSummary);
router.get('/geofence-events', authenticateMerchant, locationController.getGeofenceEvents);

// GET /api/locations/:employeeId — get history (merchant or employee)
router.get('/:employeeId', authenticateBoth, validators.getLocationHistory, locationController.getHistory);

module.exports = router;
