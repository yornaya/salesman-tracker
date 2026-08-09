const Employee = require('../models/Employee');
const { hashPassword } = require('../utils/hashPassword');
const { generateEmployeeCode, generatePassword } = require('../utils/generateEmployeeCode');
const { parsePagination, paginatedResponse } = require('../utils/pagination');
const { toE164 } = require('../utils/phoneNumber');
const { auditFromRequest, ACTIONS } = require('../utils/audit');

const UNIQUE_VIOLATION = '23505';
const CODE_ATTEMPTS = 5;

/**
 * Insert an employee, regenerating the employee_code if it collides.
 *
 * employee_code is UNIQUE NOT NULL and randomly generated, so a collision is
 * possible (rare, but it used to surface as a bare 500). Any *other* unique
 * violation — i.e. the phone_number constraint — is rethrown, because that one
 * is the caller's mistake and retrying would not help.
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
      const { name, phoneNumber, assignedRegion, geofence } = req.body;
      const merchantId = req.merchantId;

      // The dashboard sends a national number; the country code comes from the
      // merchant's own record (migration 008), so it is never typed by hand.
      const phone = toE164(phoneNumber, req.merchant.country_code);
      if (!phone.ok) {
        return res.status(400).json({ error: phone.error });
      }

      // Platform-wide: one phone number identifies one salesman (migration
      // 015). The message says only that the number is taken — never by whom,
      // which would leak another merchant's roster.
      const existing = await Employee.findByPhoneAnywhere(phone.phone);
      if (existing) {
        return res.status(409).json({ error: 'This phone number is already registered to a salesman.' });
      }

      const plainPassword = generatePassword();
      const passwordHash = await hashPassword(plainPassword);

      const employee = await createWithUniqueCode({
        merchantId,
        name,
        phoneNumber: phone.phone,
        passwordHash,
        assignedRegion,
        // Optional working area. Sent as { latitude, longitude, radiusM };
        // omitted or null means this salesman is not fenced.
        geofenceLatitude: geofence ? geofence.latitude : null,
        geofenceLongitude: geofence ? geofence.longitude : null,
        geofenceRadiusM: geofence ? geofence.radiusM : null,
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
          // Echoed back so the form can confirm the area it just drew, rather
          // than the merchant having to reopen the salesman to check.
          geofence: employee.geofence_radius_m
            ? {
                latitude: parseFloat(employee.geofence_latitude),
                longitude: parseFloat(employee.geofence_longitude),
                radiusM: employee.geofence_radius_m,
              }
            : null,
        },
        credentials: {
          password: plainPassword,
        },
      });
    } catch (err) {
      console.error('Create employee error:', err.message);
      // The pre-check above loses to a concurrent create; the constraint is
      // what actually guarantees uniqueness, and this is where that surfaces.
      if (err.code === UNIQUE_VIOLATION) {
        return res.status(409).json({ error: 'This phone number is already registered to a salesman.' });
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
      const { name, phoneNumber, assignedRegion, geofence } = req.body;

      let normalisedPhone;
      if (phoneNumber) {
        const phone = toE164(phoneNumber, req.merchant.country_code);
        if (!phone.ok) {
          return res.status(400).json({ error: phone.error });
        }
        normalisedPhone = phone.phone;

        const existing = await Employee.findByPhoneAnywhere(normalisedPhone);
        if (existing && existing.employee_id !== req.params.id) {
          return res.status(409).json({ error: 'This phone number is already registered to a salesman.' });
        }
      }

      const employee = await Employee.update(req.params.id, req.merchantId, {
        name,
        phoneNumber: normalisedPhone,
        assignedRegion,
        // Omitted leaves the working area alone; null clears it.
        geofence,
      });

      if (!employee) {
        return res.status(404).json({ error: 'Employee not found.' });
      }

      res.json({ message: 'Employee updated.', employee });
    } catch (err) {
      console.error('Update employee error:', err.message);
      if (err.code === UNIQUE_VIOLATION) {
        return res.status(409).json({ error: 'This phone number is already registered to a salesman.' });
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

      await auditFromRequest(req, {
        action: status === 'active' ? ACTIONS.EMPLOYEE_ACTIVATE : ACTIONS.EMPLOYEE_SUSPEND,
        entityType: 'employee',
        entityId: updated.employee_id,
        entityLabel: updated.name,
        details: { status },
      });

      res.json({ message: 'Employee status updated.', employee: updated });
    } catch (err) {
      console.error('Update employee status error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── DELETE EMPLOYEE (merchant only) ─────────────────────────────────
  async delete(req, res) {
    try {
      // Read before the delete: afterwards there is no name left to log, and
      // a deletion with no record of who it was is the least useful possible
      // audit entry.
      //
      // Employee.findById is not merchant-scoped, so the result is checked
      // against the caller before it is used — every other 404 on this route
      // is scoped, and this one must not become the exception that confirms
      // another merchant's employee ids exist.
      const existing = await Employee.findById(req.params.id);
      if (!existing || existing.merchant_id !== req.merchantId) {
        return res.status(404).json({ error: 'Employee not found.' });
      }

      const deleted = await Employee.delete(req.params.id, req.merchantId);
      if (!deleted) {
        return res.status(404).json({ error: 'Employee not found.' });
      }

      await auditFromRequest(req, {
        action: ACTIONS.EMPLOYEE_DELETE,
        entityType: 'employee',
        entityId: req.params.id,
        entityLabel: existing?.name,
        details: { employeeCode: existing?.employee_code },
      });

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

      await auditFromRequest(req, {
        action: ACTIONS.EMPLOYEE_RESET_PASSWORD,
        entityType: 'employee',
        entityId: employee.employee_id,
        entityLabel: employee.name,
        // The generated password is deliberately absent: a trail that records
        // credentials is a place to steal them from.
        details: { sessionsRevoked: true },
      });

      res.json({
        message: 'Password reset successfully. The salesman has been signed out on all devices.',
        credentials: { password: plainPassword },
      });
    } catch (err) {
      console.error('Reset employee password error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },
};

module.exports = employeeController;
