/**
 * The per-salesman location log.
 *
 * The dashboard used to read one interleaved feed of everybody's pings. It now
 * reads a roster (GET /locations/summary) and then one salesman's pings at a
 * time (GET /locations/recent?employeeId=...), so each salesman paginates
 * independently instead of being slices of a merged list.
 */

process.env.JWT_SECRET = 'pinglog-test-jwt-secret';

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

const merchToken = jwt.sign({ id: 'merchant-uuid-1', role: 'merchant' }, process.env.JWT_SECRET, { expiresIn: '7d' });
const empToken = jwt.sign({ id: 'employee-uuid-1', role: 'employee' }, process.env.JWT_SECRET, { expiresIn: '7d' });
const MERCH_AUTH = ['Authorization', `Bearer ${merchToken}`];
const EMP_AUTH = ['Authorization', `Bearer ${empToken}`];

const EMPLOYEE_ID = '44444444-4444-4444-8444-444444444444';

const merchantRow = () => ({
  rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test Co', country_code: 'IN', dial_code: '+91' }],
  rowCount: 1,
});

const employeeRow = () => ({
  rows: [{
    employee_id: 'employee-uuid-1', merchant_id: 'merchant-uuid-1', status: 'active',
    name: 'Asha', phone_number: '+911234', login_start_time: '00:00:00',
    country_code: 'IN', dial_code: '+91', is_tracking: true,
  }],
  rowCount: 1,
});

/** Auth, then the count and data halves of queryPaginated. */
function primePaginated() {
  mockQuery
    .mockResolvedValueOnce(merchantRow())
    .mockResolvedValueOnce({ rows: [{ total: '0' }], rowCount: 1 })
    .mockResolvedValueOnce({ rows: [], rowCount: 0 });
}

