/**
 * Optional remarks on an order.
 *
 * A salesman can attach a free-text note when placing an order; the merchant
 * can edit or clear it afterwards. These cover the boundary cases that decide
 * what actually lands in the column: blank vs absent vs whitespace, and the
 * difference between "leave it alone" and "clear it".
 */

process.env.JWT_SECRET = 'remarks-test-jwt-secret';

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
    runInTransaction: async (cb) => cb({ query: fn, release: jest.fn() }),
    runMigrations: jest.fn().mockResolvedValue(),
  };
});

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app, server } = require('../src/app');

const empToken = jwt.sign({ id: 'employee-uuid-1', role: 'employee' }, process.env.JWT_SECRET, { expiresIn: '7d' });
const merchToken = jwt.sign({ id: 'merchant-uuid-1', role: 'merchant' }, process.env.JWT_SECRET, { expiresIn: '7d' });
const EMP_AUTH = ['Authorization', `Bearer ${empToken}`];
const MERCH_AUTH = ['Authorization', `Bearer ${merchToken}`];

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const ORDER_ID = '22222222-2222-4222-8222-222222222222';
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333';

const employeeRow = () => ({
  rows: [{
    employee_id: 'employee-uuid-1', merchant_id: 'merchant-uuid-1', status: 'active',
    name: 'Asha', phone_number: '+911234', login_start_time: '00:00:00',
    country_code: 'IN', dial_code: '+91', is_tracking: true,
  }],
  rowCount: 1,
});

const merchantRow = () => ({
  rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test Co', country_code: 'IN', dial_code: '+91' }],
  rowCount: 1,
});

/** Queue every round-trip POST /api/orders makes, in order. */
function primePlaceOrder() {
  mockQuery
    .mockResolvedValueOnce(employeeRow())                                   // auth
    .mockResolvedValueOnce({                                               // Client.findById
      rows: [{ client_id: CLIENT_ID, business_name: 'Ramesh Store', phone_number: '+919811223344', address: '12 MG Road', is_active: true }],
      rowCount: 1,
    })
    .mockResolvedValueOnce({ rows: [{ order_id: ORDER_ID, status: 'pending' }], rowCount: 1 })  // Order.create
    .mockResolvedValueOnce({ rows: [{ product_id: PRODUCT_ID, price: '10.00', product_name: 'Bolt' }], rowCount: 1 }) // deductStock
    .mockResolvedValueOnce({ rows: [{ order_item_id: 'oi-1', quantity: 1 }], rowCount: 1 });    // OrderItem.create
}

const placeOrder = (body) =>
  request(app).post('/api/orders').set(...EMP_AUTH)
    .send({ clientId: CLIENT_ID, items: [{ productId: PRODUCT_ID, quantity: 1 }], ...body });

/** The params of the INSERT INTO orders call. */
function insertParams() {
  const call = mockQuery.mock.calls.find(
    ([sql]) => typeof sql === 'string' && /INSERT INTO orders/i.test(sql)
  );
  if (!call) throw new Error('no INSERT INTO orders was issued');
  return call[1];
}

beforeEach(() => {
  jest.resetAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
});

afterAll((done) => {
  if (server.listening) server.close(done);
  else done();
});

