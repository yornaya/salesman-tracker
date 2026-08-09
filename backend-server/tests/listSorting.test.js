/**
 * Sorting on the paginated list endpoints, asserted at the SQL boundary.
 *
 * buildOrderBy is unit-tested separately; what these cover is the wiring —
 * that each controller's whitelist reaches the query, that a caller cannot
 * name a column outside it, and that the Android app's unpaginated reads are
 * untouched.
 */

process.env.JWT_SECRET = 'sorting-test-jwt-secret';

jest.mock('dotenv', () => ({ config: jest.fn() }));

jest.mock('socket.io', () => {
  const EventEmitter = require('events');
  class MockServer extends EventEmitter {
    on() { return this; }
    to() { return { emit: jest.fn() }; }
    use(fn) { fn({ handshake: { auth: {} } }, () => {}); return this; }
  }
  return { Server: MockServer };
});

let mockQuery;
jest.mock('../src/config/db', () => {
  const fn = jest.fn();
  mockQuery = fn;
  return {
    pool: { connect: jest.fn(), query: fn, on: jest.fn() },
    queryWithClient: (...args) => fn(...args),
    runInTransaction: jest.fn(),
    runMigrations: jest.fn().mockResolvedValue(),
  };
});

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app, server } = require('../src/app');

const merchantToken = jwt.sign(
  { id: 'merchant-uuid-1', role: 'merchant' },
  process.env.JWT_SECRET,
  { expiresIn: '7d' }
);
const AUTH = ['Authorization', `Bearer ${merchantToken}`];

const MERCHANT_ROW = {
  rows: [{
    merchant_id: 'merchant-uuid-1',
    business_name: 'Test Co',
    country_code: 'IN',
    dial_code: '+91',
  }],
  rowCount: 1,
};

/**
 * Queue the three round-trips a list request makes: the auth lookup, then the
 * count and data halves of queryPaginated.
 */
function primeList() {
  mockQuery
    .mockResolvedValueOnce(MERCHANT_ROW)
    .mockResolvedValueOnce({ rows: [{ total: '0' }], rowCount: 1 })
    .mockResolvedValueOnce({ rows: [], rowCount: 0 });
}

/** The data query is the only one carrying an ORDER BY. */
function orderByClause() {
  const call = mockQuery.mock.calls.find(
    ([sql]) => typeof sql === 'string' && /ORDER BY/i.test(sql)
  );
  if (!call) throw new Error('no query with an ORDER BY was issued');
  return call[0].match(/ORDER BY([\s\S]*?)LIMIT/i)[1].replace(/\s+/g, ' ').trim();
}

beforeEach(() => {
  jest.resetAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
});

afterAll((done) => {
  if (server.listening) server.close(done);
  else done();
});

