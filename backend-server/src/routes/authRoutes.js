const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { enforceTimeRestriction } = require('../middleware/timeRestrictionMiddleware');
const { authenticateMerchant, authenticateEmployee, authenticateBoth } = require('../middleware/authMiddleware');
const { authLimiter } = require('../middleware/rateLimiter');
const validators = require('../middleware/validators');
const { COUNTRIES, DEFAULT_COUNTRY_CODE } = require('../utils/countries');

// GET /api/auth/countries — the countries a merchant may register under.
// Served so clients render the same list the server validates against.
router.get('/countries', (req, res) => {
  res.json({ countries: COUNTRIES, defaultCountryCode: DEFAULT_COUNTRY_CODE });
});

// POST /api/auth/merchant/register
router.post('/merchant/register', authLimiter, validators.registerMerchant, authController.registerMerchant);

// POST /api/auth/merchant/login
router.post('/merchant/login', authLimiter, validators.loginMerchant, authController.loginMerchant);

// POST /api/auth/employee/login
router.post('/employee/login', authLimiter, validators.loginEmployee, enforceTimeRestriction, authController.loginEmployee);

// POST /api/auth/employee/code — retrieve your own code (phone + password)
// Verifies a password, so it gets the same brute-force budget as login.
router.post('/employee/code', authLimiter, validators.getEmployeeCode, authController.getEmployeeCode);

// POST /api/auth/socket-token — short-lived token for the Socket.io handshake
router.post('/socket-token', authenticateBoth, authController.socketToken);

// PATCH /api/auth/merchant/password — merchant changes own password
// authLimiter as well as auth: these endpoints check `currentPassword`, so on
// the generic 200/15min budget a stolen session could brute-force it.
router.patch('/merchant/password', authLimiter, authenticateMerchant, validators.changePassword, authController.changeMerchantPassword);

// PATCH /api/auth/employee/password — employee changes own password
router.patch('/employee/password', authLimiter, authenticateEmployee, validators.changePassword, authController.changeEmployeePassword);

// PUT /api/auth/employee/profile — employee updates own name/phone (not region)
router.put('/employee/profile', authenticateEmployee, validators.updateEmployeeProfile, authController.updateEmployeeProfile);

module.exports = router;
