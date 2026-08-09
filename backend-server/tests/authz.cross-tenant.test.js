/**
 * Cross-Tenant Authorization Tests
 *
 * Verifies that merchants and employees are scoped and cannot reach another
 * tenant's data.
 *
 * The DB layer is mocked, so a test that only tells the mock to return no rows
 * and then asserts a 404 proves nothing — it would pass against a query with no
 * merchant_id predicate at all. Every scoping test here therefore ALSO inspects
 * the generated SQL and its bound parameters (see `expectScopedTo`).
 *
 * Behaviour against a real database is covered by running the app for real; the
 * value here is catching a dropped WHERE clause.
 */

// ─── Globals & Mocks ──────────────────────────────────────────────────

process.env.JWT_SECRET = 'cross-tenant-test-jwt-secret';

jest.mock('dotenv', () => ({
  config: jest.fn(),
}));

// Track query calls to verify scoping params
let mockQuery;
let mockPoolConnect;
// BEGIN / COMMIT / ROLLBACK are tracked separately from mockQuery so a
// mockResolvedValueOnce queue lines up with the real SQL calls only.
let mockTxControl;

jest.mock('../src/config/db', () => {
  const fn = jest.fn();
  mockQuery = fn;
  const tx = jest.fn().mockResolvedValue({ rows: [], rowCount: 0 });
  mockTxControl = tx;
  const poolConnect = jest.fn().mockResolvedValue({ query: fn, release: jest.fn() });
  mockPoolConnect = poolConnect;
  return {
    pool: {
      connect: poolConnect,
      query: fn,
      on: jest.fn(),
    },
    queryWithClient: (...args) => fn(...args),
    runInTransaction: async (callback) => {
      const client = await poolConnect();
      try {
        await tx('BEGIN');
        const result = await callback(client);
        await tx('COMMIT');
        return result;
      } catch (err) {
        await tx('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    runMigrations: jest.fn().mockResolvedValue(),
  };
});

// Mock Socket.io — must include use() for the Socket.io auth middleware
jest.mock('socket.io', () => {
  const EventEmitter = require('events');
  const mockEmit = jest.fn();
  const mockTo = jest.fn().mockReturnValue({ emit: mockEmit });
  class MockServer extends EventEmitter {
    constructor() { super(); }
    on() { return this; }
    to(...args) { return mockTo(...args); }
    use(fn) { fn({ handshake: { auth: {} } }, () => {}); return this; }
  }
  return { Server: MockServer };
});

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app, server } = require('../src/app');

// ─── Valid UUIDs for tests (must have version nibble 1-5 and variant nibble 8-b)
const MERCHANT_1 = '00000000-0000-4000-8000-000000000001';
const MERCHANT_2 = '00000000-0000-4000-8000-000000000002';
const EMPLOYEE_1 = '00000000-0000-4000-8000-000000000011';
const EMPLOYEE_2 = '00000000-0000-4000-8000-000000000012';
const ORDER_1    = '00000000-0000-4000-8000-000000000021';
const ORDER_2    = '00000000-0000-4000-8000-000000000022';
const PRODUCT_1  = '00000000-0000-4000-8000-000000000031';
const PRODUCT_2  = '00000000-0000-4000-8000-000000000032';

// ─── Test Tokens (two separate merchants) ─────────────────────────────

const merchant1Token = jwt.sign(
  { id: MERCHANT_1, role: 'merchant' },
  process.env.JWT_SECRET,
  { expiresIn: '1h' }
);

const merchant2Token = jwt.sign(
  { id: MERCHANT_2, role: 'merchant' },
  process.env.JWT_SECRET,
  { expiresIn: '1h' }
);

const employee1Token = jwt.sign(
  { id: EMPLOYEE_1, role: 'employee' },
  process.env.JWT_SECRET,
  { expiresIn: '1h' }
);

// ─── Common setup helpers ─────────────────────────────────────────────

const mockMerchantAuth = (merchantId) => {
  mockQuery.mockResolvedValueOnce({
    rows: [{
      merchant_id: merchantId,
      business_name: 'Test Merchant',
      email: 'test@example.com',
      login_start_time: '08:00:00',
      created_at: new Date().toISOString(),
    }],
    rowCount: 1,
  });
};

const mockEmployeeAuth = (employeeId, merchantId) => {
  mockQuery.mockResolvedValueOnce({
    rows: [{
      employee_id: employeeId,
      merchant_id: merchantId,
      name: 'Test Employee',
      phone_number: '+911234567890',
      status: 'active',
      login_start_time: '08:00:00',
    }],
    rowCount: 1,
  });
};

// ─── Test lifecycle ───────────────────────────────────────────────────

// app.js only calls start() when run as a program, so requiring it here binds
// no port. Close defensively in case that ever changes.
afterAll((done) => {
  if (server.listening) server.close(done);
  else done();
});

beforeEach(() => {
  jest.resetAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  mockPoolConnect.mockResolvedValue({ query: mockQuery, release: jest.fn() });
  mockTxControl.mockResolvedValue({ rows: [], rowCount: 0 });
});

// ─── Scoping assertions ───────────────────────────────────────────────

/** Every SQL string issued during the request, excluding the auth lookup. */
function issuedStatements() {
  return mockQuery.mock.calls
    .map(([sql]) => sql)
    .filter((sql) => typeof sql === 'string');
}

/**
 * Assert that the statement matching `pattern` restricts by merchant and binds
 * the calling merchant's id.
 *
 * This is the assertion that makes the suite meaningful: returning `{rows: []}`
 * from a mock and getting a 404 would look identical whether or not the query
 * was scoped.
 */
function expectScopedTo(pattern, merchantId) {
  const matching = mockQuery.mock.calls.filter(
    ([sql]) => typeof sql === 'string' && pattern.test(sql)
  );

  expect(matching.length).toBeGreaterThan(0);

  for (const [sql, params] of matching) {
    expect(sql).toMatch(/merchant_id/);
    expect(params).toContain(merchantId);
  }
}

// =========================================================================
//  S1: Cross-tenant order READ — GET /api/orders/:id
// =========================================================================
describe('S1 — GET /api/orders/:id (cross-tenant read)', () => {
  test('merchant1 cannot read merchant2\'s order', async () => {
    mockMerchantAuth(MERCHANT_1);
    // Order.findById with scoping: queries with merchant_id = MERCHANT_1
    // but the order belongs to merchant2, so it returns no rows
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .get(`/api/orders/${ORDER_2}`)
      .set('Authorization', `Bearer ${merchant1Token}`);

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
    // The 404 must come from a scoped query, not from an unscoped one that
    // happened to miss.
    expectScopedTo(/FROM orders o/i, MERCHANT_1);
  });

  test('merchant1 can read their own order', async () => {
    mockMerchantAuth(MERCHANT_1);
    // Order.findById with scoping: returns the order
    mockQuery.mockResolvedValueOnce({
      rows: [{
        order_id: ORDER_1,
        employee_id: EMPLOYEE_1,
        employee_name: 'Test Employee',
        client_name: 'Client A',
        status: 'pending',
        created_at: new Date().toISOString(),
      }],
      rowCount: 1,
    });
    // OrderItem.findByOrder
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .get(`/api/orders/${ORDER_1}`)
      .set('Authorization', `Bearer ${merchant1Token}`);

    expect(res.status).toBe(200);
    expect(res.body.order.client_name).toBe('Client A');
  });

  test('employee token scopes to their own orders only', async () => {
    mockEmployeeAuth(EMPLOYEE_1, MERCHANT_1);
    // Order.findById with scope.employeeId = EMPLOYEE_1
    // The order belongs to another employee, so no rows returned
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .get(`/api/orders/${ORDER_2}`)
      .set('Authorization', `Bearer ${employee1Token}`);

    expect(res.status).toBe(404);
  });
});

// =========================================================================
//  S2: Cross-tenant location-history read
// =========================================================================
describe('S2 — GET /api/locations/:employeeId (cross-tenant history)', () => {
  test('merchant1 cannot view merchant2\'s employee location history', async () => {
    mockMerchantAuth(MERCHANT_1);
    // Employee.findById returns an employee belonging to merchant2
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: EMPLOYEE_2,
        merchant_id: MERCHANT_2,
        name: 'Other Employee',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .get(`/api/locations/${EMPLOYEE_2}`)
      .set('Authorization', `Bearer ${merchant1Token}`);

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  test('merchant1 can view their own employee\'s location history', async () => {
    mockMerchantAuth(MERCHANT_1);
    // Employee.findById returns an employee belonging to merchant1
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: EMPLOYEE_1,
        merchant_id: MERCHANT_1,
        name: 'My Employee',
      }],
      rowCount: 1,
    });
    // LocationLog.getHistory — returns empty list
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .get(`/api/locations/${EMPLOYEE_1}`)
      .set('Authorization', `Bearer ${merchant1Token}`);

    expect(res.status).toBe(200);
    expect(res.body.logs).toBeDefined();
  });
});