// =========================================================================
//  INVENTORY
// =========================================================================
describe('GET /api/inventory sorting', () => {
  const get = (qs) => request(app).get(`/api/inventory?page=1&limit=10${qs}`).set(...AUTH);

  test.each([
    ['product_name', 'asc', 'LOWER(product_name) ASC'],
    ['product_name', 'desc', 'LOWER(product_name) DESC'],
    ['stock', 'asc', 'quantity_available ASC'],
    ['stock', 'desc', 'quantity_available DESC'],
    ['price', 'desc', 'price DESC'],
    ['last_updated', 'desc', 'last_updated DESC'],
  ])('sortBy=%s&sortDir=%s orders by %s', async (sortBy, sortDir, expected) => {
    primeList();
    const res = await get(`&sortBy=${sortBy}&sortDir=${sortDir}`);

    expect(res.status).toBe(200);
    expect(orderByClause()).toContain(expected);
    expect(res.body.sortBy).toBe(sortBy);
    expect(res.body.sortDir).toBe(sortDir);
  });

  test('defaults to product name ascending', async () => {
    primeList();
    const res = await get('');

    expect(orderByClause()).toContain('LOWER(product_name) ASC');
    expect(res.body.sortBy).toBe('product_name');
    expect(res.body.sortDir).toBe('asc');
  });

  // Rows always sit under their category's banner, so there is no ordering of
  // the table that "sort by category" could express — it is the grouping, not
  // a column. Asking for it falls back to the default, still grouped.
  test('category is not a sortable column', async () => {
    primeList();
    const res = await get('&sortBy=category&sortDir=desc');

    expect(res.body.sortBy).toBe('product_name');
    // The direction asked for still applies — to the column it fell back to.
    expect(orderByClause()).toBe(
      'LOWER(category) ASC NULLS LAST, LOWER(product_name) DESC NULLS LAST, product_id'
    );
  });

  test('the default ordering is name within category', async () => {
    primeList();
    await get('');

    expect(orderByClause()).toBe(
      'LOWER(category) ASC NULLS LAST, LOWER(product_name) ASC NULLS LAST, product_id'
    );
  });

  // Products are rendered in category sections. A section that is not
  // contiguous cannot be rendered as a section, so category has to lead the
  // ordering whatever the merchant sorted by.
  test.each(['price', 'stock', 'last_updated', 'product_name'])(
    'keeps category leading when sorting by %s',
    async (sortBy) => {
      primeList();
      await get(`&sortBy=${sortBy}&sortDir=desc`);

      expect(orderByClause()).toMatch(/^LOWER\(category\) ASC NULLS LAST,/);
    }
  );

  test('the grouping column stays ascending even when the sort is descending', async () => {
    primeList();
    await get('&sortBy=price&sortDir=desc');

    const clause = orderByClause();
    // The direction belongs to the chosen column, not to the sections.
    expect(clause).toContain('LOWER(category) ASC');
    expect(clause).toContain('price DESC');
  });

  test('the grouping column appears exactly once', async () => {
    primeList();
    await get('&sortBy=price&sortDir=desc');

    // Named twice it would order by category, then by price, then by category
    // again — harmless but a sign the group and the sort had been conflated.
    expect(orderByClause().match(/LOWER\(category\)/g)).toHaveLength(1);
  });

  test('an unlisted column falls back to the default and says so', async () => {
    primeList();
    const res = await get('&sortBy=merchant_id&sortDir=desc');

    expect(res.status).toBe(200);
    expect(orderByClause()).toContain('LOWER(product_name)');
    expect(orderByClause()).not.toContain('merchant_id');
    // The response reports the sort actually used, not the one asked for, so
    // the table's arrow can't end up pointing at the wrong column.
    expect(res.body.sortBy).toBe('product_name');
  });

  test('a sort payload never reaches the SQL', async () => {
    primeList();
    const res = await get('&sortBy=price%3B%20DROP%20TABLE%20inventory--&sortDir=desc%3B--');

    expect(res.status).toBe(200);
    const sql = mockQuery.mock.calls.map(([s]) => s).join('\n');
    expect(sql).not.toMatch(/DROP TABLE/i);
    expect(sql).not.toMatch(/--/);
  });

  test('every page of a sort is deterministic', async () => {
    // Equal values need a unique tiebreaker or LIMIT/OFFSET can show one row
    // on two pages while another never appears.
    primeList();
    await get('&sortBy=price&sortDir=desc');
    expect(orderByClause()).toMatch(/, product_id$/);
  });

  test('asking only for a sort still returns the paginated shape', async () => {
    // parsePagination treats sortBy as a pagination signal; without that the
    // unpaginated branch would silently ignore the requested order.
    primeList();
    const res = await request(app).get('/api/inventory?sortBy=price').set(...AUTH);

    expect(res.body).toHaveProperty('total');
    expect(orderByClause()).toContain('price ASC');
  });

  test('a plain read is left unsorted and unpaginated', async () => {
    // The Android app calls GET /api/inventory with no query at all.
    mockQuery.mockResolvedValueOnce(MERCHANT_ROW).mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const res = await request(app).get('/api/inventory').set(...AUTH);

    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('total');
    expect(res.body).toHaveProperty('products');
  });
});

