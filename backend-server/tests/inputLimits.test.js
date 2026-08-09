/**
 * Input Limit Tests
 *
 * Every case here corresponds to something an audit probe actually got the
 * running server to do:
 *
 *   - a single order line of 2,147,483,647 units was accepted and stored
 *   - a line of 1e18 overflowed the INT column and surfaced as a 500
 *   - a 2,000-line order was accepted, holding one write transaction open
 *     for every one of those round trips
 *   - a search of "%" was read as a LIKE wildcard and matched every row
 *   - an oversized or malformed body was reported as an internal error
 *
 * The DB layer is mocked because none of these should reach it: the point of
 * each assertion is that the request is refused *before* a query is built. The
 * two that do query (search) assert on the bound parameter instead.
 */

process.env.JWT_SECRET = 'input-limits-test-jwt-secret';

jest.mock('dotenv', () => ({ config: jest.fn() }));

let mockQuery;
let mockPoolConnect;

jest.mock('../src/config/db', () => {
  const fn = jest.fn();
  mockQuery = fn;
  const poolConnect = jest.fn().mockResolvedValue({ query: fn, release: jest.fn() });
  mockPoolConnect = poolConnect;
  return {
    pool: { connect: poolConnect, query: fn, on: jest.fn() },
    queryWithClient: (...args) => fn(...args),
    runInTransaction: async (callback) => {
      const client = await poolConnect();
      try {
        return await callback(client);
      } finally {
        client.release();
      }
    },
    runMigrations: jest.fn().mockResolvedValue(),
  };
});

jest.mock('socket.io', () => {
  const EventEmitter = require('events');
  class MockServer extends EventEmitter {
    on() { return this; }
    to() { return { emit: jest.fn() }; }
    use(fn) { fn({ handshake: { auth: {} } }, () => {}); return this; }
  }
  return { Server: MockServer };
});

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app, server } = require('../src/app');
const { likeTerm } = require('../src/utils/likeTerm');

const MERCHANT = '00000000-0000-4000-8000-000000000001';
const EMPLOYEE = '00000000-0000-4000-8000-000000000011';
const PRODUCT = '00000000-0000-4000-8000-000000000031';
const CLIENT = '00000000-0000-4000-8000-000000000041';

const merchantToken = jwt.sign({ id: MERCHANT, role: 'merchant' }, process.env.JWT_SECRET, { expiresIn: '1h' });
const employeeToken = jwt.sign({ id: EMPLOYEE, role: 'employee' }, process.env.JWT_SECRET, { expiresIn: '1h' });

const mockMerchantAuth = () => mockQuery.mockResolvedValueOnce({
  rows: [{
    merchant_id: MERCHANT,
    business_name: 'Test Merchant',
    email: 'test@example.com',
    login_start_time: '08:00:00',
  }],
  rowCount: 1,
});

const mockEmployeeAuth = () => mockQuery.mockResolvedValueOnce({
  rows: [{
    employee_id: EMPLOYEE,
    merchant_id: MERCHANT,
    name: 'Test Employee',
    phone_number: '+911234567890',
    status: 'active',
    login_start_time: '08:00:00',
  }],
  rowCount: 1,
});

afterAll((done) => {
  if (server.listening) server.close(done);
  else done();
});

beforeEach(() => {
  jest.resetAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  mockPoolConnect.mockResolvedValue({ query: mockQuery, release: jest.fn() });
});

