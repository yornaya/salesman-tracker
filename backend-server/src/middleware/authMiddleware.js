const { verifyToken } = require('../utils/jwtHelper');
const Merchant = require('../models/Merchant');
const Employee = require('../models/Employee');

/**
 * Decode the request's bearer token, or send the appropriate 401.
 * Expired tokens get code TOKEN_EXPIRED so a client can tell "sign in again"
 * apart from "this token was tampered with".
 * @returns {object|null} the decoded payload, or null if a response was sent
 */
function decodeOrReject(req, res) {
  const token = extractToken(req);
  if (!token) {
    res.status(401).json({ error: 'Access denied. No token provided.', code: 'NO_TOKEN' });
    return null;
  }

  const { payload, expired } = verifyToken(token);
  if (!payload) {
    res.status(401).json(
      expired
        ? { error: 'Your session has expired. Please sign in again.', code: 'TOKEN_EXPIRED' }
        : { error: 'Invalid token.', code: 'TOKEN_INVALID' }
    );
    return null;
  }

  return payload;
}

/**
 * Load the merchant behind a decoded token and attach it to the request.
 * @returns {Promise<boolean>} whether the request may continue
 */
async function attachMerchant(req, res, merchantId) {
  const merchant = await Merchant.findById(merchantId);
  if (!merchant) {
    res.status(401).json({ error: 'Merchant account not found.', code: 'ACCOUNT_NOT_FOUND' });
    return false;
  }

  req.merchant = merchant;
  req.merchantId = merchant.merchant_id;
  req.authRole = 'merchant';
  return true;
}

/**
 * Load the employee behind a decoded token and attach it to the request.
 * @returns {Promise<boolean>} whether the request may continue
 */
async function attachEmployee(req, res, employeeId) {
  const employee = await Employee.findById(employeeId);
  if (!employee) {
    res.status(401).json({ error: 'Employee account not found.', code: 'ACCOUNT_NOT_FOUND' });
    return false;
  }
  if (employee.status !== 'active') {
    res.status(403).json({ error: 'Account is not active. Contact your merchant.', code: 'ACCOUNT_SUSPENDED' });
    return false;
  }

  req.employee = employee;
  req.employeeId = employee.employee_id;
  req.merchantId = employee.merchant_id;
  req.authRole = 'employee';
  return true;
}

/**
 * Middleware: require a valid JWT for merchant users.
 * Sets req.merchant with the authenticated merchant data.
 */
async function authenticateMerchant(req, res, next) {
  const decoded = decodeOrReject(req, res);
  if (!decoded) return;

  if (decoded.role !== 'merchant') {
    return res.status(401).json({ error: 'Invalid token role.', code: 'TOKEN_INVALID' });
  }

  if (await attachMerchant(req, res, decoded.id)) next();
}

/**
 * Middleware: require a valid JWT for employee (salesman) users.
 * Sets req.employee with the authenticated employee data.
 */
async function authenticateEmployee(req, res, next) {
  const decoded = decodeOrReject(req, res);
  if (!decoded) return;

  if (decoded.role !== 'employee') {
    return res.status(401).json({ error: 'Invalid token role.', code: 'TOKEN_INVALID' });
  }

  if (await attachEmployee(req, res, decoded.id)) next();
}

/**
 * Middleware: allow both merchants and employees.
 * Sets req.authRole to 'merchant' or 'employee'.
 */
async function authenticateBoth(req, res, next) {
  const decoded = decodeOrReject(req, res);
  if (!decoded) return;

  if (decoded.role === 'merchant') {
    if (await attachMerchant(req, res, decoded.id)) next();
    return;
  }

  if (decoded.role === 'employee') {
    if (await attachEmployee(req, res, decoded.id)) next();
    return;
  }

  res.status(401).json({ error: 'Invalid token role.', code: 'TOKEN_INVALID' });
}

/**
 * Extract Bearer token from Authorization header.
 */
function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.split(' ')[1];
}

module.exports = { authenticateMerchant, authenticateEmployee, authenticateBoth };
