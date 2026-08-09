const Service = require('../models/Service');
const { parsePagination, paginatedResponse } = require('../utils/pagination');
const { buildOrderBy, TEXT } = require('../utils/sorting');
const { auditFromRequest, ACTIONS } = require('../utils/audit');

const SORTABLE = {
  columns: {
    service_name: TEXT('service_name'),
    price: 'price',
    duration: 'duration_minutes',
    last_updated: 'last_updated',
  },
  // Presented in category sections, so category leads the ordering whatever
  // the merchant sorts by — the chosen column then orders rows inside each
  // section. A section that is not contiguous cannot be rendered as one.
  groupBy: { key: 'category', expr: TEXT('category') },
  defaultKey: 'service_name',
  defaultDir: 'asc',
  tiebreaker: 'service_id',
};

const serviceController = {
  // ─── CREATE (merchant) ───────────────────────────────────────────────
  async create(req, res) {
    try {
      const { serviceName, category, description, price, durationMinutes } = req.body;
      const service = await Service.create({
        merchantId: req.merchantId,
        serviceName,
        category,
        description,
        price,
        durationMinutes,
      });
      res.status(201).json({ message: 'Service created.', service });
    } catch (err) {
      console.error('Create service error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── LIST (merchant + employee) ──────────────────────────────────────
  async list(req, res) {
    try {
      const { page, limit, search, isPaginated } = parsePagination(req.query);

      // A salesman can only sell what is still offered.
      const activeOnly =
        req.authRole === 'employee' ? true : req.query.status === 'active';

      if (isPaginated) {
        const { orderBy, sortBy, sortDir } = buildOrderBy(req.query, SORTABLE);
        const result = await Service.findByMerchantPaginated(
          req.merchantId, page, limit, search, { activeOnly, orderBy }
        );
        return res.json({ ...paginatedResponse('services', result, page, limit), sortBy, sortDir });
      }

      const services = await Service.findByMerchant(req.merchantId, { activeOnly });
      res.json({ services });
    } catch (err) {
      console.error('List services error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  async getById(req, res) {
    try {
      const service = await Service.findById(req.params.id, req.merchantId);
      if (!service) return res.status(404).json({ error: 'Service not found.' });
      res.json({ service });
    } catch (err) {
      console.error('Get service error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  async update(req, res) {
    try {
      const service = await Service.update(req.params.id, req.merchantId, req.body);
      if (!service) return res.status(404).json({ error: 'Service not found.' });
      res.json({ message: 'Service updated.', service });
    } catch (err) {
      console.error('Update service error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  async setStatus(req, res) {
    try {
      const service = await Service.setActive(req.params.id, req.merchantId, req.body.isActive);
      if (!service) return res.status(404).json({ error: 'Service not found.' });
      res.json({
        message: service.is_active ? 'Service restored.' : 'Service archived.',
        service,
      });
    } catch (err) {
      console.error('Set service status error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  // ─── DELETE (merchant) ───────────────────────────────────────────────
  async remove(req, res) {
    try {
      const serviceId = req.params.id;
      const merchantId = req.merchantId;

      const service = await Service.findById(serviceId, merchantId);
      if (!service) return res.status(404).json({ error: 'Service not found.' });

      // Deleting would quietly strip the service out of every bundle holding
      // it, changing what those bundles are. Say so instead.
      const bundles = await Service.bundlesContaining(serviceId, merchantId);
      if (bundles.length > 0) {
        return res.status(409).json({
          error: `This service is part of ${bundles.length} bundle${bundles.length === 1 ? '' : 's'}. Remove it from them first, or archive it instead.`,
          bundles: bundles.map((b) => b.bundle_name),
          canArchive: true,
        });
      }

      // Order history has to keep naming something real.
      const orders = await Service.orderCount(serviceId, merchantId);
      if (orders > 0) {
        return res.status(409).json({
          error: `This service appears on ${orders} order${orders === 1 ? '' : 's'} and cannot be deleted. Archive it instead.`,
          canArchive: true,
        });
      }

      const deleted = await Service.delete(serviceId, merchantId);

      await auditFromRequest(req, {
        action: ACTIONS.SERVICE_DELETE,
        entityType: 'service',
        entityId: deleted.service_id,
        entityLabel: deleted.service_name,
      });

      res.json({ message: 'Service deleted.' });
    } catch (err) {
      console.error('Delete service error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },
};

module.exports = serviceController;