const placeOrder = (items) => {
  mockEmployeeAuth();
  return request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${employeeToken}`)
    .send({ clientId: CLIENT, items });
};

/** SQL issued after the auth lookup — i.e. work the request actually caused. */
const statementsAfterAuth = () =>
  mockQuery.mock.calls.slice(1).map(([sql]) => sql).filter((sql) => typeof sql === 'string');

// ─── Order line quantity ──────────────────────────────────────────────

describe('order line quantity', () => {
  it('rejects INT_MAX rather than storing a line worth billions', async () => {
    const res = await placeOrder([{ productId: PRODUCT, quantity: 2147483647 }]);

    expect(res.status).toBe(400);
    // A ceiling only means something if it stops the request before any work.
    expect(statementsAfterAuth()).toHaveLength(0);
  });

  it('rejects a quantity past INT range instead of letting Postgres overflow', async () => {
    const res = await placeOrder([{ productId: PRODUCT, quantity: 1e18 }]);

    expect(res.status).toBe(400);
    expect(statementsAfterAuth()).toHaveLength(0);
  });

  it('rejects zero and negatives', async () => {
    expect((await placeOrder([{ productId: PRODUCT, quantity: 0 }])).status).toBe(400);
    expect((await placeOrder([{ productId: PRODUCT, quantity: -5 }])).status).toBe(400);
  });

  it('still allows an ordinary quantity through to the database', async () => {
    const res = await placeOrder([{ productId: PRODUCT, quantity: 3 }]);

    // It fails later on the mocked-empty product lookup, but the point is that
    // validation let it reach the database at all.
    expect(res.status).not.toBe(400);
    expect(statementsAfterAuth().length).toBeGreaterThan(0);
  });
});

// ─── Order line count ─────────────────────────────────────────────────

describe('order line count', () => {
  const lines = (n) => Array.from({ length: n }, () => ({ productId: PRODUCT, quantity: 1 }));

  it('refuses an order with more lines than any real order has', async () => {
    const res = await placeOrder(lines(2000));

    expect(res.status).toBe(400);
    // The cost this guards against is per line, inside one open transaction.
    expect(statementsAfterAuth()).toHaveLength(0);
  });

  it('accepts an order at the limit', async () => {
    const res = await placeOrder(lines(200));

    expect(res.status).not.toBe(400);
  });

  it('still refuses an empty order', async () => {
    expect((await placeOrder([])).status).toBe(400);
  });
});

// ─── Bundle component count ───────────────────────────────────────────

describe('bundle component count', () => {
  const createBundle = (components) => {
    mockMerchantAuth();
    return request(app)
      .post('/api/bundles')
      .set('Authorization', `Bearer ${merchantToken}`)
      .send({ bundleName: 'Test Bundle', pricingMode: 'fixed_price', fixedPrice: 100, components });
  };

  it('refuses a bundle holding a whole catalogue', async () => {
    const components = Array.from({ length: 200 }, () => ({ kind: 'product', id: PRODUCT, quantity: 1 }));
    const res = await createBundle(components);

    expect(res.status).toBe(400);
    expect(statementsAfterAuth()).toHaveLength(0);
  });

  it('lets an ordinary bundle through to the database', async () => {
    await createBundle([{ kind: 'product', id: PRODUCT, quantity: 2 }]);

    // It is rejected further in, on the mocked-empty component lookup — but it
    // got past validation, which is what this asserts.
    expect(statementsAfterAuth().length).toBeGreaterThan(0);
  });
});

// ─── Search terms ─────────────────────────────────────────────────────

describe('search terms are matched literally', () => {
  it.each([
    ['50%', '%50\\%%'],
    ['SLM_1234', '%SLM\\_1234%'],
    ['a\\b', '%a\\\\b%'],
    ['plain', '%plain%'],
    ['  padded  ', '%padded%'],
  ])('escapes %j to %j', (input, expected) => {
    expect(likeTerm(input)).toBe(expected);
  });

  it('binds an escaped pattern rather than a bare wildcard', async () => {
    mockMerchantAuth();
    // The count query the paginated helper runs first.
    mockQuery.mockResolvedValueOnce({ rows: [{ total: '0' }], rowCount: 1 });

    await request(app)
      .get('/api/inventory?page=1&limit=10&search=%25')
      .set('Authorization', `Bearer ${merchantToken}`);

    const bound = mockQuery.mock.calls.slice(1).flatMap(([, params]) => params || []);
    expect(bound).toContain('%\\%%');
    // The unescaped form is what made "%" match every row in the catalogue.
    expect(bound).not.toContain('%%%');
  });
});

// ─── Request bodies ───────────────────────────────────────────────────

describe('malformed and oversized bodies', () => {
  it('answers an oversized body with 413, not a 500', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${employeeToken}`)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ clientId: CLIENT, items: [], remarks: 'x'.repeat(600 * 1024) }));

    expect(res.status).toBe(413);
  });

  it('answers malformed JSON with 400, not a 500', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${employeeToken}`)
      .set('Content-Type', 'application/json')
      .send('{"clientId": ');

    expect(res.status).toBe(400);
  });

  it('still reports a genuine server fault as 500', async () => {
    mockEmployeeAuth();
    mockQuery.mockRejectedValueOnce(new Error('connection terminated unexpectedly'));

    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ clientId: CLIENT, items: [{ productId: PRODUCT, quantity: 1 }] });

    expect(res.status).toBe(500);
  });
});
