const Employee = require('../models/Employee');

/**
 * Current wall-clock time in an IANA timezone, as "HH:MM:SS".
 *
 * The old implementation used `new Date().getHours()`, i.e. the *container's*
 * clock — UTC under Docker — so an 08:00 IST restriction actually gated at
 * 13:30 IST. merchants.timezone (migration 007) carries the merchant's zone.
 */
function localTimeString(timezone) {
  const format = (tz) => new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date());

  try {
    return format(timezone || 'UTC');
  } catch {
    // Unknown zone stored in the DB — fall back to UTC rather than 500.
    console.warn(`Unknown merchant timezone "${timezone}", falling back to UTC.`);
    return format('UTC');
  }
}

/**
 * Middleware: check that the current time is past the merchant's configured
 * login_start_time. This runs SERVER-SIDE so it cannot be bypassed by the client.
 *
 * Supports two modes:
 * 1. After authentication: uses req.employeeId (set by authMiddleware)
 * 2. During login flow: looks up the employee by phoneNumber (+ employeeCode
 *    when the number belongs to more than one merchant)
 */
async function enforceTimeRestriction(req, res, next) {
  try {
    let employee;
    const employeeId = req.employeeId || req.body.employeeId;

    if (employeeId) {
      employee = await Employee.findById(employeeId);
    } else if (req.body.employeeCode) {
      employee = await Employee.findByCode(String(req.body.employeeCode).trim().toUpperCase());
    } else if (req.body.phoneNumber) {
      const matches = await Employee.findAllByPhone(req.body.phoneNumber);
      // Unknown or ambiguous — let the login controller produce the right error.
      if (matches.length !== 1) return next();
      employee = matches[0];
    } else {
      return res.status(400).json({
        error: 'Employee identification is required. Provide employeeId or phoneNumber.',
      });
    }

    if (!employee) {
      // Login flow: don't confirm or deny the account's existence here.
      if (!employeeId || !req.employeeId) return next();
      return res.status(404).json({ error: 'Employee not found.' });
    }

    const currentTime = localTimeString(employee.timezone);

    if (currentTime < employee.login_start_time) {
      return res.status(403).json({
        error: `Login not allowed before ${employee.login_start_time}. Your merchant has restricted login times.`,
        loginStartTime: employee.login_start_time,
      });
    }

    next();
  } catch (err) {
    console.error('Time restriction error:', err.message);
    res.status(500).json({ error: 'Internal server error.' });
  }
}

module.exports = { enforceTimeRestriction, localTimeString };