// =========================================================================
//  ORDERS
// =========================================================================
describe('GET /api/orders sorting', () => {
  const get = (qs) => request(app).get(`/api/orders?page=1&limit=10${qs}`).set(...AUTH);

  test('defaults to newest first', async () => {
    primeList();
    const res = await get('');

    expect(orderByClause()).toContain('o.created_at DESC');
    expect(res.body.sortBy).toBe('created_at');
    expect(res.body.sortDir).toBe('desc');
  });

  test.each([
    ['client', 'LOWER(c.business_name)'],
    ['salesman', 'LOWER(e.name)'],
    ['status', 'LOWER(o.status)'],
    ['created_at', 'o.created_at'],
  ])('sorts by %s', async (sortBy, expected) => {
    primeList();
    await get(`&sortBy=${sortBy}&sortDir=asc`);
    expect(orderByClause()).toContain(`${expected} ASC`);
  });

  // Items and Total aggregate order_items — they cannot be derived from the
  // ten rows a page holds, which is the whole reason sorting moved to SQL.
  test('sorts by item count using a correlated subquery', async () => {
    primeList();
    await get('&sortBy=items&sortDir=desc');

    const clause = orderByClause();
    expect(clause).toContain('SELECT COUNT(*) FROM order_items oi');
    expect(clause).toContain('oi.order_id = o.order_id');
    expect(clause).toMatch(/\)\s*DESC/);
  });

  test('sorts by order value, treating an empty order as zero', async () => {
    primeList();
    await get('&sortBy=total&sortDir=desc');

    const clause = orderByClause();
    expect(clause).toContain('SUM(oi.unit_price * oi.quantity)');
    expect(clause).toContain('COALESCE');
  });

  // Services and bundles are sectioned by category like products are.
  test.each([
    ['/api/services', 'price'],
    ['/api/services', 'duration'],
    ['/api/bundles', 'last_updated'],
  ])('%s keeps category leading when sorting by %s', async (path, sortBy) => {
    primeList();
    const res = await request(app)
      .get(`${path}?page=1&limit=10&sortBy=${sortBy}&sortDir=desc`)
      .set(...AUTH);

    expect(res.status).toBe(200);
    expect(orderByClause()).toMatch(/^LOWER\(category\) ASC NULLS LAST,/);
  });

  test('order_id is not sortable', async () => {
    primeList();
    const res = await get('&sortBy=order_id&sortDir=asc');
    expect(res.body.sortBy).toBe('created_at');
  });

  test('sorting composes with a status filter', async () => {
    primeList();
    const res = await get('&status=pending&sortBy=total&sortDir=asc');

    expect(res.status).toBe(200);
    const dataSql = mockQuery.mock.calls.find(([s]) => typeof s === 'string' && /ORDER BY/i.test(s));
    expect(dataSql[0]).toMatch(/o\.status = \$/);
    expect(dataSql[1]).toContain('pending');
    expect(orderByClause()).toContain('SUM(oi.unit_price * oi.quantity)');
  });

  test('is deterministic across pages', async () => {
    primeList();
    await get('&sortBy=status&sortDir=asc');
    expect(orderByClause()).toMatch(/, o\.order_id$/);
  });
});

  // Neither of these is a stored column: price is the contents put through the
  // bundle's pricing rule, buildable is the least any component's stock
  // allows. Sorting them on the page would only reorder the rows already
  // loaded, so both are correlated subqueries.
  test('sorts bundles by their computed price', async () => {
    primeList();
    await request(app)
      .get('/api/bundles?page=1&limit=10&sortBy=price&sortDir=desc')
      .set(...AUTH);

    const clause = orderByClause();
    // Every pricing mode has to be represented, or bundles priced one way
    // would sort against a figure they never charge.
    expect(clause).toContain("WHEN 'fixed_price'");
    expect(clause).toContain("WHEN 'discount_flat'");
    expect(clause).toContain('discount_percent');
    expect(clause).toMatch(/^LOWER\(category\) ASC NULLS LAST,/);
  });

  test('sorts bundles by how many can be built', async () => {
    primeList();
    await request(app)
      .get('/api/bundles?page=1&limit=10&sortBy=buildable&sortDir=desc')
      .set(...AUTH);

    const clause = orderByClause();
    expect(clause).toContain('MIN(inv.quantity_available / bc.quantity)');
    // Products only — labour never runs out, so a labour-only bundle yields
    // NULL here and NULLS LAST files it at the bottom rather than treating it
    // as none left.
    expect(clause).toContain("bc.item_kind = 'product'");
    expect(clause).toContain('NULLS LAST');
  });

// =========================================================================
//  CLIENTS
// =========================================================================
describe('GET /api/clients sorting', () => {
  const get = (qs) => request(app).get(`/api/clients?page=1&limit=10${qs}`).set(...AUTH);

  test('defaults to business name ascending', async () => {
    primeList();
    const res = await get('');

    expect(orderByClause()).toContain('LOWER(business_name) ASC');
    expect(res.body.sortDir).toBe('asc');
  });

  test('reverses on request', async () => {
    primeList();
    const res = await get('&sortBy=business_name&sortDir=desc');

    expect(orderByClause()).toContain('LOWER(business_name) DESC');
    expect(res.body.sortDir).toBe('desc');
  });

  test('only business name is sortable', async () => {
    primeList();
    const res = await get('&sortBy=phone_number&sortDir=desc');

    expect(res.body.sortBy).toBe('business_name');
    expect(orderByClause()).not.toContain('phone_number');
  });

  test('is deterministic across pages', async () => {
    primeList();
    await get('&sortBy=business_name&sortDir=desc');
    expect(orderByClause()).toMatch(/, client_id$/);
  });
});
