const Merchant = require('../models/Merchant');
const Employee = require('../models/Employee');
const { hashPassword, comparePassword } = require('../utils/hashPassword');
const { generateToken, generateSocketToken } = require('../utils/jwtHelper');
const { lockState, nextFailureState, describeWait } = require('../utils/loginThrottle');
const { getCountry, DEFAULT_COUNTRY_CODE } = require('../utils/countries');
const { toE164 } = require('../utils/phoneNumber');

const INVALID_EMPLOYEE_CREDENTIALS = 'Invalid phone number, employee code, or password.';

/**
 * Resolve the single employee a login attempt refers to.
 *
 * One person can work for two merchants (phone numbers are only unique per
 * merchant since migration 006), so when a phone matches several accounts the
 * caller must supply their employee_code to disambiguate.
 *
 * @returns {Promise<{ employee: object|null, ambiguous: boolean }>}
 */
async function resolveLoginEmployee(phoneNumber, employeeCode) {
  if (employeeCode) {
    const employee = await Employee.findByCode(employeeCode.trim().toUpperCase());
    // The code must belong to the phone number that was typed in.
    if (!employee || employee.phone_number !== phoneNumber) {
      return { employee: null, ambiguous: false };
    }
    return { employee, ambiguous: false };
  }

  const matches = await Employee.findAllByPhone(phoneNumber);
  if (matches.length === 0) return { employee: null, ambiguous: false };
  if (matches.length > 1) return { employee: null, ambiguous: true };
  return { employee: matches[0], ambiguous: false };
}

