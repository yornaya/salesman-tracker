const { queryWithClient } = require('../config/db');
const { queryPaginated } = require('../utils/pagination');
const { likeTerm } = require('../utils/likeTerm');

const COLUMNS = `
  client_id, merchant_id, business_name, phone_number,
  latitude, longitude, address, image_path, is_active,
  created_at, updated_at
`;

const Client = {
  /**
   * Create a client for a merchant.
   */
  async create({ merchantId, businessName, phoneNumber, latitude, longitude, address, imagePath }) {
    const sql = `
      INSERT INTO clients
        (merchant_id, business_name, phone_number, latitude, longitude, address, image_path)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING ${COLUMNS}
    `;
    const { rows } = await queryWithClient(sql, [
      merchantId, businessName, phoneNumber, latitude, longitude, address || null, imagePath || null,
    ]);
    return rows[0];
  },

  /**
   * Find one client, scoped to its merchant.
   * @param {object} [client] - Optional pg client for transaction support
   */
  async findById(clientId, merchantId, client) {
    const { rows } = await queryWithClient(
      `SELECT ${COLUMNS} FROM clients WHERE client_id = $1 AND merchant_id = $2`,
      [clientId, merchantId],
      client
    );
    return rows[0] || null;
  },

  /**
   * Find a client by phone within one merchant — for duplicate detection.
   */
  async findByPhoneForMerchant(phoneNumber, merchantId) {
    const { rows } = await queryWithClient(
      `SELECT ${COLUMNS} FROM clients WHERE phone_number = $1 AND merchant_id = $2`,
      [phoneNumber, merchantId]
    );
    return rows[0] || null;
  },

  /**
   * All clients for a merchant.
   * @param {boolean} [activeOnly] - salesmen only ever see active clients
   */
  async findByMerchant(merchantId, { activeOnly = false } = {}) {
    const conditions = ['merchant_id = $1'];
    if (activeOnly) conditions.push('is_active = TRUE');

    const { rows } = await queryWithClient(
      `SELECT ${COLUMNS} FROM clients WHERE ${conditions.join(' AND ')} ORDER BY business_name ASC`,
      [merchantId]
    );
    return rows;
  },

  /**
   * Paginated clients for a merchant, searchable by name, phone or address.
   * Returns { rows, total }.
   */
  async findByMerchantPaginated(merchantId, page = 1, limit = 10, search, { activeOnly = false, orderBy } = {}) {
    const conditions = ['merchant_id = $1'];
    const params = [merchantId];

    if (activeOnly) conditions.push('is_active = TRUE');

    if (search && search.trim()) {
      conditions.push(`(business_name ILIKE $2 OR phone_number ILIKE $2 OR address ILIKE $2)`);
      params.push(likeTerm(search));
    }

    return queryPaginated({
      select: COLUMNS,
      from: 'clients',
      conditions,
      params,
      orderBy: orderBy || 'LOWER(business_name) ASC, client_id',
      page,
      limit,
    });
  },

  /**
   * Update mutable fields. Only the keys present are written.
   */
  async update(clientId, merchantId, fields) {
    const setClauses = [];
    const params = [];
    let idx = 1;

    const assignable = {
      business_name: fields.businessName,
      phone_number: fields.phoneNumber,
      latitude: fields.latitude,
      longitude: fields.longitude,
      address: fields.address,
      image_path: fields.imagePath,
      is_active: fields.isActive,
    };

    for (const [column, value] of Object.entries(assignable)) {
      if (value !== undefined) {
        setClauses.push(`${column} = $${idx++}`);
        params.push(value);
      }
    }

    if (setClauses.length === 0) return null;

    params.push(clientId, merchantId);
    const sql = `
      UPDATE clients SET ${setClauses.join(', ')}, updated_at = NOW()
      WHERE client_id = $${idx++} AND merchant_id = $${idx}
      RETURNING ${COLUMNS}
    `;
    const { rows } = await queryWithClient(sql, params);
    return rows[0] || null;
  },

  /**
   * Delete a client.
   *
   * orders.client_id is ON DELETE RESTRICT, so Postgres refuses this while any
   * order still references the client — order history has no snapshot of the
   * client details to fall back on. Callers surface that as "archive instead".
   * @returns {Promise<boolean>} whether a row was removed
   */
  async delete(clientId, merchantId) {
    const { rowCount } = await queryWithClient(
      'DELETE FROM clients WHERE client_id = $1 AND merchant_id = $2',
      [clientId, merchantId]
    );
    return rowCount > 0;
  },

  /** How many orders reference this client. */
  async countOrders(clientId) {
    const { rows } = await queryWithClient(
      'SELECT COUNT(*) AS total FROM orders WHERE client_id = $1',
      [clientId]
    );
    return parseInt(rows[0].total, 10);
  },
};

module.exports = Client;
