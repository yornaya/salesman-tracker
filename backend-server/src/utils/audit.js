const AuditLog = require('../models/AuditLog');

/**
 * Record an action against the request that caused it.
 *
 * Wraps AuditLog.record so a controller does not have to restate who the actor
 * is on every call — that comes off the request, which is the one place it is
 * already known to be authentic.
 *
 * @param {object} req    - the authenticated request
 * @param {object} entry  - { action, entityType, entityId, entityLabel, details }
 * @param {object} [client] - pg client, to enlist in an open transaction
 */
function auditFromRequest(req, entry, client) {
  const isMerchant = req.authRole === 'merchant';

  return AuditLog.record(
    {
      actorId: isMerchant ? req.merchantId : req.employeeId,
      actorRole: req.authRole || 'system',
      // A label so the row still reads sensibly after the account is gone,
      // which is exactly when an audit trail earns its keep.
      actorLabel: isMerchant ? req.merchant?.business_name : req.employee?.name,
      merchantId: req.merchantId,
      ipAddress: req.ip,
      ...entry,
    },
    client
  );
}

module.exports = { auditFromRequest, ACTIONS: AuditLog.ACTIONS };
