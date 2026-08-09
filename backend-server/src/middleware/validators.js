const { body, param, query, validationResult } = require('express-validator');
const { isSupportedCountry, COUNTRIES } = require('../utils/countries');
const { isBreached } = require('../utils/breachedPassword');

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
//
// 12, not 8. Length is the part of a password that actually resists guessing,
// and this account is a whole tenant's data. Deliberately no complexity rule
// to go with it: NIST 800-63B dropped mandatory symbols and mixed case years
// ago, because they push people toward predictable substitutions — "Password"
// becomes "P@ssw0rd!" — for almost no gain. The breach check below is what
// replaced them.
const MIN_PASSWORD_LENGTH = 12;

/**
 * Reject passwords that already appear in a public breach corpus.
 *
 * Attached to registration and to every password change. Shared here rather
 * than repeated so the two can't drift.
 */
const notBreached = (field) =>
  body(field).custom(async (value) => {
    const { breached, count } = await isBreached(value);
    if (breached) {
      throw new Error(
        `This password has appeared in ${count.toLocaleString('en-IN')} known data breaches. Please choose a different one.`
      );
    }
    return true;
  });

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
    .withMessage(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`)
    // bail() so a password that fails on length never costs an outbound
    // request, and the shorter, clearer message is the one returned.
    .bail(),
  notBreached('password'),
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

/**
 * The optional working area a salesman must stay inside.
 *
 * Sent whole or not at all: `null` clears the fence, omitting it leaves it
 * alone. The three parts are validated together because a centre without a
 * radius is a fence that can never fire.
 */
const geofenceRules = [
  body('geofence')
    .optional({ nullable: true })
    .custom((g) => {
      if (g === null) return true;
      if (typeof g !== 'object' || Array.isArray(g)) {
        throw new Error('Geofence must be a centre and a radius.');
      }
      const { latitude, longitude, radiusM } = g;
      if (latitude == null || longitude == null || radiusM == null) {
        throw new Error('Pick a centre on the map and set a radius.');
      }
      if (!(latitude >= -90 && latitude <= 90)) {
        throw new Error('Geofence latitude must be between -90 and 90.');
      }
      if (!(longitude >= -180 && longitude <= 180)) {
        throw new Error('Geofence longitude must be between -180 and 180.');
      }
      // Below ~50m a fence is inside GPS noise and would alert constantly;
      // above 200km it is not a working area.
      if (!Number.isInteger(radiusM) || radiusM < 50 || radiusM > 200000) {
        throw new Error('Geofence radius must be a whole number between 50 and 200000 metres.');
      }
      return true;
    }),
];

const createEmployee = [
  body('name')
    .trim().notEmpty().withMessage('Employee name is required.'),
  body('phoneNumber')
    .trim().notEmpty().withMessage('Phone number is required.'),
  body('assignedRegion')
    .optional({ values: 'falsy' })
    .trim(),
  ...geofenceRules,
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
  ...geofenceRules,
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

/**
 * Bounds on an order's shape.
 *
 * MAX_ORDER_LINES: every line is a round trip inside one open transaction, so
 * an unbounded list lets any signed-in salesman hold a write transaction open
 * for as long as they like. 200 is well past any real order and matches the
 * page size the pickers already fetch.
 *
 * MAX_LINE_QUANTITY: quantity is an INT column. With only a floor, 2147483647
 * was accepted and stored, and anything past it overflowed into a 500 instead
 * of a rejection.
 */
const MAX_ORDER_LINES = 200;
const MAX_LINE_QUANTITY = 100000;

/** A bundle is a kit, not a catalogue. */
const MAX_BUNDLE_COMPONENTS = 100;

// ─── Services ─────────────────────────────────────────────────────────

const createService = [
  body('serviceName')
    .trim().notEmpty().withMessage('Service name is required.'),
  body('price')
    .isFloat({ min: 0 }).withMessage('Price must be a positive number.'),
  // Indicative labour time. Optional, but zero minutes is not a duration.
  body('durationMinutes')
    .optional({ values: 'falsy' })
    .isInt({ min: 1 }).withMessage('Duration must be at least 1 minute.'),
  body('category').optional({ values: 'falsy' }).trim(),
  body('description')
    .optional({ values: 'falsy' }).trim()
    .isLength({ max: 1000 }).withMessage('Description cannot exceed 1000 characters.'),
  validate,
];

const updateService = [
  param('id').isUUID('all').withMessage('Invalid service ID.'),
  body('serviceName')
    .optional().trim().notEmpty().withMessage('Service name cannot be empty.'),
  body('price')
    .optional().isFloat({ min: 0 }).withMessage('Price must be a positive number.'),
  body('durationMinutes')
    .optional({ nullable: true, values: 'falsy' })
    .isInt({ min: 1 }).withMessage('Duration must be at least 1 minute.'),
  body('category').optional({ values: 'falsy' }).trim(),
  body('description')
    .optional({ values: 'falsy' }).trim()
    .isLength({ max: 1000 }).withMessage('Description cannot exceed 1000 characters.'),
  validate,
];

const setServiceStatus = [
  param('id').isUUID('all').withMessage('Invalid service ID.'),
  body('isActive').isBoolean().withMessage('isActive must be true or false.'),
  validate,
];

const serviceById = [
  param('id').isUUID('all').withMessage('Invalid service ID.'),
  validate,
];

// ─── Bundles ──────────────────────────────────────────────────────────

const PRICING_MODES = ['discount_percent', 'discount_flat', 'fixed_price'];

/**
 * The number belonging to the chosen mode must be present. The database
 * enforces this too, but a 400 naming the field beats a constraint violation.
 */
const pricingForMode = (optional) => [
  body('pricingMode')
    [optional ? 'optional' : 'exists']()
    .isIn(PRICING_MODES).withMessage('Pricing must be a percentage discount, a flat discount, or a fixed price.'),
  body('discountPercent')
    .if(body('pricingMode').equals('discount_percent'))
    .isFloat({ min: 0, max: 100 }).withMessage('Discount must be between 0 and 100 percent.'),
  body('discountFlat')
    .if(body('pricingMode').equals('discount_flat'))
    .isFloat({ min: 0 }).withMessage('Discount must be a positive amount.'),
  body('fixedPrice')
    .if(body('pricingMode').equals('fixed_price'))
    .isFloat({ min: 0 }).withMessage('Bundle price must be a positive amount.'),
];

const componentRules = [
  body('components')
    .isArray({ min: 1, max: MAX_BUNDLE_COMPONENTS })
    .withMessage(`A bundle needs between 1 and ${MAX_BUNDLE_COMPONENTS} products or services in it.`),
  body('components.*.kind')
    .isIn(['product', 'service']).withMessage('A bundle can only contain products and services.'),
  body('components.*.id')
    .isUUID('all').withMessage('Invalid item ID in the bundle.'),
  body('components.*.quantity')
    .optional().isInt({ min: 1, max: MAX_LINE_QUANTITY })
    .withMessage(`Each item needs a quantity between 1 and ${MAX_LINE_QUANTITY}.`),
];

const createBundle = [
  body('bundleName')
    .trim().notEmpty().withMessage('Bundle name is required.'),
  body('category').optional({ values: 'falsy' }).trim(),
  body('description')
    .optional({ values: 'falsy' }).trim()
    .isLength({ max: 1000 }).withMessage('Description cannot exceed 1000 characters.'),
  ...pricingForMode(false),
  ...componentRules,
  validate,
];

const updateBundle = [
  param('id').isUUID('all').withMessage('Invalid bundle ID.'),
  body('bundleName')
    .optional().trim().notEmpty().withMessage('Bundle name cannot be empty.'),
  body('category').optional({ values: 'falsy' }).trim(),
  body('description')
    .optional({ values: 'falsy' }).trim()
    .isLength({ max: 1000 }).withMessage('Description cannot exceed 1000 characters.'),
  ...pricingForMode(true),
  // Omitting components leaves the contents alone; sending them replaces all.
  body('components')
    .optional()
    .isArray({ min: 1, max: MAX_BUNDLE_COMPONENTS })
    .withMessage(`A bundle needs between 1 and ${MAX_BUNDLE_COMPONENTS} products or services in it.`),
  body('components.*.kind')
    .optional().isIn(['product', 'service']).withMessage('A bundle can only contain products and services.'),
  body('components.*.id')
    .optional().isUUID('all').withMessage('Invalid item ID in the bundle.'),
  body('components.*.quantity')
    .optional().isInt({ min: 1, max: MAX_LINE_QUANTITY })
    .withMessage(`Each item needs a quantity between 1 and ${MAX_LINE_QUANTITY}.`),
  validate,
];

const setBundleStatus = [
  param('id').isUUID('all').withMessage('Invalid bundle ID.'),
  body('isActive').isBoolean().withMessage('isActive must be true or false.'),
  validate,
];

const bundleById = [
  param('id').isUUID('all').withMessage('Invalid bundle ID.'),
  validate,
];

const placeOrder = [
  // Salesmen order against the merchant's vetted client book — they cannot
  // type client details of their own.
  body('clientId')
    .notEmpty().withMessage('Select a client for this order.')
    .isUUID('all').withMessage('Invalid client ID.'),
  body('items')
    .isArray({ min: 1, max: MAX_ORDER_LINES })
    .withMessage(`An order must have between 1 and ${MAX_ORDER_LINES} items.`),
  // A line is a product, a service or a bundle. `kind`/`id` is the current
  // shape; `productId` alone is the original product-only shape, still
  // accepted so an older app build keeps working.
  body('items.*.kind')
    .optional()
    .isIn(['product', 'service', 'bundle'])
    .withMessage('Each item must be a product, a service or a bundle.'),
  body('items.*')
    .custom((item) => {
      const id = item && (item.id || item.productId || item.serviceId || item.bundleId);
      if (!id) throw new Error('Every item must name a product, service or bundle.');
      return true;
    }),
  body('items.*.quantity')
    .isInt({ min: 1, max: MAX_LINE_QUANTITY })
    .withMessage(`Quantity must be between 1 and ${MAX_LINE_QUANTITY} for each item.`),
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
    .isArray({ min: 1, max: MAX_ORDER_LINES })
    .withMessage(`An order must have between 1 and ${MAX_ORDER_LINES} items.`),
  body('items.*.kind')
    .optional()
    .isIn(['product', 'service', 'bundle'])
    .withMessage('Each item must be a product, a service or a bundle.'),
  body('items.*')
    .optional()
    .custom((item) => {
      const id = item && (item.id || item.productId || item.serviceId || item.bundleId);
      if (!id) throw new Error('Every item must name a product, service or bundle.');
      return true;
    }),
  body('items.*.quantity')
    .optional().isInt({ min: 1, max: MAX_LINE_QUANTITY })
    .withMessage(`Quantity must be between 1 and ${MAX_LINE_QUANTITY} for each item.`),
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
    .withMessage(`New password must be at least ${MIN_PASSWORD_LENGTH} characters.`)
    .bail(),
  notBreached('newPassword'),
  validate,
];

const listAuditLog = [
  query('action')
    .optional({ values: 'falsy' })
    .isIn(Object.values(require('../models/AuditLog').ACTIONS))
    .withMessage('Unknown audit action.'),
  query('entityId')
    .optional({ values: 'falsy' })
    .isUUID('all').withMessage('Invalid entity ID.'),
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
  listAuditLog,
  getEmployeeById,
  // Catalogue
  createService,
  updateService,
  setServiceStatus,
  serviceById,
  createBundle,
  updateBundle,
  setBundleStatus,
  bundleById,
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
