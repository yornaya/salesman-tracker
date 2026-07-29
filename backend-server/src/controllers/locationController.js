const LocationLog = require('../models/LocationLog');
const Employee = require('../models/Employee');
const { parsePagination, paginatedResponse } = require('../utils/pagination');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const locationController = {
  /**
   * Emit a real-time location update to the merchant via Socket.io.
   *
   * `log` is the persisted row: sending its log_id and timestamp lets the
   * dashboard recognise a live ping it later refetches from the server, instead
   * of showing the same ping twice under two different keys.
   */
  emitLocationUpdate(io, employeeId, log) {
    if (!io || !log) return;
    // Asynchronously fetch the merchant ID and emit
    Employee.findById(employeeId).then((employee) => {
      if (employee && employee.merchant_id) {
        io.to(`merchant-${employee.merchant_id}`).emit('location:update', {
          logId: log.log_id,
          employeeId,
          employeeName: employee.name,
          latitude: log.latitude,
          longitude: log.longitude,
          timestamp: log.timestamp || new Date().toISOString(),
        });
      }
    }).catch((err) => {
      console.error('Socket emit error:', err.message);
    });
  },

  /**
   * Tell the merchant dashboard an employee has gone offline, so their pin can
   * disappear at once instead of lingering until the next poll.
   */
  emitTrackingStopped(io, employee) {
    if (!io || !employee) return;
    io.to(`merchant-${employee.merchant_id}`).emit('tracking:stopped', {
      employeeId: employee.employee_id,
      employeeName: employee.name,
      timestamp: new Date().toISOString(),
    });
  },

  // ─── SET TRACKING STATE (employee) ───────────────────────────────────
  // Called when the salesman starts or stops tracking, and on logout. Without
  // this the server cannot tell "parked with the app open" from "went home".
  async setTracking(req, res) {
    try {
      const { isTracking } = req.body;

      const employee = await Employee.setTracking(req.employeeId, isTracking);
      if (!employee) return res.status(404).json({ error: 'Employee not found.' });

      if (!isTracking) {
        locationController.emitTrackingStopped(req.app.get('io'), employee);
      }

      res.json({ message: isTracking ? 'Tracking started.' : 'Tracking stopped.', isTracking });
    } catch (err) {
      console.error('Set tracking error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── REPORT LOCATION (employee) ──────────────────────────────────────
  async reportLocation(req, res) {
    try {
      const { latitude, longitude } = req.body;
      const employeeId = req.employeeId;

      const log = await LocationLog.create({ employeeId, latitude, longitude });

      // A ping is proof the salesman is out tracking. Self-heal the flag in
      // case a "start" call was lost — otherwise their pin never appears.
      if (!req.employee.is_tracking) {
        await Employee.setTracking(employeeId, true);
      }

      // Emit real-time update to merchant dashboard
      const io = req.app.get('io');
      locationController.emitLocationUpdate(io, employeeId, log);

      res.status(201).json({ message: 'Location recorded.', log });
    } catch (err) {
      console.error('Report location error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── BATCH REPORT LOCATIONS (employee, for offline sync) ─────────────
  async batchReport(req, res) {
    try {
      const { locations } = req.body;
      const employeeId = req.employeeId;

      // Preserve client-side timestamps so offline route history isn't lost
      const entries = locations.map((loc) => ({
        employeeId,
        latitude: loc.latitude,
        longitude: loc.longitude,
        recordedAt: loc.timestamp || null,
      }));

      const logs = await LocationLog.bulkCreate(entries);

      // Emit only the latest location from the batch
      const io = req.app.get('io');
      locationController.emitLocationUpdate(io, employeeId, logs[logs.length - 1]);

      res.status(201).json({ message: `${logs.length} locations recorded.`, logs });
    } catch (err) {
      console.error('Batch report location error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── GET RECENT PINGS (merchant dashboard log) ──────────────────────
  async getRecentPings(req, res) {
    try {
      const { page, limit, isPaginated } = parsePagination(req.query, { withSearch: false });
      const { employeeId } = req.query;

      // employee_id is a UUID column, so anything else makes Postgres raise a
      // type error that would surface as a 500. Reject it here instead.
      if (employeeId !== undefined && !UUID_RE.test(String(employeeId))) {
        return res.status(400).json({ error: 'Invalid employee ID.' });
      }

      // Cross-tenant reads are already impossible: the merchant_id predicate
      // stays in the query, so another merchant's employeeId matches nothing.

      // If pagination params provided, use paginated query
      if (isPaginated || employeeId) {
        const result = await LocationLog.getRecentByMerchantPaginated(
          req.merchantId, page, limit, { employeeId }
        );
        return res.json(paginatedResponse('pings', result, page, limit));
      }

      // Default: return latest 50 (backward compat)
      const pings = await LocationLog.getRecentByMerchant(req.merchantId, limit);
      res.json({ pings });
    } catch (err) {
      console.error('Get recent pings error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── PER-SALESMAN PING SUMMARY (merchant) ────────────────────────────
  async getPingSummary(req, res) {
    try {
      const salesmen = await LocationLog.summaryByMerchant(req.merchantId);
      res.json({ salesmen });
    } catch (err) {
      console.error('Get ping summary error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── GET LOCATION HISTORY (scoped to merchant or employee) ───────────
  async getHistory(req, res) {
    try {
      const { employeeId } = req.params;
      const { limit, offset, from, to } = req.query;

      // Merchant: verify the target employee belongs to their merchant account
      if (req.authRole === 'merchant') {
        const target = await Employee.findById(employeeId);
        if (!target || target.merchant_id !== req.merchantId) {
          return res.status(404).json({ error: 'Employee not found.' });
        }
      } else if (req.employeeId !== employeeId) {
        // Employees can only view their own history
        return res.status(403).json({ error: 'You can only view your own location history.' });
      }

      const logs = await LocationLog.getHistory(employeeId, {
        limit: parseInt(limit, 10) || 100,
        offset: parseInt(offset, 10) || 0,
        from,
        to,
      });

      res.json({ logs });
    } catch (err) {
      console.error('Get location history error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },
};

module.exports = locationController;
