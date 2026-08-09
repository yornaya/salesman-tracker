const AuditLog = require('../models/AuditLog');
const { parsePagination, paginatedResponse } = require('../utils/pagination');

const auditController = {
  /**
   * The merchant's own audit trail.
   *
   * Scoped to req.merchantId like every other list here, which is what stops
   * this becoming the one endpoint that reads across tenants — an audit log is
   * precisely the wrong thing to leak.
   */
  async list(req, res) {
    try {
      const { page, limit } = parsePagination(req.query);
      const { action, entityId } = req.query;

      const result = await AuditLog.findByMerchantPaginated(req.merchantId, page, limit, {
        action,
        entityId,
      });

      res.json(paginatedResponse('entries', result, page, limit));
    } catch (err) {
      console.error('List audit log error:', err.message);
      res.status(500).json({ error: 'Internal server error.' });
    }
  },

  /** The actions that can appear, so a client can offer a filter. */
  async actions(req, res) {
    res.json({ actions: Object.values(AuditLog.ACTIONS) });
  },
};

module.exports = auditController;
