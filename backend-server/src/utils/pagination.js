const { queryWithClient } = require('../config/db');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/**
 * Parse and clamp the shared `page` / `limit` / `search` query params.
 * `isPaginated` tells the controller whether the caller actually asked for a
 * page (vs. the unpaginated legacy shape).
 *
 * @param {object} query - req.query
 * @param {object} [opts]
 * @param {boolean} [opts.withSearch=true] - whether `search` participates
 * @returns {{ page: number, limit: number, search: string, isPaginated: boolean }}
 */
function parsePagination(query = {}, { withSearch = true } = {}) {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const search = withSearch ? (query.search || '').trim() : '';

  return {
    page,
    limit,
    search,
    // Asking for a sort order is also asking for the paginated shape — the
    // unpaginated branch has a fixed ORDER BY and would silently ignore it.
    isPaginated: Boolean(query.page || query.limit || search || query.sortBy),
  };
}

/**
 * Build the standard paginated JSON envelope.
 * @param {string} key   - name of the collection field (e.g. 'orders')
 * @param {object} result - { rows, total } from a model
 */
function paginatedResponse(key, result, page, limit) {
  return {
    [key]: result.rows,
    total: result.total,
    page,
    limit,
    totalPages: Math.ceil(result.total / limit) || 0,
  };
}

/**
 * Run the count + page queries that every findByMerchantPaginated needs.
 *
 * @param {object}   spec
 * @param {string}   spec.select   - SELECT list for the data query
 * @param {string}   spec.from     - FROM / JOIN clause shared by both queries
 * @param {string[]} spec.conditions - WHERE predicates, already parameterised
 * @param {any[]}    spec.params   - parameters matching `conditions`
 * @param {string}   spec.orderBy  - ORDER BY clause
 * @param {number}   spec.page
 * @param {number}   spec.limit
 * @param {object}   [spec.client] - optional pg client for transactions
 * @returns {Promise<{ rows: object[], total: number }>}
 */
async function queryPaginated({ select, from, conditions, params, orderBy, page, limit, client }) {
  const offset = (page - 1) * limit;
  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const nextIdx = params.length + 1;

  const countSql = `SELECT COUNT(*) AS total FROM ${from} ${whereClause}`;
  const dataSql = `
    SELECT ${select} FROM ${from} ${whereClause}
    ORDER BY ${orderBy}
    LIMIT $${nextIdx} OFFSET $${nextIdx + 1}
  `;

  const [countRes, dataRes] = await Promise.all([
    queryWithClient(countSql, params, client),
    queryWithClient(dataSql, [...params, limit, offset], client),
  ]);

  return {
    rows: dataRes.rows,
    total: parseInt(countRes.rows[0].total, 10),
  };
}

module.exports = { parsePagination, paginatedResponse, queryPaginated, DEFAULT_LIMIT, MAX_LIMIT };