const authController = {
  // ─── MERCHANT REGISTER ───────────────────────────────────────────────
  async registerMerchant(req, res) {
    try {
      const { businessName, email, password, loginStartTime, timezone, countryCode } = req.body;

      const existing = await Merchant.findByEmail(email);
      if (existing) {
        return res.status(409).json({ error: 'A merchant with this email already exists.' });
      }

      // The dial code is derived server-side from the chosen country — never
      // taken from the client, so it can't drift from the country on record.
      const country = getCountry(countryCode || DEFAULT_COUNTRY_CODE);

      const passwordHash = await hashPassword(password);
      const merchant = await Merchant.create({
        businessName,
        email,
        passwordHash,
        loginStartTime,
        timezone,
        countryCode: country.code,
        dialCode: country.dialCode,
      });

      const token = generateToken({
        id: merchant.merchant_id,
        role: 'merchant',
        tokenVersion: merchant.token_version,
      });

      res.status(201).json({
        message: 'Merchant account created successfully.',
        token,
        merchant: {
          id: merchant.merchant_id,
          businessName: merchant.business_name,
          email: merchant.email,
          loginStartTime: merchant.login_start_time,
          timezone: merchant.timezone,
          countryCode: merchant.country_code,
          dialCode: merchant.dial_code,
        },
      });
    } catch (err) {
      console.error('Register merchant error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── SOCKET TOKEN ────────────────────────────────────────────────────
  /**
   * A one-minute token that can open a Socket.io connection and nothing else.
   *
   * The dashboard's real token lives in an httpOnly cookie that page scripts
   * cannot read. A Socket.io handshake needs a token in JavaScript, so this is
   * what the page asks for — narrow enough that having it is close to
   * worthless, and expired long before anyone could reuse it.
   */
  async socketToken(req, res) {
    try {
      const account = req.authRole === 'merchant' ? req.merchant : req.employee;
      const token = generateSocketToken({
        id: req.authRole === 'merchant' ? req.merchantId : req.employeeId,
        role: req.authRole,
        tokenVersion: account?.token_version,
      });

      res.json({ token });
    } catch (err) {
      console.error('Socket token error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── MERCHANT LOGIN ──────────────────────────────────────────────────
  async loginMerchant(req, res) {
    try {
      const { email, password } = req.body;

      const merchant = await Merchant.findByEmail(email);
      if (!merchant) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      // Checked before the password is compared: once an account is in
      // backoff, there is nothing to learn from another guess, and skipping
      // bcrypt is also what keeps a flood of attempts from costing real work.
      const lock = lockState(merchant);
      if (lock.locked) {
        return res.status(429).json({
          error: `Too many failed attempts. Try again in ${describeWait(lock.retryAfterMs)}.`,
          code: 'ACCOUNT_THROTTLED',
        });
      }

      const valid = await comparePassword(password, merchant.password_hash);
      if (!valid) {
        const next = nextFailureState(merchant);
        await Merchant.recordFailedLogin(merchant.merchant_id, next.attempts, next.lockedUntil);
        // Same message as an unknown address: which of the two it was is not
        // the client's business.
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      await Merchant.clearLoginFailures(merchant.merchant_id);

      const token = generateToken({
        id: merchant.merchant_id,
        role: 'merchant',
        tokenVersion: merchant.token_version,
      });

      res.json({
        message: 'Login successful.',
        token,
        merchant: {
          id: merchant.merchant_id,
          businessName: merchant.business_name,
          email: merchant.email,
          loginStartTime: merchant.login_start_time,
          timezone: merchant.timezone,
          countryCode: merchant.country_code,
          dialCode: merchant.dial_code,
        },
      });
    } catch (err) {
      console.error('Login merchant error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── EMPLOYEE LOGIN ──────────────────────────────────────────────────
  // The password is always verified BEFORE the account status is revealed, so
  // an attacker can't learn which numbers are registered-and-suspended.
  async loginEmployee(req, res) {
    try {
      const { phoneNumber, password, employeeCode } = req.body;

      const { employee, ambiguous } = await resolveLoginEmployee(phoneNumber, employeeCode);

      if (ambiguous) {
        return res.status(409).json({
          error: 'This phone number is registered with more than one business. Enter your employee code to continue.',
          requiresEmployeeCode: true,
        });
      }

      if (!employee) {
        return res.status(401).json({ error: INVALID_EMPLOYEE_CREDENTIALS });
      }

      // Before the password comparison, as on the merchant path: nothing is
      // learned from another guess while the account is in backoff, and the
      // bcrypt work is skipped along with it.
      const lock = lockState(employee);
      if (lock.locked) {
        return res.status(429).json({
          error: `Too many failed attempts. Try again in ${describeWait(lock.retryAfterMs)}.`,
          code: 'ACCOUNT_THROTTLED',
        });
      }

      const valid = await comparePassword(password, employee.password_hash);
      if (!valid) {
        const next = nextFailureState(employee);
        await Employee.recordFailedLogin(employee.employee_id, next.attempts, next.lockedUntil);
        return res.status(401).json({ error: INVALID_EMPLOYEE_CREDENTIALS });
      }

      await Employee.clearLoginFailures(employee.employee_id);

      if (employee.status !== 'active') {
        return res.status(403).json({ error: 'Account is not active. Contact your merchant.' });
      }

      const token = generateToken({
        id: employee.employee_id,
        role: 'employee',
        tokenVersion: employee.token_version,
      });

      res.json({
        message: 'Login successful.',
        token,
        employee: {
          id: employee.employee_id,
          name: employee.name,
          phoneNumber: employee.phone_number,
          employeeCode: employee.employee_code,
          assignedRegion: employee.assigned_region,
          countryCode: employee.country_code,
          dialCode: employee.dial_code,
        },
      });
    } catch (err) {
      console.error('Login employee error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── GET EMPLOYEE CODE ───────────────────────────────────────────────
  // Requires the account password. The old unauthenticated GET returned the
  // real code for registered numbers and null otherwise — an account-existence
  // oracle, and now also a leak of the code that disambiguates login.
  async getEmployeeCode(req, res) {
    try {
      const { phoneNumber, password } = req.body;

      const matches = await Employee.findAllByPhone(phoneNumber);

      for (const employee of matches) {
        // eslint-disable-next-line no-await-in-loop -- at most a handful of rows
        if (await comparePassword(password, employee.password_hash)) {
          return res.json({ employeeCode: employee.employee_code });
        }
      }

      res.status(401).json({ error: 'Invalid phone number or password.' });
    } catch (err) {
      console.error('Get employee code error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── CHANGE MERCHANT PASSWORD (requires auth + current password) ─────
  async changeMerchantPassword(req, res) {
    try {
      const { currentPassword, newPassword } = req.body;
      const merchantId = req.merchantId;

      // req.merchant omits password_hash, so re-read by ID (not by email —
      // that took a user-supplied value from a different code path).
      const merchant = await Merchant.findByIdWithSecret(merchantId);
      if (!merchant) {
        return res.status(404).json({ error: 'Merchant not found.' });
      }

      const valid = await comparePassword(currentPassword, merchant.password_hash);
      if (!valid) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }

      const passwordHash = await hashPassword(newPassword);
      const tokenVersion = await Merchant.updatePassword(merchantId, passwordHash);

      // updatePassword bumps token_version, so the caller's own token is now
      // stale too. Issuing a replacement is what keeps "change my password"
      // from logging the merchant out of the tab they did it in, while every
      // other session — including one opened with the old password by someone
      // else — is over.
      const token = generateToken({
        id: merchantId,
        role: 'merchant',
        tokenVersion,
      });

      res.json({
        message: 'Password updated successfully. Other devices have been signed out.',
        token,
      });
    } catch (err) {
      console.error('Change merchant password error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── CHANGE EMPLOYEE PASSWORD (requires auth + current password) ─────
  async changeEmployeePassword(req, res) {
    try {
      const { currentPassword, newPassword } = req.body;
      const employeeId = req.employeeId;

      // Look up by ID — phone numbers are no longer globally unique, so the
      // old findByPhone lookup could resolve to a different merchant's employee.
      const employee = await Employee.findById(employeeId);
      if (!employee) {
        return res.status(404).json({ error: 'Employee not found.' });
      }

      const valid = await comparePassword(currentPassword, employee.password_hash);
      if (!valid) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }

      const passwordHash = await hashPassword(newPassword);
      const tokenVersion = await Employee.updatePassword(employeeId, passwordHash);

      // The bump ends every other session this salesman has open. Handing back
      // a replacement keeps them signed in on the phone they are holding.
      const token = generateToken({ id: employeeId, role: 'employee', tokenVersion });

      res.json({
        message: 'Password updated successfully. Other devices have been signed out.',
        token,
      });
    } catch (err) {
      console.error('Change employee password error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── UPDATE EMPLOYEE PROFILE (self-service — employee changes own name/phone) ─
  // Employees can update their own name and phone number, but NOT their assigned region.
  async updateEmployeeProfile(req, res) {
    try {
      const { name, phoneNumber } = req.body;
      const employeeId = req.employeeId;
      const merchantId = req.merchantId;

      // The client sends a national number; the country comes from the
      // employee's merchant, so no prefix is ever typed or trusted.
      let normalisedPhone;
      if (phoneNumber) {
        const result = toE164(phoneNumber, req.employee.country_code);
        if (!result.ok) {
          return res.status(400).json({ error: result.error });
        }
        normalisedPhone = result.phone;

        // Only clashes *within the same merchant* matter — see migration 006.
        const existing = await Employee.findByPhoneForMerchant(normalisedPhone, merchantId);
        if (existing && existing.employee_id !== employeeId) {
          return res.status(409).json({ error: 'Phone number already in use by another employee.' });
        }
      }

      const updated = await Employee.updateProfile(employeeId, merchantId, {
        name,
        phoneNumber: normalisedPhone,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Employee not found.' });
      }

      res.json({
        message: 'Profile updated.',
        employee: {
          id: updated.employee_id,
          name: updated.name,
          phoneNumber: updated.phone_number,
          employeeCode: updated.employee_code,
          assignedRegion: updated.assigned_region,
          countryCode: req.employee.country_code,
          dialCode: req.employee.dial_code,
        },
      });
    } catch (err) {
      console.error('Update employee profile error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },
};

module.exports = authController;