/** The data query — the only one with an ORDER BY. */
function dataQuery() {
  const call = mockQuery.mock.calls.find(
    ([sql]) => typeof sql === 'string' && /ORDER BY/i.test(sql)
  );
  if (!call) throw new Error('no data query was issued');
  return { sql: call[0], params: call[1] };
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
//  ROSTER
// =========================================================================
describe('GET /api/locations/summary', () => {
  test('requires a merchant', async () => {
    expect((await request(app).get('/api/locations/summary')).status).toBe(401);

    mockQuery.mockResolvedValueOnce(employeeRow());
    const asEmployee = await request(app).get('/api/locations/summary').set(...EMP_AUTH);
    expect(asEmployee.status).toBe(401);
  });

  test('returns one row per salesman with a count and last-seen time', async () => {
    mockQuery.mockResolvedValueOnce(merchantRow()).mockResolvedValueOnce({
      rows: [
        { employee_id: EMPLOYEE_ID, employee_name: 'Asha', is_tracking: true, ping_count: '42', last_timestamp: '2026-03-09T18:40:00Z' },
        { employee_id: 'other-id', employee_name: 'Ravi', is_tracking: false, ping_count: '7', last_timestamp: '2026-03-08T09:05:00Z' },
      ],
      rowCount: 2,
    });

    const res = await request(app).get('/api/locations/summary').set(...MERCH_AUTH);

    expect(res.status).toBe(200);
    expect(res.body.salesmen).toHaveLength(2);
    // COUNT() comes back from pg as a string; the panel does arithmetic on it.
    expect(res.body.salesmen[0].ping_count).toBe(42);
    expect(typeof res.body.salesmen[0].ping_count).toBe('number');
    expect(res.body.salesmen[0].employee_name).toBe('Asha');
  });

  test('groups by employee and orders by most recent activity', async () => {
    mockQuery.mockResolvedValueOnce(merchantRow()).mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await request(app).get('/api/locations/summary').set(...MERCH_AUTH);

    const [sql, params] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(sql).toMatch(/GROUP BY/i);
    expect(sql).toMatch(/ORDER BY MAX\(ll\.timestamp\) DESC/i);
    expect(sql).toMatch(/e\.merchant_id = \$1/);
    expect(params).toContain('merchant-uuid-1');
  });

  // An INNER join: a salesman who has never reported has nothing to show and
  // would otherwise appear with a null last-seen.
  test('excludes salesmen with no pings', async () => {
    mockQuery.mockResolvedValueOnce(merchantRow()).mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await request(app).get('/api/locations/summary').set(...MERCH_AUTH);

    const [sql] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(sql).not.toMatch(/LEFT JOIN location_logs/i);
    expect(sql).toMatch(/JOIN location_logs/i);
  });
});

// =========================================================================
//  PER-SALESMAN PINGS
// =========================================================================
describe('GET /api/locations/recent?employeeId=', () => {
  test('narrows the query to that salesman', async () => {
    primePaginated();
    const res = await request(app)
      .get(`/api/locations/recent?employeeId=${EMPLOYEE_ID}&page=1&limit=10`)
      .set(...MERCH_AUTH);

    expect(res.status).toBe(200);
    const { sql, params } = dataQuery();
    expect(sql).toMatch(/ll\.employee_id = \$2/);
    expect(params).toContain(EMPLOYEE_ID);
  });

  // The merchant predicate stays regardless, so another merchant's employee id
  // simply matches nothing rather than leaking their pings.
  test('keeps the merchant scope alongside the filter', async () => {
    primePaginated();
    await request(app)
      .get(`/api/locations/recent?employeeId=${EMPLOYEE_ID}&page=1&limit=10`)
      .set(...MERCH_AUTH);

    const { sql, params } = dataQuery();
    expect(sql).toMatch(/e\.merchant_id = \$1/);
    expect(params[0]).toBe('merchant-uuid-1');
  });

  test('without the filter, every salesman is included', async () => {
    primePaginated();
    await request(app).get('/api/locations/recent?page=1&limit=10').set(...MERCH_AUTH);

    const { sql, params } = dataQuery();
    // Matching on the bound predicate, not on `ll.employee_id` alone — the
    // JOIN condition itself reads `ll.employee_id = e.employee_id`.
    expect(sql).not.toMatch(/ll\.employee_id = \$/);
    expect(params).toEqual(['merchant-uuid-1', 10, 0]);
  });

  // employee_id is a UUID column; a malformed value would make Postgres raise
  // a type error that surfaces as a 500.
  test.each(['not-a-uuid', '1 OR 1=1', '', '../../etc/passwd'])(
    'rejects the malformed employeeId %p with a 400',
    async (bad) => {
      mockQuery.mockResolvedValueOnce(merchantRow());
      const res = await request(app)
        .get(`/api/locations/recent?page=1&limit=10&employeeId=${encodeURIComponent(bad)}`)
        .set(...MERCH_AUTH);

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/employee/i);
    }
  );

  test('a malformed employeeId reaches no query', async () => {
    mockQuery.mockResolvedValueOnce(merchantRow());
    await request(app)
      .get('/api/locations/recent?page=1&limit=10&employeeId=nope')
      .set(...MERCH_AUTH);

    const dataCalls = mockQuery.mock.calls.filter(
      ([sql]) => typeof sql === 'string' && /location_logs/i.test(sql)
    );
    expect(dataCalls).toHaveLength(0);
  });

  test('asking only for one salesman still returns the paginated shape', async () => {
    // Without employeeId counting as a pagination signal, this would fall into
    // the unpaginated branch and quietly ignore the filter.
    primePaginated();
    const res = await request(app)
      .get(`/api/locations/recent?employeeId=${EMPLOYEE_ID}`)
      .set(...MERCH_AUTH);

    expect(res.body).toHaveProperty('total');
    expect(dataQuery().sql).toMatch(/ll\.employee_id = \$2/);
  });

  test('pings are newest first and deterministic', async () => {
    primePaginated();
    await request(app).get('/api/locations/recent?page=1&limit=10').set(...MERCH_AUTH);

    // Two pings can share a timestamp to the millisecond; without the log_id
    // tiebreaker one could appear on two pages while another never does.
    expect(dataQuery().sql).toMatch(/ll\.timestamp DESC, ll\.log_id/i);
  });

  test('is closed to employees', async () => {
    mockQuery.mockResolvedValueOnce(employeeRow());
    const res = await request(app)
      .get(`/api/locations/recent?employeeId=${EMPLOYEE_ID}`)
      .set(...EMP_AUTH);

    expect(res.status).toBe(401);
  });
});
