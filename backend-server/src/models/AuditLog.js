const { queryWithClient } = require('../config/db');
const { queryPaginated } = require('../utils/pagination');

/**
 * The trail of what a merchant did.
 *
 * order_status_log and geofence_events already cover orders and movement.
 * Everything else left no trace: deleting a product, resetting a salesman's
 * password, archiving a client were all unanswerable after the fact, in a
 * system where the merchant account is the single point of trust.
 *
 * Two rules make this worth having:
 *
 *   - written inside the caller's transaction when there is one, so the log
 *     cannot claim something the database rolled back
 *   - never a password, hash or token in `details`
 */

/** Actions worth recording. Kept as constants so a typo can't invent one. */
const ACTIONS = {
  PRODUCT_DELETE: 'product.delete',
  SERVICE_DELETE: 'service.delete',
  BUNDLE_DELETE: 'bundle.delete',
  CLIENT_DELETE: 'client.delete',
  CLIENT_ARCHIVE: 'client.archive',
  CLIENT_RESTORE: 'client.restore',
  EMPLOYEE_CREATE: 'employee.create',
  EMPLOYEE_DELETE: 'employee.delete',
  EMPLOYEE_SUSPEND: 'employee.suspend',
  EMPLOYEE_ACTIVATE: 'employee.activate',
  EMPLOYEE_RESET_PASSWORD: 'employee.reset_password',
  ORDER_DELETE: 'order.delete',
  MERCHANT_PASSWORD_CHANGE: 'merchant.password_change',
};

const AuditLog = {
  ACTIONS,

  /**
   * Record one action.
   *
   * Never throws. An audit write that fails must not take the operation down
   * with it — losing a log line is bad, refusing to delete a product because
   * the log is unavailable is worse, and the caller has usually already
   * committed by the time this runs.
   *
   * @param {object} entry
   * @param {object} [client] - pg client, to enlist in an open transaction
   */
  async record(entry, client) {
    try {
      await queryWithClient(
        `INSERT INTO audit_log
           (actor_id, actor_role, actor_label, merchant_id,
            action, entity_type, entity_id, entity_label, details, ip_address)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          entry.actorId || null,
          entry.actorRole || 'system',
          entry.actorLabel || null,
          entry.merchantId || null,
          entry.action,
          entry.entityType || null,
          entry.entityId || null,
          entry.entityLabel || null,
          entry.details ? JSON.stringify(entry.details) : null,
          entry.ipAddress || null,
        ],
        client
      );
    } catch (err) {
      console.error('Audit log write failed:', err.message, entry.action);
    }
  },

  /**
   * One tenant's history, newest first.
   */
  async findByMerchantPaginated(merchantId, page = 1, limit = 25, { action, entityId } = {}) {
    const conditions = ['merchant_id = $1'];
    const params = [merchantId];
    let idx = 2;

    if (action) {
      conditions.push(`action = $${idx++}`);
      params.push(action);
    }
    if (entityId) {
      conditions.push(`entity_id = $${idx++}`);
      params.push(entityId);
    }

    return queryPaginated({
      select: `audit_id, actor_id, actor_role, actor_label, action,
               entity_type, entity_id, entity_label, details, created_at`,
      from: 'audit_log',
      conditions,
      params,
      // audit_id breaks ties so two entries in the same millisecond can't
      // swap places between pages.
      orderBy: 'created_at DESC, audit_id',
      page,
      limit,
    });
  },
};

module.exports = AuditLog;
