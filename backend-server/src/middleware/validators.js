const { body, param, query, validationResult } = require('express-validator');
const { isSupportedCountry, COUNTRIES } = require('../utils/countries');

const SUPPORTED_COUNTRY_CODES = COUNTRIES.map((c) => c.code).join(', ');

/**
 * Middleware that checks express-validator results and returns 400
 * with a formatted error message if validation failed.
 */
function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const firstError = errors.array()[0];
    return res.status(400).json({
      error: firstError.msg,
    });
  }
  next();
}

// ─── Auth ─────────────────────────────────────────────────────────────

// Single source of truth for the password rule — the web and mobile clients
// mirror this value so they can't disagree with the server.
const MIN_PASSWORD_LENGTH = 8;

/**
 * Reject anything Intl doesn't recognise as an IANA timezone, so
 * timeRestrictionMiddleware never has to guess.
 */
function isValidTimezone(value) {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const registerMerchant = [
  body('businessName')
    .trim().notEmpty().withMessage('Business name is required.'),
  body('email')
    .trim().isEmail().withMessage('A valid email is required.'),
  body('password')
    .isLength({ min: MIN_PASSWORD_LENGTH })
    .withMessage(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`),
  body('loginStartTime')
    .optional({ values: 'falsy' })
    .matches(/^\d{2}:\d{2}$/).withMessage('loginStartTime must be in HH:MM format.'),
  body('timezone')
    .optional({ values: 'falsy' })
    .trim().custom(isValidTimezone).withMessage('timezone must be a valid IANA timezone (e.g. Asia/Kolkata).'),
  // Determines the dial code applied to every phone number under this merchant.
  body('countryCode')
    .optional({ values: 'falsy' })
    .trim().toUpperCase()
    .custom(isSupportedCountry)
    .withMessage(`countryCode must be one of: ${SUPPORTED_COUNTRY_CODES}.`),
  validate,
];

const loginMerchant = [
  body('email')
    .trim().isEmail().withMessage('A valid email is required.'),
  body('password')
    .notEmpty().withMessage('Password is required.'),
  validate,
];

const loginEmployee = [
  body('phoneNumber')
    .trim().notEmpty().withMessage('Phone number is required.'),
  body('password')
    .notEmpty().withMessage('Password is required.'),
  // Only needed when the same number is registered with several merchants.
  body('employeeCode')
    .optional({ values: 'falsy' }).trim(),
  validate,
];

// Looking up your own employee code requires proving you own the account.
const getEmployeeCode = [
  body('phoneNumber')
    .trim().notEmpty().withMessage('Phone number is required.'),
  body('password')
    .notEmpty().withMessage('Password is required.'),
  validate,
];

// ─── Employees ────────────────────────────────────────────────────────

const createEmployee = [
  body('name')
    .trim().notEmpty().withMessage('Employee name is required.'),
  body('phoneNumber')
    .trim().notEmpty().withMessage('Phone number is required.'),
  body('assignedRegion')
    .optional({ values: 'falsy' })
    .trim(),
  validate,
];

const updateEmployeeStatus = [
  param('id').isUUID('all').withMessage('Invalid employee ID.'),
  body('status')
    .isIn(['active', 'suspended']).withMessage('Status must be: active or suspended.'),
  validate,
];

// ─── Inventory ────────────────────────────────────────────────────────

const createProduct = [
  body('productName')
    .trim().notEmpty().withMessage('Product name is required.'),
  body('price')
    .isFloat({ min: 0 }).withMessage('Price must be a positive number.'),
  body('quantityAvailable')
    .optional({ values: 'falsy' })
    .isInt({ min: 0 }).withMessage('Quantity must be a non-negative integer.'),
  body('category')
    .optional({ values: 'falsy' })
    .trim(),
  validate,
];

const updateProduct = [
  param('id').isUUID('all').withMessage('Invalid product ID.'),
  body('productName')
    .optional().trim().notEmpty().withMessage('Product name cannot be empty.'),
  body('price')
    .optional().isFloat({ min: 0 }).withMessage('Price must be a positive number.'),
  body('quantityAvailable')
    .optional().isInt({ min: 0 }).withMessage('Quantity must be a non-negative integer.'),
  body('category')
    .optional({ values: 'falsy' }).trim(),
  validate,
];

const deleteProduct = [
  param('id').isUUID('all').withMessage('Invalid product ID.'),
  validate,
];

const deleteEmployee = [
  param('id').isUUID('all').withMessage('Invalid employee ID.'),
  validate,
];

const updateEmployee = [
  param('id').isUUID('all').withMessage('Invalid employee ID.'),
  body('name')
    .optional().trim().notEmpty().withMessage('Employee name cannot be empty.'),
  body('phoneNumber')
    .optional().trim().notEmpty().withMessage('Phone number cannot be empty.'),
  body('assignedRegion')
    .optional({ values: 'falsy' }).trim(),
  validate,
];

// ─── Clients ──────────────────────────────────────────────────────────

// Fields arrive as multipart/form-data alongside the image, so numbers reach
// the validator as strings — isFloat/toFloat handle the conversion.
const clientLocation = [
  body('latitude')
    .notEmpty().withMessage('Pick the location on the map.')
    .isFloat({ min: -90, max: 90 }).withMessage('Latitude must be between -90 and 90.')
    .toFloat(),
  body('longitude')
    .notEmpty().withMessage('Pick the location on the map.')
    .isFloat({ min: -180, max: 180 }).withMessage('Longitude must be between -180 and 180.')
    .toFloat(),
];

const createClient = [
  body('businessName')
    .trim().notEmpty().withMessage('Business name is required.')
    .isLength({ max: 255 }).withMessage('Business name is too long.'),
  body('phoneNumber')
    .trim().notEmpty().withMessage('Phone number is required.'),
  ...clientLocation,
  body('address')
    .optional({ values: 'falsy' })
    .trim().isLength({ max: 500 }).withMessage('Address is too long.'),
  validate,
];

const updateClient = [
  param('id').isUUID('all').withMessage('Invalid client ID.'),
  body('businessName')
    .optional().trim().notEmpty().withMessage('Business name cannot be empty.')
    .isLength({ max: 255 }).withMessage('Business name is too long.'),
  body('phoneNumber')
    .optional().trim().notEmpty().withMessage('Phone number cannot be empty.'),
  body('latitude')
    .optional().isFloat({ min: -90, max: 90 }).withMessage('Latitude must be between -90 and 90.')
    .toFloat(),
  body('longitude')
    .optional().isFloat({ min: -180, max: 180 }).withMessage('Longitude must be between -180 and 180.')
    .toFloat(),
  body('address')
    .optional({ values: 'falsy' })
    .trim().isLength({ max: 500 }).withMessage('Address is too long.'),
  validate,
];

const setClientStatus = [
  param('id').isUUID('all').withMessage('Invalid client ID.'),
  body('isActive')
    .isBoolean().withMessage('isActive must be true or false.')
    .toBoolean(),
  validate,
];

const clientById = [
  param('id').isUUID('all').withMessage('Invalid client ID.'),
  validate,
];

// ─── Orders ───────────────────────────────────────────────────────────

/** Long enough for a real note, short enough to keep list payloads sane. */
const MAX_REMARKS = 500;

const placeOrder = [
  // Salesmen order against the merchant's vetted client book — they cannot
  // type client details of their own.
  body('clientId')
    .notEmpty().withMessage('Select a client for this order.')
    .isUUID('all').withMessage('Invalid client ID.'),
  body('items')
    .isArray({ min: 1 }).withMessage('At least one item is required.'),
  body('items.*.productId')
    .trim().notEmpty().withMessage('Product ID is required for each item.'),
  body('items.*.quantity')
    .isInt({ min: 1 }).withMessage('Quantity must be at least 1 for each item.'),
  // Optional note from the salesman. Bounded so a runaway paste cannot bloat
  // every order list response that carries it.
  body('remarks')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: MAX_REMARKS }).withMessage(`Remarks cannot exceed ${MAX_REMARKS} characters.`),
  validate,
];

const updateOrderStatus = [
  param('id').isUUID('all').withMessage('Invalid order ID.'),
  body('status')
    .isIn(['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'])
    .withMessage('Status must be: pending, confirmed, shipped, delivered, or cancelled.'),
  validate,
];

const updateOrder = [
  param('id').isUUID('all').withMessage('Invalid order ID.'),
  body('clientId')
    .optional().isUUID('all').withMessage('Invalid client ID.'),
  // Omit `items` to leave the item list untouched. Sending it replaces the
  // list wholesale, so an empty array would silently strip the order bare.
  body('items')
    .optional()
    .isArray({ min: 1 }).withMessage('Items must be a non-empty array.'),
  body('items.*.productId')
    .optional().trim().notEmpty().withMessage('Product ID is required for each item.'),
  body('items.*.quantity')
    .optional().isInt({ min: 1 }).withMessage('Quantity must be at least 1 for each item.'),
  body('remarks')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: MAX_REMARKS }).withMessage(`Remarks cannot exceed ${MAX_REMARKS} characters.`),
  validate,
];

const deleteOrder = [
  param('id').isUUID('all').withMessage('Invalid order ID.'),
  validate,
];

// ─── Locations ────────────────────────────────────────────────────────

const reportLocation = [
  body('latitude')
    .isFloat({ min: -90, max: 90 }).withMessage('Latitude must be between -90 and 90.'),
  body('longitude')
    .isFloat({ min: -180, max: 180 }).withMessage('Longitude must be between -180 and 180.'),
  validate,
];

const batchReportLocation = [
  body('locations')
    .isArray({ min: 1, max: 200 }).withMessage('Locations array must have between 1 and 200 entries.'),
  body('locations.*.latitude')
    .isFloat({ min: -90, max: 90 }).withMessage('Each latitude must be between -90 and 90.'),
  body('locations.*.longitude')
    .isFloat({ min: -180, max: 180 }).withMessage('Each longitude must be between -180 and 180.'),
  validate,
];

const setTracking = [
  body('isTracking')
    .isBoolean().withMessage('isTracking must be true or false.')
    .toBoolean(),
  validate,
];

// ─── Read-only param UUID validators ──────────────────────────────

const changePassword = [
  body('currentPassword')
    .notEmpty().withMessage('Current password is required.'),
  body('newPassword')
    .isLength({ min: MIN_PASSWORD_LENGTH })
    .withMessage(`New password must be at least ${MIN_PASSWORD_LENGTH} characters.`),
  validate,
];

const resetEmployeePassword = [
  param('id').isUUID('all').withMessage('Invalid employee ID.'),
  validate,
];

const getEmployeeById = [
  param('id').isUUID('all').withMessage('Invalid employee ID.'),
  validate,
];

const getProductById = [
  param('id').isUUID('all').withMessage('Invalid product ID.'),
  validate,
];

const getOrderById = [
  param('id').isUUID('all').withMessage('Invalid order ID.'),
  validate,
];

// `from`/`to` are interpolated into a `timestamp >= $n` comparison, so a
// malformed value used to reach Postgres and come back as a logged 500.
const getLocationHistory = [
  param('employeeId').isUUID('all').withMessage('Invalid employee ID.'),
  query('from')
    .optional({ values: 'falsy' })
    .isISO8601().withMessage('`from` must be an ISO-8601 date (e.g. 2026-07-26 or 2026-07-26T08:00:00Z).'),
  query('to')
    .optional({ values: 'falsy' })
    .isISO8601().withMessage('`to` must be an ISO-8601 date (e.g. 2026-07-26 or 2026-07-26T08:00:00Z).'),
  query('limit')
    .optional({ values: 'falsy' })
    .isInt({ min: 1, max: 1000 }).withMessage('`limit` must be between 1 and 1000.'),
  query('offset')
    .optional({ values: 'falsy' })
    .isInt({ min: 0 }).withMessage('`offset` must be a non-negative integer.'),
  validate,
];

const updateEmployeeProfile = [
  body('name')
    .optional().trim().notEmpty().withMessage('Name cannot be empty.'),
  body('phoneNumber')
    .optional().trim().notEmpty().withMessage('Phone number cannot be empty.'),
  validate,
];

module.exports = {
  validate,
  MIN_PASSWORD_LENGTH,
  // Auth
  registerMerchant,
  loginMerchant,
  loginEmployee,
  getEmployeeCode,
  changePassword,
  // Clients
  createClient,
  updateClient,
  setClientStatus,
  clientById,
  // Employees
  createEmployee,
  updateEmployee,
  updateEmployeeStatus,
  deleteEmployee,
  resetEmployeePassword,
  getEmployeeById,
  // Inventory
  createProduct,
  updateProduct,
  deleteProduct,
  getProductById,
  // Orders
  placeOrder,
  updateOrderStatus,
  updateOrder,
  deleteOrder,
  getOrderById,
  // Locations
  reportLocation,
  batchReportLocation,
  setTracking,
  getLocationHistory,
  // Profile
  updateEmployeeProfile,
};