describe('placing an order with remarks', () => {
  test('stores the note', async () => {
    primePlaceOrder();
    const res = await placeOrder({ remarks: 'Shop shut, left with the neighbour' });

    expect(res.status).toBe(201);
    expect(insertParams()).toContain('Shop shut, left with the neighbour');
  });

  test('remarks are optional — an order without them still succeeds', async () => {
    primePlaceOrder();
    const res = await placeOrder({});

    expect(res.status).toBe(201);
    // NULL, not '', so "has remarks" is one check everywhere downstream.
    expect(insertParams()[3]).toBeNull();
  });

  test.each([
    ['an empty string', ''],
    ['only whitespace', '   \n  '],
    ['explicit null', null],
  ])('%s is stored as NULL', async (_label, remarks) => {
    primePlaceOrder();
    const res = await placeOrder({ remarks });

    expect(res.status).toBe(201);
    expect(insertParams()[3]).toBeNull();
  });

  test('surrounding whitespace is trimmed', async () => {
    primePlaceOrder();
    await placeOrder({ remarks: '   call before 6pm   ' });

    expect(insertParams()[3]).toBe('call before 6pm');
  });

  test('line breaks inside the note are kept', async () => {
    primePlaceOrder();
    await placeOrder({ remarks: 'line one\nline two' });

    expect(insertParams()[3]).toBe('line one\nline two');
  });

  test('accepts a note at exactly the limit', async () => {
    primePlaceOrder();
    const res = await placeOrder({ remarks: 'x'.repeat(500) });

    expect(res.status).toBe(201);
  });

  test('rejects a note past the limit', async () => {
    mockQuery.mockResolvedValueOnce(employeeRow());
    const res = await placeOrder({ remarks: 'x'.repeat(501) });

    expect(res.status).toBe(400);
    expect(res.body.error || JSON.stringify(res.body)).toMatch(/500 characters/i);
  });

  test('a rejected note writes nothing', async () => {
    mockQuery.mockResolvedValueOnce(employeeRow());
    await placeOrder({ remarks: 'x'.repeat(501) });

    const inserts = mockQuery.mock.calls.filter(
      ([sql]) => typeof sql === 'string' && /INSERT INTO orders/i.test(sql)
    );
    expect(inserts).toHaveLength(0);
  });
});

describe('editing remarks as the merchant', () => {
  /** Queue auth + the findByIdForUpdate lookup that precedes the update. */
  function primeEdit() {
    mockQuery
      .mockResolvedValueOnce(merchantRow())
      .mockResolvedValueOnce({
        rows: [{ order_id: ORDER_ID, status: 'pending', client_id: CLIENT_ID }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ order_id: ORDER_ID, status: 'pending', remarks: 'updated' }],
        rowCount: 1,
      });
  }

  /** The params of the UPDATE orders ... SET call. */
  function updateCall() {
    return mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && /UPDATE orders SET/i.test(sql) && /remarks/.test(sql)
    );
  }

  test('rewrites the note', async () => {
    primeEdit();
    const res = await request(app)
      .put(`/api/orders/${ORDER_ID}`).set(...MERCH_AUTH)
      .send({ remarks: 'Customer rescheduled to Friday' });

    expect(res.status).toBe(200);
    expect(updateCall()[1]).toContain('Customer rescheduled to Friday');
  });

  // Clearing the box is an edit in its own right, so '' must reach the column
  // as NULL rather than being read as "leave this field alone".
  test('an empty string clears the note', async () => {
    primeEdit();
    const res = await request(app)
      .put(`/api/orders/${ORDER_ID}`).set(...MERCH_AUTH)
      .send({ remarks: '' });

    expect(res.status).toBe(200);
    const call = updateCall();
    expect(call).toBeDefined();
    expect(call[0]).toMatch(/remarks = \$/);
    expect(call[1][0]).toBeNull();
  });

  test('omitting remarks leaves the column untouched', async () => {
    primeEdit();
    await request(app)
      .put(`/api/orders/${ORDER_ID}`).set(...MERCH_AUTH)
      .send({ clientId: CLIENT_ID });

    // No remarks key in the UPDATE at all.
    const anyUpdate = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && /UPDATE orders SET/i.test(sql)
    );
    expect(anyUpdate[0]).not.toMatch(/remarks/);
  });

  test('rejects an over-long note', async () => {
    mockQuery.mockResolvedValueOnce(merchantRow());
    const res = await request(app)
      .put(`/api/orders/${ORDER_ID}`).set(...MERCH_AUTH)
      .send({ remarks: 'x'.repeat(501) });

    expect(res.status).toBe(400);
  });
});
