const { queryWithClient } = require('../config/db');

/**
 * One row per time a salesman left their working area, closed off when they
 * come back. Gives the merchant a history rather than only a toast that
 * disappears when the tab is closed.
 */
const GeofenceEvent = {
  async open({ employeeId, latitude, longitude, distanceM, radiusM }, client) {
    const { rows } = await queryWithClient(
      `INSERT INTO geofence_events (employee_id, latitude, longitude, distance_m, radius_m)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING event_id, employee_id, latitude, longitude, distance_m, radius_m, started_at`,
      [employeeId, latitude, longitude, distanceM, radiusM],
      client
    );
    return rows[0];
  },

  /**
   * Close the salesman's open breach, if there is one.
   *
   * Scoped to returned_at IS NULL so a duplicate "returned" cannot reopen and
   * re-close history that was already settled.
   */
  async close(employeeId, client) {
    const { rows } = await queryWithClient(
      `UPDATE geofence_events SET returned_at = NOW()
       WHERE employee_id = $1 AND returned_at IS NULL
       RETURNING event_id, started_at, returned_at`,
      [employeeId],
      client
    );
    return rows[0] || null;
  },

  /** Recent breaches for a merchant's team, newest first. */
  async recentByMerchant(merchantId, limit = 50) {
    const { rows } = await queryWithClient(
      `SELECT ge.*, e.name AS employee_name
       FROM geofence_events ge
       JOIN employees e ON ge.employee_id = e.employee_id
       WHERE e.merchant_id = $1
       ORDER BY ge.started_at DESC
       LIMIT $2`,
      [merchantId, limit]
    );
    return rows;
  },

  /** Breaches still open right now, for painting the dashboard on load. */
  async openByMerchant(merchantId) {
    const { rows } = await queryWithClient(
      `SELECT ge.*, e.name AS employee_name
       FROM geofence_events ge
       JOIN employees e ON ge.employee_id = e.employee_id
       WHERE e.merchant_id = $1 AND ge.returned_at IS NULL
       ORDER BY ge.started_at DESC`,
      [merchantId]
    );
    return rows;
  },
};

module.exports = GeofenceEvent;
