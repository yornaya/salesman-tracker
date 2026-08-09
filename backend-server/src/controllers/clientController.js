const Client = require('../models/Client');
const { parsePagination, paginatedResponse } = require('../utils/pagination');
const { buildOrderBy, TEXT } = require('../utils/sorting');
const { toE164 } = require('../utils/phoneNumber');
const storage = require('../utils/storage');
const { auditFromRequest, ACTIONS } = require('../utils/audit');

/** The client book is a directory — business name is the only useful sort. */
const SORTABLE = {
  columns: { business_name: TEXT('business_name') },
  defaultKey: 'business_name',
  defaultDir: 'asc',
  tiebreaker: 'client_id',
};

const UNIQUE_VIOLATION = '23505';
const FK_VIOLATION = '23503';

/**
 * Shape a row for the API, turning the stored path into a URL the web and
 * mobile clients can load directly.
 */
function present(client) {
  return {
    ...client,
    // DECIMAL comes back from pg as a string; the map needs numbers.
    latitude: parseFloat(client.latitude),
    longitude: parseFloat(client.longitude),
    imageUrl: storage.publicUrl(client.image_path),
  };
}

const clientController = {
  // ─── CREATE CLIENT (merchant only) ───────────────────────────────────
  async create(req, res) {
    let savedImagePath = null;
    try {
      const { businessName, address, latitude, longitude } = req.body;
      const merchantId = req.merchantId;

      // National number in, E.164 out — same rule as employees.
      const phone = toE164(req.body.phoneNumber, req.merchant.country_code);
      if (!phone.ok) {
        return res.status(400).json({ error: phone.error });
      }

      const duplicate = await Client.findByPhoneForMerchant(phone.phone, merchantId);
      if (duplicate) {
        return res.status(409).json({ error: 'A client with this phone number already exists.' });
      }

      if (req.file) {
        const invalid = storage.validateJpeg(req.file.buffer);
        if (invalid) return res.status(400).json({ error: invalid });
        savedImagePath = await storage.save(req.file.buffer);
      }

      const client = await Client.create({
        merchantId,
        businessName,
        phoneNumber: phone.phone,
        latitude,
        longitude,
        address,
        imagePath: savedImagePath,
      });

      res.status(201).json({ message: 'Client created.', client: present(client) });
    } catch (err) {
      // Don't leave an orphaned file behind if the insert failed.
      await storage.remove(savedImagePath);
      console.error('Create client error:', err.message);
      if (err.code === UNIQUE_VIOLATION) {
        return res.status(409).json({ error: 'A client with this phone number already exists.' });
      }
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── LIST CLIENTS (merchant + employee) ──────────────────────────────
  async list(req, res) {
    try {
      const { page, limit, search, isPaginated } = parsePagination(req.query);

      // A salesman only ever sees clients they are allowed to order from.
      // Archived ones stay visible to the merchant for their order history.
      const activeOnly =
        req.authRole === 'employee' ? true : req.query.status === 'active';

      if (isPaginated) {
        const { orderBy, sortBy, sortDir } = buildOrderBy(req.query, SORTABLE);
        const result = await Client.findByMerchantPaginated(
          req.merchantId, page, limit, search, { activeOnly, orderBy }
        );
        result.rows = result.rows.map(present);
        return res.json({ ...paginatedResponse('clients', result, page, limit), sortBy, sortDir });
      }

      const clients = await Client.findByMerchant(req.merchantId, { activeOnly });
      res.json({ clients: clients.map(present) });
    } catch (err) {
      console.error('List clients error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── GET ONE CLIENT (merchant + employee) ────────────────────────────
  async getById(req, res) {
    try {
      const client = await Client.findById(req.params.id, req.merchantId);
      if (!client) return res.status(404).json({ error: 'Client not found.' });
      res.json({ client: present(client) });
    } catch (err) {
      console.error('Get client error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── UPDATE CLIENT (merchant only) ───────────────────────────────────
  async update(req, res) {
    let savedImagePath = null;
    try {
      const { businessName, address, latitude, longitude } = req.body;
      const merchantId = req.merchantId;

      const existing = await Client.findById(req.params.id, merchantId);
      if (!existing) return res.status(404).json({ error: 'Client not found.' });

      let phoneNumber;
      if (req.body.phoneNumber) {
        const phone = toE164(req.body.phoneNumber, req.merchant.country_code);
        if (!phone.ok) return res.status(400).json({ error: phone.error });
        phoneNumber = phone.phone;

        const duplicate = await Client.findByPhoneForMerchant(phoneNumber, merchantId);
        if (duplicate && duplicate.client_id !== req.params.id) {
          return res.status(409).json({ error: 'A client with this phone number already exists.' });
        }
      }

      if (req.file) {
        const invalid = storage.validateJpeg(req.file.buffer);
        if (invalid) return res.status(400).json({ error: invalid });
        savedImagePath = await storage.save(req.file.buffer);
      }

      const client = await Client.update(req.params.id, merchantId, {
        businessName,
        phoneNumber,
        latitude,
        longitude,
        address,
        imagePath: savedImagePath || undefined,
      });

      if (!client) return res.status(404).json({ error: 'Client not found.' });

      // The replacement is committed, so the old file is now unreferenced.
      if (savedImagePath && existing.image_path) {
        await storage.remove(existing.image_path);
      }

      res.json({ message: 'Client updated.', client: present(client) });
    } catch (err) {
      await storage.remove(savedImagePath);
      console.error('Update client error:', err.message);
      if (err.code === UNIQUE_VIOLATION) {
        return res.status(409).json({ error: 'A client with this phone number already exists.' });
      }
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── ARCHIVE / RESTORE (merchant only) ───────────────────────────────
  // Archiving is how a merchant retires a client that already has orders:
  // it disappears from the salesman's picker while its order history survives.
  async setStatus(req, res) {
    try {
      const client = await Client.update(req.params.id, req.merchantId, {
        isActive: req.body.isActive,
      });
      if (!client) return res.status(404).json({ error: 'Client not found.' });

      res.json({
        message: client.is_active ? 'Client restored.' : 'Client archived.',
        client: present(client),
      });
    } catch (err) {
      console.error('Set client status error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── DELETE CLIENT (merchant only) ───────────────────────────────────
  async remove(req, res) {
    try {
      const existing = await Client.findById(req.params.id, req.merchantId);
      if (!existing) return res.status(404).json({ error: 'Client not found.' });

      // Orders reference clients by ID with no snapshot of the details, so a
      // client with history cannot be removed without gutting those orders.
      const orderCount = await Client.countOrders(req.params.id);
      if (orderCount > 0) {
        return res.status(409).json({
          error: `This client has ${orderCount} order${orderCount === 1 ? '' : 's'} and cannot be deleted. Archive them instead to hide them from salesmen while keeping the order history.`,
          orderCount,
          canArchive: true,
        });
      }

      const deleted = await Client.delete(req.params.id, req.merchantId);
      if (!deleted) return res.status(404).json({ error: 'Client not found.' });

      await storage.remove(existing.image_path);

      await auditFromRequest(req, {
        action: ACTIONS.CLIENT_DELETE,
        entityType: 'client',
        entityId: existing.client_id,
        entityLabel: existing.business_name,
        details: { phoneNumber: existing.phone_number },
      });

      res.json({ message: 'Client deleted.' });
    } catch (err) {
      console.error('Delete client error:', err.message);
      // Belt and braces: the count check above races with a concurrent order.
      if (err.code === FK_VIOLATION) {
        return res.status(409).json({
          error: 'This client has orders and cannot be deleted. Archive them instead.',
          canArchive: true,
        });
      }
      res.status(500).json({ error: 'Internal server error.' });
    }
  },
};

module.exports = clientController;