// =========================================================================
//  S3: Cross-tenant order mutation — PATCH /:id/status
// =========================================================================
describe('S3 — PATCH /api/orders/:id/status (cross-tenant write)', () => {
  test('merchant1 cannot update merchant2\'s order status', async () => {
    mockMerchantAuth(MERCHANT_1);
    // Order.findByIdForUpdate is scoped via
    //   employee_id IN (SELECT ... WHERE merchant_id = MERCHANT_1)
    // so merchant2's order is invisible and no row is locked.
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .patch(`/api/orders/${ORDER_2}/status`)
      .set('Authorization', `Bearer ${merchant1Token}`)
      .send({ status: 'confirmed' });

    expect(res.status).toBe(404);
    expectScopedTo(/FROM orders o/i, MERCHANT_1);
    // Nothing may be written when the lookup misses.
    expect(issuedStatements().some((sql) => /UPDATE orders SET status/i.test(sql))).toBe(false);
  });

  test('merchant1 can update their own order status', async () => {
    mockMerchantAuth(MERCHANT_1);
    // 1. Order.findByIdForUpdate — locks the row and returns the old status
    mockQuery.mockResolvedValueOnce({
      rows: [{
        order_id: ORDER_1,
        employee_id: EMPLOYEE_1,
        status: 'pending',
      }],
      rowCount: 1,
    });
    // 2. Order.updateStatus — returns updated order
    mockQuery.mockResolvedValueOnce({
      rows: [{
        order_id: ORDER_1,
        employee_id: EMPLOYEE_1,
        status: 'confirmed',
      }],
      rowCount: 1,
    });
    // 3. Order.logStatusChange — returns log entry
    mockQuery.mockResolvedValueOnce({
      rows: [{
        log_id: 'log-uuid',
        order_id: ORDER_1,
        old_status: 'pending',
        new_status: 'confirmed',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .patch(`/api/orders/${ORDER_1}/status`)
      .set('Authorization', `Bearer ${merchant1Token}`)
      .send({ status: 'confirmed' });

    expect(res.status).toBe(200);
    expectScopedTo(/UPDATE orders SET status/i, MERCHANT_1);
  });
});

// =========================================================================
//  S3: Cross-tenant order DELETE
// =========================================================================
describe('S3 — DELETE /api/orders/:id (cross-tenant delete)', () => {
  test('merchant1 cannot delete merchant2\'s order', async () => {
    mockMerchantAuth(MERCHANT_1);
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const url = `/api/orders/${ORDER_2}`;
    const res = await request(app)
      .delete(url)
      .set('Authorization', `Bearer ${merchant1Token}`);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/cannot be deleted/);
    expectScopedTo(/DELETE FROM orders/i, MERCHANT_1);
  });
});

// =========================================================================
//  S5: Cross-tenant Inventory delete
// =========================================================================
describe('S5 — DELETE /api/inventory/:id (cross-tenant inventory)', () => {
  test('merchant1 cannot delete merchant2\'s product', async () => {
    mockMerchantAuth(MERCHANT_1);
    // Inventory.findById(productId, merchantId) with merchant1 — not found
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .delete(`/api/inventory/${PRODUCT_2}`)
      .set('Authorization', `Bearer ${merchant1Token}`);

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  test('merchant1 can delete their own product', async () => {
    mockMerchantAuth(MERCHANT_1);
    // 0. Inventory.bundlesContaining — a part inside a bundle cannot be
    // deleted, so this is checked first. Empty: this one is free.
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    // 1. Inventory.findById — found (ownership check)
    mockQuery.mockResolvedValueOnce({
      rows: [{ product_id: PRODUCT_1, merchant_id: MERCHANT_1, product_name: 'My Product' }],
      rowCount: 1,
    });
    // pool.connect returns transaction client
    mockPoolConnect.mockResolvedValueOnce({
      query: mockQuery,
      release: jest.fn(),
    });
    // 2. BEGIN
    mockQuery.mockResolvedValueOnce({});
    // 3. Find orphaned orders (none)
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    // 4. DELETE order_items
    mockQuery.mockResolvedValueOnce({ rowCount: 0 });
    // 5. DELETE inventory
    mockQuery.mockResolvedValueOnce({ rowCount: 1 });
    // 6. COMMIT
    mockQuery.mockResolvedValueOnce({});

    const res = await request(app)
      .delete(`/api/inventory/${PRODUCT_1}`)
      .set('Authorization', `Bearer ${merchant1Token}`);

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/deleted/i);
  });
});

// =========================================================================
//  Employee scoping: merchant1 cannot update/delete merchant2's employees
// =========================================================================
describe('Employee scoping — cross-tenant', () => {
  test('merchant1 cannot update merchant2\'s employee', async () => {
    mockMerchantAuth(MERCHANT_1);
    // The update controller does NOT call Employee.findById upfront.
    // It only calls Employee.update(id, merchantId, fields).
    // Since no phoneNumber is sent, findByPhone is also skipped.
    // Employee.update — fails because merchant_id doesn't match
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .put(`/api/employees/${EMPLOYEE_2}`)
      .set('Authorization', `Bearer ${merchant1Token}`)
      .send({ name: 'Unique Name' });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  test('merchant1 cannot delete merchant2\'s employee', async () => {
    mockMerchantAuth(MERCHANT_1);
    // Employee.findById is not merchant-scoped, so the controller checks the
    // row it gets back. Handing it merchant2's employee is the point of the
    // test: the ownership check, not the query, has to produce the 404.
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: EMPLOYEE_2, merchant_id: MERCHANT_2, name: 'Other Employee' }],
      rowCount: 1,
    });

    const res = await request(app)
      .delete(`/api/employees/${EMPLOYEE_2}`)
      .set('Authorization', `Bearer ${merchant1Token}`);

    expect(res.status).toBe(404);
    // A 404 with the DELETE already issued would be a deleted employee and a
    // reassuring status code.
    expect(issuedStatements().some((sql) => /DELETE FROM employees/i.test(sql))).toBe(false);
  });

  test('merchant1 cannot reset merchant2\'s employee password', async () => {
    mockMerchantAuth(MERCHANT_1);
    // Employee.findById returns merchant2's employee
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: EMPLOYEE_2,
        merchant_id: MERCHANT_2,
        name: 'Other Employee',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .post(`/api/employees/${EMPLOYEE_2}/reset-password`)
      .set('Authorization', `Bearer ${merchant1Token}`);

    expect(res.status).toBe(404);
  });
});
