const Employee = require('../models/Employee');
const { hashPassword } = require('../utils/hashPassword');
const { generateEmployeeCode, generatePassword } = require('../utils/generateEmployeeCode');
const { parsePagination, paginatedResponse } = require('../utils/pagination');
const { toE164 } = require('../utils/phoneNumber');

const UNIQUE_VIOLATION = '23505';
const CODE_ATTEMPTS = 5;

/**
 * Insert an employee, regenerating the employee_code if it collides.
 *
 * employee_code is UNIQUE NOT NULL and randomly generated, so a collision is
 * possible (rare, but it used to surface as a bare 500). Any *other* unique
 * violation — i.e. the (merchant_id, phone_number) constraint — is rethrown.
 */
async function createWithUniqueCode(fields) {
  for (let attempt = 1; attempt <= CODE_ATTEMPTS; attempt++) {
    const employeeCode = generateEmployeeCode();
    try {
      // eslint-disable-next-line no-await-in-loop -- retries are sequential by nature
      return await Employee.create({ ...fields, employeeCode });
    } catch (err) {
      const isCodeCollision =
        err.code === UNIQUE_VIOLATION && String(err.constraint || '').includes('employee_code');
      if (!isCodeCollision || attempt === CODE_ATTEMPTS) throw err;
    }
  }
  // Unreachable — the loop either returns or throws.
  throw new Error('Could not allocate a unique employee code.');
}

const employeeController = {
  // ─── CREATE EMPLOYEE (merchant only) ─────────────────────────────────
  async create(req, res) {
    try {
      const { name, phoneNumber, assignedRegion } = req.body;
      const merchantId = req.merchantId;

      // The dashboard sends a national number; the country code comes from the
      // merchant's own record (migration 008), so it is never typed by hand.
      const phone = toE164(phoneNumber, req.merchant.country_code);
      if (!phone.ok) {
        return res.status(400).json({ error: phone.error });
      }

      // Scoped to this merchant: a number belonging to a *different* merchant's
      // employee is none of this merchant's business (migration 006).
      const existing = await Employee.findByPhoneForMerchant(phone.phone, merchantId);
      if (existing) {
        return res.status(409).json({ error: 'An employee with this phone number already exists.' });
      }

      const plainPassword = generatePassword();
      const passwordHash = await hashPassword(plainPassword);

      const employee = await createWithUniqueCode({
        merchantId,
        name,
        phoneNumber: phone.phone,
        passwordHash,
        assignedRegion,
      });

      res.status(201).json({
        message: 'Employee created successfully.',
        employee: {
          id: employee.employee_id,
          name: employee.name,
          phoneNumber: employee.phone_number,
          employeeCode: employee.employee_code,
          assignedRegion: employee.assigned_region,
          status: employee.status,
        },
        credentials: {
          password: plainPassword,
        },
      });
    } catch (err) {
      console.error('Create employee error:', err.message);
      if (err.code === UNIQUE_VIOLATION) {
        return res.status(409).json({ error: 'An employee with this phone number already exists.' });
      }
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── LIST EMPLOYEES ──────────────────────────────────────────────────
  async list(req, res) {
    try {
      const { page, limit, search, isPaginated } = parsePagination(req.query);

      if (isPaginated) {
        const result = await Employee.findByMerchantPaginated(req.merchantId, page, limit, search);
        return res.json(paginatedResponse('employees', result, page, limit));
      }

      const employees = await Employee.findByMerchant(req.merchantId);
      res.json({ employees });
    } catch (err) {
      console.error('List employees error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── GET SINGLE EMPLOYEE ─────────────────────────────────────────────
  async getById(req, res) {
    try {
      const employee = await Employee.findById(req.params.id);
      if (!employee || employee.merchant_id !== req.merchantId) {
        return res.status(404).json({ error: 'Employee not found.' });
      }
      // findById returns the full row — never hand the hash to the client.
      const { password_hash, fcm_token, ...safe } = employee;
      res.json({ employee: safe });
    } catch (err) {
      console.error('Get employee error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── UPDATE EMPLOYEE ─────────────────────────────────────────────────
  async update(req, res) {
    try {
      const { name, phoneNumber, assignedRegion } = req.body;

      let normalisedPhone;
      if (phoneNumber) {
        const phone = toE164(phoneNumber, req.merchant.country_code);
        if (!phone.ok) {
          return res.status(400).json({ error: phone.error });
        }
        normalisedPhone = phone.phone;

        // Scoped: only a clash inside this merchant is a conflict.
        const existing = await Employee.findByPhoneForMerchant(normalisedPhone, req.merchantId);
        if (existing && existing.employee_id !== req.params.id) {
          return res.status(409).json({ error: 'Phone number already in use by another employee.' });
        }
      }

      const employee = await Employee.update(req.params.id, req.merchantId, {
        name,
        phoneNumber: normalisedPhone,
        assignedRegion,
      });

      if (!employee) {
        return res.status(404).json({ error: 'Employee not found.' });
      }

      res.json({ message: 'Employee updated.', employee });
    } catch (err) {
      console.error('Update employee error:', err.message);
      if (err.code === UNIQUE_VIOLATION) {
        return res.status(409).json({ error: 'Phone number already in use by another employee.' });
      }
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── UPDATE EMPLOYEE STATUS ──────────────────────────────────────────
  // Suspension takes effect on the employee's next request: authMiddleware
  // returns 403 ACCOUNT_SUSPENDED, which the app turns into a forced logout.
  async updateStatus(req, res) {
    try {
      const { status } = req.body;

      const updated = await Employee.updateStatus(req.params.id, req.merchantId, status);
      if (!updated) {
        return res.status(404).json({ error: 'Employee not found.' });
      }

      res.json({ message: 'Employee status updated.', employee: updated });
    } catch (err) {
      console.error('Update employee status error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── DELETE EMPLOYEE (merchant only) ─────────────────────────────────
  async delete(req, res) {
    try {
      const deleted = await Employee.delete(req.params.id, req.merchantId);
      if (!deleted) {
        return res.status(404).json({ error: 'Employee not found.' });
      }
      res.json({ message: 'Employee deleted.' });
    } catch (err) {
      console.error('Delete employee error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── GET LATEST LOCATIONS ────────────────────────────────────────────
  async getLatestLocations(req, res) {
    try {
      const locations = await Employee.getLatestLocations(req.merchantId);
      res.json({ locations });
    } catch (err) {
      console.error('Get latest locations error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── RESET EMPLOYEE PASSWORD (merchant only) ─────────────────────────
  async resetPassword(req, res) {
    try {
      const employee = await Employee.findById(req.params.id);
      if (!employee || employee.merchant_id !== req.merchantId) {
        return res.status(404).json({ error: 'Employee not found.' });
      }

      const plainPassword = generatePassword();
      const passwordHash = await hashPassword(plainPassword);

      await Employee.updatePassword(req.params.id, passwordHash);

      res.json({
        message: 'Password reset successfully.',
        credentials: { password: plainPassword },
      });
    } catch (err) {
      console.error('Reset employee password error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },
};

module.exports = employeeController;
