/**
 * API Integration Tests
 *
 * Tests the full HTTP layer — routing, middleware (auth, rate limiting),
 * input validation, error handling, and response formatting.
 *
 * These tests mock the database layer so they don't require PostgreSQL.
 */

// ─── Globals & Mocks (must be before all requires) ────────────────────

// app.js only calls start() when run as a program, so requiring it here binds
// no port and supertest works against the exported app directly. No magic port
// numbers, and no EADDRINUSE to swallow.

// Use a deterministic JWT secret so tokens generated in tests are valid.
process.env.JWT_SECRET = 'integration-test-jwt-secret';

// Client-creation tests exercise the real storage module, which writes to disk.
// Point it at a throwaway directory — set before any require, because
// utils/storage reads UPLOAD_DIR once at module load — so a test run never
// litters backend-server/uploads.
const os = require('os');
const nodePath = require('path');
const nodeFs = require('fs');
const TEST_UPLOAD_DIR = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), 'salesman-uploads-'));
process.env.UPLOAD_DIR = TEST_UPLOAD_DIR;

jest.mock('dotenv', () => ({
  config: jest.fn(),
}));

// Mock Socket.io to prevent real socket connections during tests
// Track emit calls so we can assert on Socket.io event flow.
let mockSocketEmit;
let mockSocketTo;

jest.mock('socket.io', () => {
  const EventEmitter = require('events');
  mockSocketEmit = jest.fn();
  mockSocketTo = jest.fn().mockReturnValue({ emit: mockSocketEmit });
  class MockServer extends EventEmitter {
    constructor() { super(); }
    on() { return this; }
    to(...args) { return mockSocketTo(...args); }
    use(fn) { fn({ handshake: { auth: {} } }, () => {}); return this; }
  }
  return { Server: MockServer };
});

// Every model now goes through the single `queryWithClient` helper, so one mock
// function is enough. runInTransaction is mocked to the real BEGIN/COMMIT shape
// so tests can still assert on rollback.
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

// ─── Imports ──────────────────────────────────────────────────────────

const request = require('supertest');
const jwt = require('jsonwebtoken');

// Must require app after mocks are set up
const { app, server, io } = require('../src/app');
const locationController = require('../src/controllers/locationController');

// ─── Test tokens ──────────────────────────────────────────────────────

const merchantToken = jwt.sign(
  { id: 'merchant-uuid-1', role: 'merchant' },
  process.env.JWT_SECRET,
  { expiresIn: '7d' }
);

const employeeToken = jwt.sign(
  { id: 'employee-uuid-1', role: 'employee' },
  process.env.JWT_SECRET,
  { expiresIn: '7d' }
);

const invalidToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.invalid';

// ─── Test lifecycle ───────────────────────────────────────────────────

// The server was never started (see the note at the top), but close it anyway
// so the suite stays correct if that ever changes.
afterAll((done) => {
  nodeFs.rmSync(TEST_UPLOAD_DIR, { recursive: true, force: true });
  if (server.listening) server.close(done);
  else done();
});

beforeEach(() => {
  jest.resetAllMocks(); // clears call history AND pending mock implementations
  // Make mockQuery return empty by default so un-mocked calls don't crash
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  // Restore pool.connect to return a transaction client backed by mockQuery
  mockPoolConnect.mockResolvedValue({ query: mockQuery, release: jest.fn() });
  mockTxControl.mockResolvedValue({ rows: [], rowCount: 0 });
  // Restore Socket.io mock behavior (resetAllMocks clears mockReturnValue)
  mockSocketTo.mockReturnValue({ emit: mockSocketEmit });
});

// =========================================================================
//  HEALTH CHECK
// =========================================================================
describe('GET /api/health', () => {
  test('returns 200 with status ok', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('status', 'ok');
    expect(res.body).toHaveProperty('timestamp');
    expect(res.body).toHaveProperty('uptime');
    expect(typeof res.body.uptime).toBe('number');
  });
});

// =========================================================================
//  404 HANDLER
// =========================================================================
describe('404 Handler', () => {
  test('returns 404 for unknown routes', async () => {
    const res = await request(app).get('/api/nonexistent');
    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty('error');
    expect(res.body.error).toContain('not found');
  });

  test('returns 404 for unknown routes with other methods', async () => {
    const res = await request(app).post('/api/nonexistent');
    expect(res.status).toBe(404);
  });
});

// =========================================================================
//  AUTH — Merchant Registration
// =========================================================================
describe('POST /api/auth/merchant/register', () => {
  test('returns 400 when required fields are missing', async () => {
    const res = await request(app)
      .post('/api/auth/merchant/register')
      .send({ email: 'test@test.com' });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
  });

  test('returns 400 when all fields are missing', async () => {
    const res = await request(app)
      .post('/api/auth/merchant/register')
      .send({});

    expect(res.status).toBe(400);
  });

  test('returns 409 when email already exists', async () => {
    // Merchant.findByEmail returns an existing merchant
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'existing-uuid', email: 'existing@test.com', password_hash: 'hash' }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/auth/merchant/register')
      .send({ businessName: 'Test Store', email: 'existing@test.com', password: 'a-long-enough-passphrase' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already exists/i);
  });

  test('returns 201 on successful registration', async () => {
    // Step 1: Merchant.findByEmail returns null
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    // Step 2: Merchant.create returns the new merchant
    mockQuery.mockResolvedValueOnce({
      rows: [{
        merchant_id: 'new-merchant-uuid',
        business_name: 'New Store',
        email: 'new@test.com',
        login_start_time: '08:00:00',
        created_at: new Date().toISOString(),
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/auth/merchant/register')
      .send({ businessName: 'New Store', email: 'new@test.com', password: 'securePassword123', loginStartTime: '08:00' });

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('token');
    expect(res.body).toHaveProperty('merchant');
    expect(res.body.merchant.businessName).toBe('New Store');
    expect(res.body.message).toMatch(/created/i);
  });
});

// =========================================================================
//  AUTH — Merchant Login
// =========================================================================
describe('POST /api/auth/merchant/login', () => {
  test('returns 400 when email or password is missing', async () => {
    const res = await request(app)
      .post('/api/auth/merchant/login')
      .send({ email: 'test@test.com' });

    expect(res.status).toBe(400);
  });

  test('returns 401 when password is wrong', async () => {
    // Merchant.findByEmail returns a merchant with a hash we won't match
    mockQuery.mockResolvedValueOnce({
      rows: [{
        merchant_id: 'merchant-uuid-1',
        business_name: 'Test Store',
        email: 'test@test.com',
        password_hash: '$2a$12$xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
        login_start_time: '08:00:00',
        created_at: new Date().toISOString(),
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/auth/merchant/login')
      .send({ email: 'test@test.com', password: 'wrongpassword' });

    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/invalid/i);
  });
});

// =========================================================================
//  AUTH — Employee Login
// =========================================================================
describe('POST /api/auth/employee/login', () => {
  test('returns 400 when phone or password is missing', async () => {
    const res = await request(app)
      .post('/api/auth/employee/login')
      .send({ password: 'test123' });

    expect(res.status).toBe(400);
  });

  test('returns 401 when employee not found', async () => {
    // The route has timeRestriction middleware BEFORE loginEmployee.
    // enforceTimeRestriction calls Employee.findOneByPhone if phoneNumber is in
    // body. It finds nothing, calls next(), then loginEmployee looks again.
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    const res = await request(app)
      .post('/api/auth/employee/login')
      .send({ phoneNumber: '+919999999999', password: 'test123' });

    expect(res.status).toBe(401);
  });

  // Phone numbers are unique platform-wide (migration 015), so the number is a
  // complete identifier. The old flow answered 409 requiresEmployeeCode when a
  // number matched several merchants and made the app reveal a second field;
  // that state is now unreachable, and these pin it shut. Without them, a
  // future change that relaxed the constraint would quietly resurrect a login
  // screen nobody tests.
  test('a phone number alone is enough — never asks for an employee code', async () => {
    const bcrypt = require('bcryptjs');
    const password = 'salesman-password-1';
    mockQuery.mockResolvedValue({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        name: 'Solo',
        phone_number: '+919876543210',
        employee_code: 'SLM-ABC123',
        password_hash: bcrypt.hashSync(password, 4),
        status: 'active',
        token_version: 0,
        failed_login_attempts: 0,
        lockout_until: null,
        login_start_time: '00:00:00',
        timezone: 'Asia/Kolkata',
        country_code: 'IN',
        dial_code: '+91',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/auth/employee/login')
      .send({ phoneNumber: '+919876543210', password });

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('token');
    expect(res.body.requiresEmployeeCode).toBeUndefined();
  });

  test('an employeeCode in the body is ignored, not rejected', async () => {
    // The app no longer sends one, but a build still out in the field might.
    // Rejecting it would lock those installs out over a field that is now
    // decorative, so the login resolves on the phone number and pays the code
    // no attention — here it is a code belonging to nobody.
    const bcrypt = require('bcryptjs');
    const password = 'salesman-password-2';
    mockQuery.mockResolvedValue({
      rows: [{
        employee_id: 'employee-uuid-2',
        merchant_id: 'merchant-uuid-1',
        name: 'Old Build',
        phone_number: '+919876543210',
        employee_code: 'SLM-REAL01',
        password_hash: bcrypt.hashSync(password, 4),
        status: 'active',
        token_version: 0,
        failed_login_attempts: 0,
        lockout_until: null,
        login_start_time: '00:00:00',
        timezone: 'Asia/Kolkata',
        country_code: 'IN',
        dial_code: '+91',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/auth/employee/login')
      .send({ phoneNumber: '+919876543210', employeeCode: 'SLM-NOBODY', password });

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('token');
  });
});

// =========================================================================
//  AUTH MIDDLEWARE — Token validation
// =========================================================================
describe('Authentication Middleware', () => {
  test('returns 401 when no token is provided', async () => {
    const res = await request(app).get('/api/employees');
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/no token/i);
  });

  test('returns 401 when token is invalid', async () => {
    const res = await request(app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${invalidToken}`);

    expect(res.status).toBe(401);
  });

  test('returns 401 for tampered token', async () => {
    const tampered = merchantToken.slice(0, -10) + 'TAMPERED';
    const res = await request(app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${tampered}`);

    expect(res.status).toBe(401);
  });

  test('passes through with valid merchant token', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{
        merchant_id: 'merchant-uuid-1',
        business_name: 'Test Store',
        email: 'test@test.com',
        login_start_time: '08:00:00',
        created_at: new Date().toISOString(),
      }],
      rowCount: 1,
    });
    // Employee.findByMerchant (the actual route handler — list employees)
    mockQuery.mockResolvedValueOnce({
      rows: [
        { employee_id: 'emp-1', name: 'John', phone_number: '+911234567890', status: 'active' },
      ],
      rowCount: 1,
    });

    const res = await request(app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${merchantToken}`);

    expect(res.status).toBe(200);
    expect(res.body.employees).toHaveLength(1);
  });

  test('employee token is rejected on merchant-only routes', async () => {
    const res = await request(app)
      .post('/api/employees')
      .set('Authorization', `Bearer ${employeeToken}`);

    expect(res.status).toBe(401);
  });
});

// =========================================================================
//  EMPLOYEES
// =========================================================================
describe('Employees API', () => {
  const authHeader = [`Authorization`, `Bearer ${merchantToken}`];

  test('POST /api/employees returns 400 when name or phone missing', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/employees')
      .set(...authHeader)
      .send({ name: 'John' });

    expect(res.status).toBe(400);
  });

  test('POST /api/employees returns 201 on success', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Employee.findByPhone — no existing employee
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    // Employee.create
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'emp-uuid-new',
        merchant_id: 'merchant-uuid-1',
        name: 'Rahul Sharma',
        phone_number: '+919876543210',
        employee_code: 'SLM-A3F8K2',
        status: 'active',
        assigned_region: 'North District',
        created_at: new Date().toISOString(),
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/employees')
      .set(...authHeader)
      .send({ name: 'Rahul Sharma', phoneNumber: '+919876543210', assignedRegion: 'North District' });

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('credentials');
    expect(res.body.credentials).toHaveProperty('password');
    expect(res.body.employee.employeeCode).toMatch(/^SLM-/);
  });

  test('POST /api/employees returns 409 for duplicate phone', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Employee.findByPhoneAnywhere — already exists
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'existing', phone_number: '+919876543210' }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/employees')
      .set(...authHeader)
      .send({ name: 'Rahul', phoneNumber: '+919876543210' });

    expect(res.status).toBe(409);
  });

  test('POST /api/employees refuses a number held under a different merchant', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Held by someone else entirely. Before migration 015 this was allowed,
    // which made a phone number an ambiguous login identifier.
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'someone-elses', merchant_id: 'merchant-uuid-2', phone_number: '+919876543210' }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/employees')
      .set(...authHeader)
      .send({ name: 'Rahul', phoneNumber: '+919876543210' });

    expect(res.status).toBe(409);
    // Says the number is taken, never by whom — that would leak another
    // merchant's roster to anyone able to guess phone numbers.
    expect(res.body.error).toMatch(/already registered/i);
    expect(res.body.error).not.toMatch(/merchant-uuid-2/);
  });

  test('POST /api/employees looks the number up platform-wide', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'new', name: 'Rahul', phone_number: '+919876543210', employee_code: 'SLM-ABC123', status: 'active' }],
      rowCount: 1,
    });

    await request(app)
      .post('/api/employees')
      .set(...authHeader)
      .send({ name: 'Rahul', phoneNumber: '9876543210' });

    const lookup = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && /SELECT \* FROM employees WHERE phone_number/i.test(sql)
    );
    expect(lookup).toBeDefined();
    // A merchant-scoped check would let the insert through and the platform
    // constraint would then surface as a 500 rather than a 409.
    expect(lookup[0]).not.toMatch(/merchant_id/);
  });

  test('PATCH /api/employees/:id/status returns 400 for invalid status', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .patch('/api/employees/550e8400-e29b-41d4-a716-446655440000/status')
      .set(...authHeader)
      .send({ status: 'invalid-status-value' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/status must be/i);
  });

  test('PATCH /api/employees/:id/status returns 200 on successful update', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Employee.updateStatus — now scoped by merchant_id in the SQL itself, so
    // the controller no longer needs a separate ownership read.
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'emp-uuid-1',
        merchant_id: 'merchant-uuid-1',
        name: 'Rahul Sharma',
        phone_number: '+919876543210',
        status: 'suspended',
        assigned_region: 'North District',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .patch('/api/employees/550e8400-e29b-41d4-a716-446655440000/status')
      .set(...authHeader)
      .send({ status: 'suspended' });

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/updated/i);
    expect(res.body.employee.status).toBe('suspended');

    // Defence in depth: the UPDATE must carry merchant_id, not rely on a
    // controller-side check that a future refactor could drop.
    //
    // Found by matching rather than by position — a status change is now
    // followed by an audit INSERT, so the last call is no longer this one.
    const [sql, params] = mockQuery.mock.calls.find(
      ([text]) => typeof text === 'string' && /UPDATE employees/i.test(text)
    );
    expect(sql).toMatch(/merchant_id/);
    expect(params).toContain('merchant-uuid-1');

    // Suspending also ends the salesman's sessions. Without it, reactivating
    // them later silently revives every token issued before the suspension —
    // including one on the phone that prompted it.
    expect(sql).toMatch(/token_version\s*=\s*token_version\s*\+/i);
    expect(params).toContain(1);
  });

  test('reactivating does not bump the token version', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'emp-uuid-1', merchant_id: 'merchant-uuid-1', name: 'Rahul Sharma', status: 'active' }],
      rowCount: 1,
    });

    await request(app)
      .patch('/api/employees/550e8400-e29b-41d4-a716-446655440000/status')
      .set(...authHeader)
      .send({ status: 'active' });

    const [, params] = mockQuery.mock.calls.find(
      ([text]) => typeof text === 'string' && /UPDATE employees/i.test(text)
    );
    // There is nothing to invalidate on the way back in, and bumping here
    // would sign out a salesman who was just restored.
    expect(params).toContain(0);
    expect(params).not.toContain(1);
  });

  test('PATCH /api/employees/:id/status returns 404 when employee not found', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Employee.updateStatus matches no row (wrong merchant, or no such employee)
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .patch('/api/employees/550e8400-e29b-41d4-a716-446655440000/status')
      .set(...authHeader)
      .send({ status: 'active' });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  test('GET /api/employees/:id returns 400 for non-UUID id', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .get('/api/employees/not-a-uuid')
      .set(...authHeader);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid employee id/i);
  });

  test('GET /api/employees/:id returns 200 on success', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Employee.findById
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: '550e8400-e29b-41d4-a716-446655440000',
        merchant_id: 'merchant-uuid-1',
        name: 'Rahul Sharma',
        phone_number: '+919876543210',
        status: 'active',
        assigned_region: 'North District',
        employee_code: 'SLM-A3F8K2',
        created_at: new Date().toISOString(),
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .get('/api/employees/550e8400-e29b-41d4-a716-446655440000')
      .set(...authHeader);

    expect(res.status).toBe(200);
    expect(res.body.employee).toBeDefined();
    expect(res.body.employee.name).toBe('Rahul Sharma');
    expect(res.body.employee.status).toBe('active');
    expect(res.body.employee.employee_code).toBe('SLM-A3F8K2');
  });

  test('GET /api/employees/:id returns 404 when employee not found', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Employee.findById returns empty
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .get('/api/employees/550e8400-e29b-41d4-a716-446655440000')
      .set(...authHeader);

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  test('GET /api/employees/locations returns data with valid token', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'emp-1',
        name: 'Rahul Sharma',
        phone_number: '+919876543210',
        status: 'active',
        latitude: '28.6123456',
        longitude: '77.2345678',
        last_location_time: new Date().toISOString(),
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .get('/api/employees/locations')
      .set(...authHeader);

    expect(res.status).toBe(200);
    expect(res.body.locations).toHaveLength(1);
    expect(res.body.locations[0]).toHaveProperty('name');
  });
});

// =========================================================================
//  INVENTORY
// =========================================================================
describe('Inventory API', () => {
  const authHeader = [`Authorization`, `Bearer ${merchantToken}`];

  test('GET /api/inventory/:id returns 400 for non-UUID id', async () => {
    // authenticateBoth → Merchant.findById
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .get('/api/inventory/not-a-uuid')
      .set(...authHeader);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid product id/i);
  });

  test('GET /api/inventory returns products', async () => {
    // authenticateBoth → Merchant.findById (merchant token)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Inventory.findByMerchant
    mockQuery.mockResolvedValueOnce({
      rows: [
        { product_id: 'p1', product_name: 'Cola', category: 'Beverages', quantity_available: 100, price: '20.00' },
        { product_id: 'p2', product_name: 'Chips', category: 'Snacks', quantity_available: 50, price: '10.00' },
      ],
      rowCount: 2,
    });

    const res = await request(app)
      .get('/api/inventory')
      .set(...authHeader);

    expect(res.status).toBe(200);
    expect(res.body.products).toHaveLength(2);
  });

  test('POST /api/inventory returns 400 when productName is missing', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/inventory')
      .set(...authHeader)
      .send({ price: 20 });

    expect(res.status).toBe(400);
  });

  test('POST /api/inventory creates product successfully', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Inventory.create calls queryWithClient which now routes to mockQuery
    mockQuery.mockResolvedValueOnce({
      rows: [{
        product_id: 'new-product-uuid',
        merchant_id: 'merchant-uuid-1',
        product_name: 'Coca-Cola 250ml',
        category: 'Beverages',
        quantity_available: 150,
        price: '20.00',
        last_updated: new Date().toISOString(),
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/inventory')
      .set(...authHeader)
      .send({ productName: 'Coca-Cola 250ml', category: 'Beverages', quantityAvailable: 150, price: 20.00 });

    expect(res.status).toBe(201);
  });

  // Deleting a product used to run a 40-line manual cascade that also deleted
  // any historical order left with no items. Migration 005 made
  // order_items.product_id nullable, so the FK's ON DELETE SET NULL handles it
  // and order history survives via the unit_price / product_name snapshots.
  test('DELETE /api/inventory/:id returns 200 on success', async () => {
    // authenticateMerchant → Merchant.findById
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Inventory.bundlesContaining — a part inside a bundle cannot be deleted,
    // so the controller checks before removing. Empty: not in any bundle.
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    // Inventory.delete — one scoped DELETE, returning the removed id
    mockQuery.mockResolvedValueOnce({
      rows: [{ product_id: '550e8400-e29b-41d4-a716-446655440000' }],
      rowCount: 1,
    });

    const res = await request(app)
      .delete('/api/inventory/550e8400-e29b-41d4-a716-446655440000')
      .set(...authHeader);

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/deleted/i);
  });

  test('DELETE /api/inventory/:id scopes the delete to the calling merchant', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Inventory.bundlesContaining — the controller now refuses to delete a
    // part that is inside a bundle. Empty: this one is not.
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({
      rows: [{ product_id: '550e8400-e29b-41d4-a716-446655440000' }],
      rowCount: 1,
    });

    await request(app)
      .delete('/api/inventory/550e8400-e29b-41d4-a716-446655440000')
      .set(...authHeader);

    // Found by matching, not by position: the delete is followed by an audit
    // INSERT, so "the last call" stopped being the statement under test.
    const [sql, params] = mockQuery.mock.calls.find(
      ([text]) => typeof text === 'string' && /DELETE FROM inventory/i.test(text)
    );
    expect(sql).toMatch(/merchant_id/);
    expect(params).toContain('merchant-uuid-1');
  });

  test('DELETE /api/inventory/:id never deletes orders or order_items', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Inventory.bundlesContaining — the controller now refuses to delete a
    // part that is inside a bundle. Empty: this one is not.
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({
      rows: [{ product_id: '550e8400-e29b-41d4-a716-446655440001' }],
      rowCount: 1,
    });

    const res = await request(app)
      .delete('/api/inventory/550e8400-e29b-41d4-a716-446655440001')
      .set(...authHeader);

    expect(res.status).toBe(200);

    const destructive = mockQuery.mock.calls.filter(
      ([sql]) => typeof sql === 'string'
        && (/DELETE FROM orders/i.test(sql) || /DELETE FROM order_items/i.test(sql))
    );
    expect(destructive).toHaveLength(0);
  });

  test('DELETE /api/inventory/:id returns 404 for another merchant\'s product', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Scoped DELETE matches nothing
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .delete('/api/inventory/550e8400-e29b-41d4-a716-446655440002')
      .set(...authHeader);

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  // ─── UPDATE PRODUCT ─────────────────────────────────────────────────

  test('PUT /api/inventory/:id returns 400 for non-UUID id', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .put('/api/inventory/not-a-uuid')
      .set(...authHeader)
      .send({ productName: 'Updated Cola' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid product id/i);
  });

  test('PUT /api/inventory/:id returns 400 for negative price', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .put('/api/inventory/550e8400-e29b-41d4-a716-446655440000')
      .set(...authHeader)
      .send({ productName: 'Cola', price: -5 });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/price must be/i);
  });

  test('PUT /api/inventory/:id returns 400 for negative quantity', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .put('/api/inventory/550e8400-e29b-41d4-a716-446655440000')
      .set(...authHeader)
      .send({ quantityAvailable: -1 });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/quantity must be/i);
  });

  test('PUT /api/inventory/:id returns 200 on successful update', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Inventory.update
    mockQuery.mockResolvedValueOnce({
      rows: [{
        product_id: '550e8400-e29b-41d4-a716-446655440000',
        merchant_id: 'merchant-uuid-1',
        product_name: 'Updated Cola',
        category: 'Beverages',
        quantity_available: 200,
        price: '25.00',
        last_updated: new Date().toISOString(),
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .put('/api/inventory/550e8400-e29b-41d4-a716-446655440000')
      .set(...authHeader)
      .send({ productName: 'Updated Cola', category: 'Beverages', quantityAvailable: 200, price: 25.00 });

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/updated/i);
    expect(res.body.product.product_name).toBe('Updated Cola');
  });

  test('PUT /api/inventory/:id returns 404 when product not found', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Inventory.update returns 0 rows (product not found)
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .put('/api/inventory/550e8400-e29b-41d4-a716-446655440000')
      .set(...authHeader)
      .send({ productName: 'Unknown Product' });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });
});

// =========================================================================
//  ORDERS
// =========================================================================
describe('Orders API', () => {
  const empAuth = [`Authorization`, `Bearer ${employeeToken}`];
  const merchantAuth = [`Authorization`, `Bearer ${merchantToken}`];

  test('POST /api/orders returns 401 when no token provided', async () => {
    const res = await request(app)
      .post('/api/orders')
      .send({ clientName: 'Test', items: [] });

    expect(res.status).toBe(401);
  });

  test('POST /api/orders returns 400 with missing fields', async () => {
    // authenticateEmployee → Employee.findById
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/orders')
      .set(...empAuth)
      .send({ clientName: 'Test Client' }); // missing items

    expect(res.status).toBe(400);
  });

  test('POST /api/orders returns 400 with empty items array', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/orders')
      .set(...empAuth)
      .send({ clientName: 'Test Client', items: [] });

    expect(res.status).toBe(400);
  });

  test('GET /api/orders/:id returns 400 for non-UUID id', async () => {
    // authenticateMerchant → Merchant.findById
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .get('/api/orders/not-a-uuid')
      .set(...merchantAuth);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid order id/i);
  });

  test('GET /api/orders/:id returns 200 on success', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Order.findById
    mockQuery.mockResolvedValueOnce({
      rows: [{
        order_id: '550e8400-e29b-41d4-a716-446655440000',
        employee_id: 'employee-uuid-1',
        employee_name: 'John',
        client_name: 'Ramesh General Store',
        client_contact: '+919811223344',
        status: 'pending',
        created_at: new Date().toISOString(),
      }],
      rowCount: 1,
    });
    // OrderItem.findByOrder
    mockQuery.mockResolvedValueOnce({
      rows: [{
        order_item_id: 'oi-uuid-1',
        order_id: '550e8400-e29b-41d4-a716-446655440000',
        product_id: 'product-uuid-1',
        product_name: 'Coca-Cola 250ml',
        quantity: 10,
        unit_price: '20.00',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .get('/api/orders/550e8400-e29b-41d4-a716-446655440000')
      .set(...merchantAuth);

    expect(res.status).toBe(200);
    expect(res.body.order).toBeDefined();
    expect(res.body.order.client_name).toBe('Ramesh General Store');
    expect(res.body.order.status).toBe('pending');
    expect(res.body.order.items).toHaveLength(1);
    expect(res.body.order.items[0].product_name).toBe('Coca-Cola 250ml');
    expect(res.body.order.items[0].quantity).toBe(10);
  });

  test('GET /api/orders/:id returns 404 when order not found', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Order.findById returns empty
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .get('/api/orders/550e8400-e29b-41d4-a716-446655440000')
      .set(...merchantAuth);

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  test('GET /api/orders returns orders for merchant', async () => {
    // authenticateMerchant → Merchant.findById
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Order.findByMerchant
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_id: 'o1', employee_name: 'John', client_name: 'Client A', status: 'pending', created_at: new Date().toISOString() }],
      rowCount: 1,
    });
    // OrderItem.findByOrders
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_id: 'o1', product_name: 'Cola', quantity: 5, unit_price: '20.00' }],
      rowCount: 1,
    });

    const res = await request(app)
      .get('/api/orders')
      .set(...merchantAuth);

    expect(res.status).toBe(200);
    expect(res.body.orders).toBeDefined();
  });

  test('PATCH /api/orders/:id/status returns 400 for invalid status', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .patch('/api/orders/550e8400-e29b-41d4-a716-446655440000/status')
      .set(...merchantAuth)
      .send({ status: 'invalid-status' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/status must be/i);
  });

  test('PATCH /api/orders/:id/status returns 200 on successful update', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Order.findById — returns current order (old status)
    mockQuery.mockResolvedValueOnce({
      rows: [{
        order_id: '550e8400-e29b-41d4-a716-446655440000',
        employee_id: 'employee-uuid-1',
        client_name: 'Test Client',
        status: 'pending',
        created_at: new Date().toISOString(),
      }],
      rowCount: 1,
    });
    // Order.updateStatus — returns updated order
    mockQuery.mockResolvedValueOnce({
      rows: [{
        order_id: '550e8400-e29b-41d4-a716-446655440000',
        employee_id: 'employee-uuid-1',
        client_name: 'Test Client',
        status: 'confirmed',
        created_at: new Date().toISOString(),
      }],
      rowCount: 1,
    });
    // Order.logStatusChange — returns log entry
    mockQuery.mockResolvedValueOnce({
      rows: [{
        log_id: 'log-uuid',
        order_id: '550e8400-e29b-41d4-a716-446655440000',
        old_status: 'pending',
        new_status: 'confirmed',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .patch('/api/orders/550e8400-e29b-41d4-a716-446655440000/status')
      .set(...merchantAuth)
      .send({ status: 'confirmed' });

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/updated/i);
    expect(res.body.order.status).toBe('confirmed');
  });

  test('PATCH /api/orders/:id/status returns 404 when order not found', async () => {
    // Merchant.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Order.findById returns empty (order not found)
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .patch('/api/orders/550e8400-e29b-41d4-a716-446655440000/status')
      .set(...merchantAuth)
      .send({ status: 'shipped' });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  // ─── Atomic Order Transaction Tests ─────────────────────────────────

  test('places order atomically — deducts stock, creates order + items', async () => {
    // Mock call sequence (all go through the shared mockQuery; BEGIN/COMMIT
    // are recorded on mockTxControl instead):
    //  1. Employee.findById           (auth middleware)
    //  2. Client.findById             (client ownership + active check)
    //  3. Order.create                (INSERT via queryWithClient + client)
    //  4. Inventory.deductStock       (UPDATE via queryWithClient + client)
    //  5. OrderItem.create            (INSERT via queryWithClient + client)

    // 1 — auth middleware
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });

    // Client.findById — orders name a client from the merchant's vetted book
    mockQuery.mockResolvedValueOnce({
      rows: [{
        client_id: 'client-uuid-1',
        merchant_id: 'merchant-uuid-1',
        business_name: 'Ramesh General Store',
        phone_number: '+919811223344',
        address: '12 MG Road',
        is_active: true,
      }],
      rowCount: 1,
    });

    // 3 — Order.create returns the new order
    mockQuery.mockResolvedValueOnce({
      rows: [{
        order_id: 'new-order-uuid',
        employee_id: 'employee-uuid-1',
        client_name: 'Ramesh General Store',
        client_contact: '+919811223344',
        status: 'pending',
        created_at: new Date().toISOString(),
      }],
      rowCount: 1,
    });

    // resolveLine → Inventory.findById. Name and price are read before any
    // stock moves now, so a line that names nothing real fails before
    // anything has been deducted.
    mockQuery.mockResolvedValueOnce({
      rows: [{
        product_id: 'product-uuid-1',
        merchant_id: 'merchant-uuid-1',
        product_name: 'Coca-Cola 250ml',
        quantity_available: 100,
        price: '20.00',
      }],
      rowCount: 1,
    });

    // 4 — Inventory.deductStock returns the updated product with price
    mockQuery.mockResolvedValueOnce({
      rows: [{
        product_id: 'product-uuid-1',
        product_name: 'Coca-Cola 250ml',
        quantity_available: 90,   // was 100, deducted 10
        price: '20.00',
      }],
      rowCount: 1,
    });

    // 5 — OrderItem.create returns the order item record
    mockQuery.mockResolvedValueOnce({
      rows: [{
        order_item_id: 'oi-uuid-1',
        order_id: 'new-order-uuid',
        product_id: 'product-uuid-1',
        quantity: 10,
        unit_price: '20.00',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/orders')
      .set(...empAuth)
      .send({
        clientId: '550e8400-e29b-41d4-a716-4466554400c1',
        items: [{ productId: 'product-uuid-1', quantity: 10 }],
      });

    expect(res.status).toBe(201);
    expect(res.body.message).toMatch(/placed/i);
    expect(res.body.order).toBeDefined();
    expect(res.body.order.status).toBe('pending');
    expect(res.body.order.items).toHaveLength(1);
    expect(res.body.order.items[0].product_id).toBe('product-uuid-1');
  });

  test('returns 400 with "Insufficient stock" when stock is too low', async () => {
    // Mock call sequence:
    //  1. Employee.findById       (auth middleware)
    //  2. Client.findById         (client ownership + active check)
    //  3. Order.create            (INSERT via queryWithClient + client)
    //  4. Inventory.deductStock   (UPDATE returns 0 rows — insufficient)
    //  5. Inventory.findById      (called by deductStock to get the product name)
    // ROLLBACK is recorded on mockTxControl.

    // 1 — auth middleware
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });

    // Client.findById — orders name a client from the merchant's vetted book
    mockQuery.mockResolvedValueOnce({
      rows: [{
        client_id: 'client-uuid-1',
        merchant_id: 'merchant-uuid-1',
        business_name: 'Ramesh General Store',
        phone_number: '+919811223344',
        address: '12 MG Road',
        is_active: true,
      }],
      rowCount: 1,
    });

    // 3 — Order.create returns the new order
    mockQuery.mockResolvedValueOnce({
      rows: [{
        order_id: 'order-uuid',
        employee_id: 'employee-uuid-1',
        client_name: 'Test',
        status: 'pending',
        created_at: new Date().toISOString(),
      }],
      rowCount: 1,
    });

    // resolveLine → Inventory.findById. Name and price are read before any
    // stock moves now, so a line that names nothing real fails before
    // anything has been deducted.
    mockQuery.mockResolvedValueOnce({
      rows: [{
        product_id: 'product-uuid-1',
        merchant_id: 'merchant-uuid-1',
        product_name: 'Coca-Cola 250ml',
        quantity_available: 2,
        price: '20.00',
      }],
      rowCount: 1,
    });

    // 4 — Inventory.deductStock: no rows returned (stock check failed)
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    // 5 — Inventory.findById (called internally by deductStock)
    mockQuery.mockResolvedValueOnce({
      rows: [{
        product_id: 'product-uuid-1',
        product_name: 'Coca-Cola 250ml',
        quantity_available: 2,
        price: '20.00',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/orders')
      .set(...empAuth)
      .send({
        clientId: '550e8400-e29b-41d4-a716-4466554400c1',
        items: [{ productId: 'product-uuid-1', quantity: 999 }],
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/insufficient stock/i);
    // The whole transaction must be rolled back — no partial order left behind.
    expect(mockTxControl).toHaveBeenCalledWith('ROLLBACK');
    expect(mockTxControl).not.toHaveBeenCalledWith('COMMIT');
  });
});

// =========================================================================
//  LOCATIONS
// =========================================================================
describe('Locations API', () => {
  const empAuth = [`Authorization`, `Bearer ${employeeToken}`];

  test('POST /api/locations returns 400 when coordinates missing', async () => {
    // authenticateEmployee → Employee.findById
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });
    // timeRestrictionMiddleware → Employee.findById (uses req.employeeId)
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'employee-uuid-1', merchant_id: 'merchant-uuid-1', login_start_time: '00:00:00' }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/locations')
      .set(...empAuth)
      .send({});

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/latitude|longitude/i);
  });

  test('POST /api/locations returns 400 for invalid coordinates', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'employee-uuid-1', merchant_id: 'merchant-uuid-1', login_start_time: '00:00:00' }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/locations')
      .set(...empAuth)
      .send({ latitude: 999, longitude: 77.2 });

    expect(res.status).toBe(400);
  });

  test('POST /api/locations/batch returns 400 for empty array', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'employee-uuid-1', merchant_id: 'merchant-uuid-1', login_start_time: '00:00:00' }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/locations/batch')
      .set(...empAuth)
      .send({ locations: [] });

    expect(res.status).toBe(400);
  });

  test('GET /api/locations/:employeeId returns 400 for non-UUID id', async () => {
    // authenticateBoth → Merchant.findById
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .get('/api/locations/not-a-uuid')
      .set('Authorization', `Bearer ${merchantToken}`);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid employee id/i);
  });

  test('POST /api/locations returns 201 on valid report', async () => {
    // Employee.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });
    // Employee.findById (time restriction middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'employee-uuid-1', merchant_id: 'merchant-uuid-1', login_start_time: '00:00:00' }],
      rowCount: 1,
    });
    // LocationLog.create
    mockQuery.mockResolvedValueOnce({
      rows: [{ log_id: 'log-uuid', employee_id: 'employee-uuid-1', latitude: '28.6123456', longitude: '77.2345678', timestamp: new Date().toISOString() }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/locations')
      .set(...empAuth)
      .send({ latitude: 28.6123456, longitude: 77.2345678 });

    expect(res.status).toBe(201);
    expect(res.body.message).toMatch(/recorded/i);
  });

  test('POST /api/locations/batch returns 201 with multiple locations', async () => {
    // 1 — Employee.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });
    // 2 — Employee.findById (time restriction middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'employee-uuid-1', merchant_id: 'merchant-uuid-1', login_start_time: '00:00:00' }],
      rowCount: 1,
    });
    // 3 — LocationLog.bulkCreate returns 2 inserted rows
    mockQuery.mockResolvedValueOnce({
      rows: [
        { log_id: 'log-1', employee_id: 'employee-uuid-1', latitude: '28.6123456', longitude: '77.2345678', timestamp: new Date().toISOString() },
        { log_id: 'log-2', employee_id: 'employee-uuid-1', latitude: '28.6300000', longitude: '77.2500000', timestamp: new Date().toISOString() },
      ],
      rowCount: 2,
    });

    const res = await request(app)
      .post('/api/locations/batch')
      .set(...empAuth)
      .send({
        locations: [
          { latitude: 28.6123456, longitude: 77.2345678 },
          { latitude: 28.6300000, longitude: 77.2500000 },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.message).toMatch(/recorded/i);
    expect(res.body.logs).toHaveLength(2);
    // Verify the count is mentioned in the message
    expect(res.body.message).toContain('2');
  });
});

// =========================================================================
//  SOCKET.IO REAL-TIME EMIT
// =========================================================================
describe('Socket.io emitLocationUpdate', () => {
  test('calls Employee.findById and emits location:update to merchant room', async () => {
    // Arrange: Employee.findById returns an employee with a merchant_id
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
      }],
      rowCount: 1,
    });

    // Act — the emit now carries the persisted row, so the dashboard can match
    // a live ping against the same record when it refetches page 1.
    locationController.emitLocationUpdate(io, 'employee-uuid-1', {
      log_id: 'log-uuid-1',
      latitude: 28.6123,
      longitude: 77.2345,
      timestamp: '2026-07-26T08:00:00.000Z',
    });

    // Wait for the async Employee.findById to resolve
    await Promise.resolve();
    await Promise.resolve(); // flush microtask queue

    // Assert: io.to was called with the correct room
    expect(mockSocketTo).toHaveBeenCalledWith('merchant-merchant-uuid-1');

    // Assert: emit was called with 'location:update' and the correct payload
    expect(mockSocketEmit).toHaveBeenCalledWith(
      'location:update',
      expect.objectContaining({
        logId: 'log-uuid-1',
        employeeId: 'employee-uuid-1',
        employeeName: 'John',
        latitude: 28.6123,
        longitude: 77.2345,
      })
    );

    // Timestamp should be an ISO string
    const emitCall = mockSocketEmit.mock.calls[0][1];
    expect(emitCall).toHaveProperty('timestamp');
    expect(new Date(emitCall.timestamp).toISOString()).toBe(emitCall.timestamp);
  });

  test('does not emit when employee is not found', async () => {
    // Employee.findById returns empty
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    locationController.emitLocationUpdate(io, 'unknown-employee', {
      log_id: 'log-uuid-2', latitude: 28.61, longitude: 77.23,
    });

    await Promise.resolve();
    await Promise.resolve(); // flush microtask queue

    // io.to should NOT have been called (no employee found)
    expect(mockSocketTo).not.toHaveBeenCalled();
    expect(mockSocketEmit).not.toHaveBeenCalled();
  });

  test('does not crash when io is null', () => {
    // Should not throw
    expect(() => {
      locationController.emitLocationUpdate(null, 'employee-uuid-1', {
        log_id: 'log-uuid-3', latitude: 28.61, longitude: 77.23,
      });
    }).not.toThrow();
  });

  test('does not emit when there is no persisted log row', () => {
    locationController.emitLocationUpdate(io, 'employee-uuid-1', undefined);
    expect(mockSocketTo).not.toHaveBeenCalled();
    expect(mockSocketEmit).not.toHaveBeenCalled();
  });

  test('POST /api/locations triggers Socket.io emit on valid report', async () => {
    const empAuth = [`Authorization`, `Bearer ${employeeToken}`];

    // Employee.findById (auth middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });
    // Employee.findById (time restriction middleware)
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        name: 'John',
        login_start_time: '00:00:00',
      }],
      rowCount: 1,
    });
    // LocationLog.create
    mockQuery.mockResolvedValueOnce({
      rows: [{
        log_id: 'log-uuid',
        employee_id: 'employee-uuid-1',
        latitude: '28.6123456',
        longitude: '77.2345678',
        timestamp: new Date().toISOString(),
      }],
      rowCount: 1,
    });
    // Employee.findById (called by emitLocationUpdate after response)
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        name: 'John',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/locations')
      .set(...empAuth)
      .send({ latitude: 28.6123456, longitude: 77.2345678 });

    expect(res.status).toBe(201);

    // Wait for the async emitLocationUpdate to complete
    await Promise.resolve();
    await Promise.resolve();

    // The Socket.io emit should have been triggered
    expect(mockSocketTo).toHaveBeenCalledWith('merchant-merchant-uuid-1');
    expect(mockSocketEmit).toHaveBeenCalledWith(
      'location:update',
      expect.objectContaining({
        logId: 'log-uuid',
        employeeId: 'employee-uuid-1',
        employeeName: 'John',
        // Values come straight off the stored row, so they arrive as the
        // strings pg returns for DECIMAL columns.
        latitude: '28.6123456',
        longitude: '77.2345678',
      })
    );
  });
});

// =========================================================================
//  RATE LIMITING
// =========================================================================
describe('Rate Limiting', () => {
  test('RateLimit headers are present on API responses', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['ratelimit-limit']).toBeDefined();
    expect(res.headers['ratelimit-remaining']).toBeDefined();
  });

  test('RateLimit headers present on auth routes', async () => {
    const res = await request(app)
      .post('/api/auth/merchant/login')
      .send({ email: 'test@test.com', password: 'test' });

    expect(res.headers['ratelimit-limit']).toBeDefined();
  });
});

// =========================================================================
//  SECURITY HEADERS (helmet)
// =========================================================================
describe('Security Headers', () => {
  test('helmet adds security headers', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['x-download-options']).toBe('noopen');
  });
});

// =========================================================================
//  CONSISTENT ERROR RESPONSE FORMAT
// =========================================================================
describe('Error Response Format', () => {
  test('all error responses have a consistent error field', async () => {
    // 400 — missing registration fields
    const res400 = await request(app)
      .post('/api/auth/merchant/register')
      .send({});
    expect(res400.body).toHaveProperty('error');

    // 401 — no auth token
    const res401 = await request(app).get('/api/employees');
    expect(res401.body).toHaveProperty('error');

    // 404 — unknown route
    const res404 = await request(app).get('/api/nonexistent');
    expect(res404.body).toHaveProperty('error');

    // 409 — duplicate email
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'existing', email: 'dup@test.com' }],
      rowCount: 1,
    });
    const res409 = await request(app)
      .post('/api/auth/merchant/register')
      .send({ businessName: 'Dup', email: 'dup@test.com', password: 'test123' });
    expect(res409.body).toHaveProperty('error');
  });
});

// =========================================================================
//  STOCK RECONCILIATION
//
//  Stock used to be deducted when an order was placed and never touched
//  again, so it drifted permanently out of sync the moment anyone cancelled,
//  edited or deleted an order. These tests pin the compensating behaviour.
// =========================================================================
describe('Stock reconciliation', () => {
  const merchantAuth = ['Authorization', `Bearer ${merchantToken}`];
  const ORDER_ID = '550e8400-e29b-41d4-a716-446655440000';

  const mockMerchantAuth = () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
  };

  /** Every `UPDATE inventory` issued, as { direction, quantity, productId }. */
  const stockAdjustments = () =>
    mockQuery.mock.calls
      .filter(([sql]) => typeof sql === 'string' && /UPDATE\s+inventory/i.test(sql))
      .map(([sql, params]) => ({
        direction: /quantity_available\s*\+\s*\$/.test(sql) ? 'restore'
          : /quantity_available\s*-\s*\$/.test(sql) ? 'deduct'
          : 'other',
        quantity: params[0],
        productId: params[1],
      }));

  const wroteStatusUpdate = () =>
    mockQuery.mock.calls.some(
      ([sql]) => typeof sql === 'string' && /UPDATE orders SET status/i.test(sql)
    );

  // ─── Cancel ───────────────────────────────────────────────────────────

  test('cancelling an order returns every item to stock', async () => {
    mockMerchantAuth();
    // Order.findByIdForUpdate
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_id: ORDER_ID, employee_id: 'employee-uuid-1', status: 'confirmed' }],
      rowCount: 1,
    });
    // OrderItem.findByOrder — two lines to give back
    mockQuery.mockResolvedValueOnce({
      rows: [
        { order_item_id: 'oi-1', product_id: 'product-1', quantity: 4 },
        { order_item_id: 'oi-2', product_id: 'product-2', quantity: 7 },
      ],
      rowCount: 2,
    });
    // Inventory.restoreStock ×2
    mockQuery.mockResolvedValueOnce({ rows: [{ product_id: 'product-1' }], rowCount: 1 });
    mockQuery.mockResolvedValueOnce({ rows: [{ product_id: 'product-2' }], rowCount: 1 });
    // Order.updateStatus
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_id: ORDER_ID, status: 'cancelled' }],
      rowCount: 1,
    });
    // Order.logStatusChange
    mockQuery.mockResolvedValueOnce({ rows: [{ log_id: 'log-1' }], rowCount: 1 });

    const res = await request(app)
      .patch(`/api/orders/${ORDER_ID}/status`)
      .set(...merchantAuth)
      .send({ status: 'cancelled' });

    expect(res.status).toBe(200);
    expect(stockAdjustments()).toEqual([
      { direction: 'restore', quantity: 4, productId: 'product-1' },
      { direction: 'restore', quantity: 7, productId: 'product-2' },
    ]);
    // Restock and status change must land together.
    expect(mockTxControl).toHaveBeenCalledWith('COMMIT');
  });

  test('a non-cancel status change leaves stock alone', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_id: ORDER_ID, employee_id: 'employee-uuid-1', status: 'confirmed' }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_id: ORDER_ID, status: 'shipped' }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ log_id: 'log-1' }], rowCount: 1 });

    const res = await request(app)
      .patch(`/api/orders/${ORDER_ID}/status`)
      .set(...merchantAuth)
      .send({ status: 'shipped' });

    expect(res.status).toBe(200);
    expect(stockAdjustments()).toHaveLength(0);
  });

  // ─── Status transition whitelist ──────────────────────────────────────

  test.each([
    ['delivered', 'pending'],
    ['cancelled', 'shipped'],
    ['delivered', 'cancelled'],
  ])('rejects the illegal transition %s -> %s', async (from, to) => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_id: ORDER_ID, employee_id: 'employee-uuid-1', status: from }],
      rowCount: 1,
    });

    const res = await request(app)
      .patch(`/api/orders/${ORDER_ID}/status`)
      .set(...merchantAuth)
      .send({ status: to });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/cannot/i);
    // Nothing written — which is also why `cancelled` can never restock twice.
    expect(stockAdjustments()).toHaveLength(0);
    expect(wroteStatusUpdate()).toBe(false);
  });

  test('rejects a no-op status change', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_id: ORDER_ID, employee_id: 'employee-uuid-1', status: 'shipped' }],
      rowCount: 1,
    });

    const res = await request(app)
      .patch(`/api/orders/${ORDER_ID}/status`)
      .set(...merchantAuth)
      .send({ status: 'shipped' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/already shipped/i);
    expect(wroteStatusUpdate()).toBe(false);
  });

  // ─── Edit ─────────────────────────────────────────────────────────────

  test('replacing the item list gives back the old stock and takes the new', async () => {
    mockMerchantAuth();
    // Order.findByIdForUpdate
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_id: ORDER_ID, employee_id: 'employee-uuid-1', status: 'pending' }],
      rowCount: 1,
    });
    // No Order.updateOrder query here: the request changes only the item list,
    // and client details now live on the clients row rather than the order.
    // OrderItem.findByOrder — the old line
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_item_id: 'oi-1', product_id: 'product-1', quantity: 3 }],
      rowCount: 1,
    });
    // Inventory.restoreStock (old line)
    mockQuery.mockResolvedValueOnce({ rows: [{ product_id: 'product-1' }], rowCount: 1 });
    // OrderItem.deleteByOrder
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    // Inventory.deductStock (new line)
    mockQuery.mockResolvedValueOnce({
      rows: [{ product_id: 'product-1', product_name: 'Cola', quantity_available: 88, price: '20.00' }],
      rowCount: 1,
    });
    // OrderItem.create
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_item_id: 'oi-2', product_id: 'product-1', quantity: 15, unit_price: '20.00' }],
      rowCount: 1,
    });
    // Order.touch
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_id: ORDER_ID, client_name: 'New Name', status: 'pending' }],
      rowCount: 1,
    });

    const res = await request(app)
      .put(`/api/orders/${ORDER_ID}`)
      .set(...merchantAuth)
      .send({
        items: [{ productId: 'product-1', quantity: 15 }],
      });

    expect(res.status).toBe(200);
    // Quantity went 3 -> 15: give back 3, then take 15. Net -12.
    expect(stockAdjustments()).toEqual([
      { direction: 'restore', quantity: 3, productId: 'product-1' },
      { direction: 'deduct', quantity: 15, productId: 'product-1' },
    ]);
  });

  test('an edit that fails mid-way rolls back, so the old items survive', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_id: ORDER_ID, employee_id: 'employee-uuid-1', status: 'pending' }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_item_id: 'oi-1', product_id: 'product-1', quantity: 3 }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ product_id: 'product-1' }], rowCount: 1 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    // resolveLine → Inventory.findById for the replacement line.
    mockQuery.mockResolvedValueOnce({
      rows: [{
        product_id: 'product-2',
        merchant_id: 'merchant-uuid-1',
        product_name: 'Cola',
        quantity_available: 2,
        price: '20.00',
      }],
      rowCount: 1,
    });
    // Inventory.deductStock — not enough stock
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    // Inventory.findById inside deductStock, for the error message
    mockQuery.mockResolvedValueOnce({
      rows: [{ product_id: 'product-2', product_name: 'Cola', quantity_available: 2 }],
      rowCount: 1,
    });

    const res = await request(app)
      .put(`/api/orders/${ORDER_ID}`)
      .set(...merchantAuth)
      .send({
        items: [{ productId: 'product-2', quantity: 999 }],
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/insufficient stock/i);
    // Client details, the item deletion and the stock moves all revert together.
    // This used to be two uncoordinated transactions: the client details were
    // already committed and the old items were already gone by this point.
    expect(mockTxControl).toHaveBeenCalledWith('ROLLBACK');
    expect(mockTxControl).not.toHaveBeenCalledWith('COMMIT');
  });

  test('PUT /api/orders/:id refuses to edit a shipped order', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({
      rows: [{ order_id: ORDER_ID, employee_id: 'employee-uuid-1', status: 'shipped' }],
      rowCount: 1,
    });

    const res = await request(app)
      .put(`/api/orders/${ORDER_ID}`)
      .set(...merchantAuth)
      .send({ clientId: '550e8400-e29b-41d4-a716-4466554400c1' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/cannot be edited/i);
    expect(stockAdjustments()).toHaveLength(0);
  });

  // ─── Delete ───────────────────────────────────────────────────────────

  test('deleting a cancelled order does NOT restock a second time', async () => {
    mockMerchantAuth();
    // Order.delete — scoped, only delivered/cancelled
    mockQuery.mockResolvedValueOnce({ rows: [{ order_id: ORDER_ID }], rowCount: 1 });

    const res = await request(app)
      .delete(`/api/orders/${ORDER_ID}`)
      .set(...merchantAuth);

    expect(res.status).toBe(200);
    // Cancelling already returned the stock; delivered legitimately consumed it.
    expect(stockAdjustments()).toHaveLength(0);
  });

  test('DELETE /api/orders/:id returns 400 for a pending order', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .delete(`/api/orders/${ORDER_ID}`)
      .set(...merchantAuth);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/cannot be deleted/i);
  });
});

// =========================================================================
//  MERCHANT ORDER COUNTS — GET /api/orders/stats
// =========================================================================
describe('GET /api/orders/stats', () => {
  test('returns total and active counts for the calling merchant', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ total: '42', active: '37' }], rowCount: 1 });

    const res = await request(app)
      .get('/api/orders/stats')
      .set('Authorization', `Bearer ${merchantToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ total: 42, active: 37 });
  });

  test('requires merchant authentication', async () => {
    const res = await request(app).get('/api/orders/stats');
    expect(res.status).toBe(401);
  });
});

// =========================================================================
//  EMPLOYEE SELF-SERVICE — PUT /api/auth/employee/profile
// =========================================================================
describe('PUT /api/auth/employee/profile', () => {
  const empAuth = ['Authorization', `Bearer ${employeeToken}`];

  const mockEmployeeAuth = () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });
  };

  test('requires authentication', async () => {
    const res = await request(app).put('/api/auth/employee/profile').send({ name: 'X' });
    expect(res.status).toBe(401);
  });

  test('updates the caller\'s own name', async () => {
    mockEmployeeAuth();
    // Employee.update
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        name: 'John Updated',
        phone_number: '+911234',
        employee_code: 'SLM-ABC123',
        assigned_region: 'North',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .put('/api/auth/employee/profile')
      .set(...empAuth)
      .send({ name: 'John Updated' });

    expect(res.status).toBe(200);
    expect(res.body.employee.name).toBe('John Updated');
  });

  // A phone number belonging to ANOTHER merchant's employee is not a conflict —
  // the same person can work for two businesses (migration 006).
  test('scopes the duplicate-phone check to the caller\'s merchant', async () => {
    mockEmployeeAuth();
    // Employee.findByPhoneForMerchant — no clash inside this merchant
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    // Employee.update
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        name: 'John',
        phone_number: '+919999999999',
        employee_code: 'SLM-ABC123',
      }],
      rowCount: 1,
    });

    const res = await request(app)
      .put('/api/auth/employee/profile')
      .set(...empAuth)
      .send({ phoneNumber: '+919999999999' });

    expect(res.status).toBe(200);

    const lookup = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && /SELECT \* FROM employees WHERE phone_number/i.test(sql)
    );
    expect(lookup).toBeDefined();
    // Deliberately NOT merchant-scoped: a number in use under another merchant
    // must still be refused, or the platform-wide constraint would surface as
    // a 500 instead of a 409.
    expect(lookup[0]).not.toMatch(/merchant_id/);
    expect(lookup[1]).toEqual(['+919999999999']);
  });

  test('409s when the number belongs to someone else, under any merchant', async () => {
    mockEmployeeAuth();
    // A different merchant's salesman already holds it.
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'some-other-employee', merchant_id: 'merchant-uuid-2' }],
      rowCount: 1,
    });

    const res = await request(app)
      .put('/api/auth/employee/profile')
      .set(...empAuth)
      .send({ phoneNumber: '+919999999999' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already registered/i);
    // Never says whose — that would leak another merchant's roster.
    expect(res.body.error).not.toMatch(/merchant-uuid-2/);
  });
});

// =========================================================================
//  PASSWORD CHANGE ENDPOINTS
// =========================================================================
describe('PATCH /api/auth/*/password', () => {
  const bcrypt = require('bcryptjs');

  test('merchant password change requires authentication', async () => {
    const res = await request(app)
      .patch('/api/auth/merchant/password')
      .send({ currentPassword: 'a', newPassword: 'a-long-enough-passphrase' });
    expect(res.status).toBe(401);
  });

  test('rejects a new password shorter than the minimum', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .patch('/api/auth/merchant/password')
      .set('Authorization', `Bearer ${merchantToken}`)
      .send({ currentPassword: 'oldpassword', newPassword: 'short' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/at least 12 characters/i);
  });

  test('rejects a wrong current password', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Merchant.findByIdWithSecret
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', password_hash: await bcrypt.hash('the-real-one', 4) }],
      rowCount: 1,
    });

    const res = await request(app)
      .patch('/api/auth/merchant/password')
      .set('Authorization', `Bearer ${merchantToken}`)
      .send({ currentPassword: 'not-the-real-one', newPassword: 'a-long-enough-passphrase' });

    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/current password is incorrect/i);
  });

  test('updates the hash when the current password checks out', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', password_hash: await bcrypt.hash('the-real-one', 4) }],
      rowCount: 1,
    });
    // Merchant.updatePassword — returns the bumped token_version
    mockQuery.mockResolvedValueOnce({ rows: [{ token_version: 4 }], rowCount: 1 });

    const res = await request(app)
      .patch('/api/auth/merchant/password')
      .set('Authorization', `Bearer ${merchantToken}`)
      .send({ currentPassword: 'the-real-one', newPassword: 'a-long-enough-passphrase' });

    expect(res.status).toBe(200);

    const update = mockQuery.mock.calls.find(
      // Whitespace-tolerant: the statement spans lines since it started
      // bumping token_version alongside the hash.
      ([sql]) => typeof sql === 'string' && /UPDATE merchants\s+SET password_hash/i.test(sql)
    );
    expect(update).toBeDefined();
    // A hash, never the plaintext.
    expect(update[1][0]).not.toBe('a-long-enough-passphrase');
    expect(update[1][0]).toMatch(/^\$2[aby]\$/);

    // Changing the password has to end every session opened with the old one.
    expect(update[0]).toMatch(/token_version\s*=\s*token_version\s*\+\s*1/i);

    // ...including the caller's, so a replacement comes back or the merchant
    // is signed out by their own successful password change.
    expect(res.body.token).toEqual(expect.any(String));
    expect(jwt.verify(res.body.token, process.env.JWT_SECRET).tokenVersion).toBe(4);
  });

  test('employee password change requires authentication', async () => {
    const res = await request(app)
      .patch('/api/auth/employee/password')
      .send({ currentPassword: 'a', newPassword: 'a-long-enough-passphrase' });
    expect(res.status).toBe(401);
  });
});

// =========================================================================
//  MERCHANT RESETS AN EMPLOYEE PASSWORD
// =========================================================================
describe('POST /api/employees/:id/reset-password', () => {
  const EMP_ID = '550e8400-e29b-41d4-a716-446655440077';

  test('returns a generated password and stores only its hash', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Employee.findById — belongs to this merchant
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: EMP_ID, merchant_id: 'merchant-uuid-1', name: 'John' }],
      rowCount: 1,
    });
    // Employee.updatePassword — returns the bumped token_version
    mockQuery.mockResolvedValueOnce({ rows: [{ token_version: 2 }], rowCount: 1 });

    const res = await request(app)
      .post(`/api/employees/${EMP_ID}/reset-password`)
      .set('Authorization', `Bearer ${merchantToken}`);

    expect(res.status).toBe(200);
    expect(res.body.credentials.password).toEqual(expect.any(String));

    const update = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && /UPDATE employees\s+SET password_hash/i.test(sql)
    );
    expect(update).toBeDefined();
    expect(update[1][0]).not.toBe(res.body.credentials.password);
    expect(update[1][0]).toMatch(/^\$2[aby]\$/);

    // A merchant resets a salesman's password because the phone is gone.
    // Whoever is holding it has to be signed out by the same action.
    expect(update[0]).toMatch(/token_version\s*=\s*token_version\s*\+\s*1/i);
  });

  test('404s for another merchant\'s employee', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: EMP_ID, merchant_id: 'someone-else', name: 'John' }],
      rowCount: 1,
    });

    const res = await request(app)
      .post(`/api/employees/${EMP_ID}/reset-password`)
      .set('Authorization', `Bearer ${merchantToken}`);

    expect(res.status).toBe(404);
  });
});

// =========================================================================
//  LOCATION HISTORY — GET /api/locations/:employeeId
// =========================================================================
describe('GET /api/locations/:employeeId', () => {
  const EMP_UUID = '550e8400-e29b-41d4-a716-446655440099';

  // `from`/`to` land in a `timestamp >= $n` comparison. Unvalidated, a
  // malformed value reached Postgres and came back as a logged 500.
  test.each([
    ['from', 'not-a-date'],
    ['to', '2026-13-45'],
  ])('rejects a malformed `%s` with 400, not 500', async (param, value) => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .get(`/api/locations/${EMP_UUID}`)
      .query({ [param]: value })
      .set('Authorization', `Bearer ${merchantToken}`);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/ISO-8601/i);
  });

  test('rejects a non-numeric limit', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });

    const res = await request(app)
      .get(`/api/locations/${EMP_UUID}`)
      .query({ limit: 'lots' })
      .set('Authorization', `Bearer ${merchantToken}`);

    expect(res.status).toBe(400);
  });

  test('accepts a well-formed date range', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
    // Employee.findById — ownership check
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: EMP_UUID, merchant_id: 'merchant-uuid-1' }],
      rowCount: 1,
    });
    // LocationLog.getHistory
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .get(`/api/locations/${EMP_UUID}`)
      .query({ from: '2026-07-01', to: '2026-07-26T23:59:59Z' })
      .set('Authorization', `Bearer ${merchantToken}`);

    expect(res.status).toBe(200);
    expect(res.body.logs).toEqual([]);
  });
});

// =========================================================================
//  CLIENTS
//
//  Merchants curate a client book; salesmen order against it and cannot type
//  client details of their own. These pin the access rules and the storefront
//  image handling.
// =========================================================================
describe('Clients API', () => {
  const merchantAuth = ['Authorization', `Bearer ${merchantToken}`];
  const empAuth = ['Authorization', `Bearer ${employeeToken}`];
  const CLIENT_ID = '550e8400-e29b-41d4-a716-4466554400c1';

  // Smallest thing that passes the magic-byte check: SOI marker + padding.
  const jpegBuffer = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
  const notJpegBuffer = Buffer.from('<?php echo "not an image"; ?>');

  const mockMerchantAuth = () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
  };

  const mockEmployeeAuth = () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });
  };

  const clientRow = (overrides = {}) => ({
    client_id: CLIENT_ID,
    merchant_id: 'merchant-uuid-1',
    business_name: 'Ramesh General Store',
    phone_number: '+919811223344',
    latitude: '28.6123456',
    longitude: '77.2345678',
    address: '12 MG Road',
    image_path: null,
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  });

  // ─── Access control ───────────────────────────────────────────────────

  test('requires authentication to list clients', async () => {
    const res = await request(app).get('/api/clients');
    expect(res.status).toBe(401);
  });

  test.each([
    ['POST', '/api/clients'],
    ['PUT', `/api/clients/${CLIENT_ID}`],
    ['DELETE', `/api/clients/${CLIENT_ID}`],
  ])('%s %s is closed to salesmen — the book is the merchant\'s', async (method, url) => {
    mockEmployeeAuth();

    const res = await request(app)[method.toLowerCase()](url).set(...empAuth);

    expect(res.status).toBe(401);
  });

  // ─── Creation ─────────────────────────────────────────────────────────

  test('creates a client from a national number and a map pin', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 }); // no duplicate
    mockQuery.mockResolvedValueOnce({ rows: [clientRow()], rowCount: 1 });

    const res = await request(app)
      .post('/api/clients')
      .set(...merchantAuth)
      .field('businessName', 'Ramesh General Store')
      .field('phoneNumber', '9811223344')
      .field('latitude', '28.6123456')
      .field('longitude', '77.2345678')
      .field('address', '12 MG Road');

    expect(res.status).toBe(201);
    // Composed with the merchant's dial code, exactly like employees.
    expect(res.body.client.phone_number).toBe('+919811223344');
    // DECIMAL arrives from pg as a string; the map needs real numbers.
    expect(res.body.client.latitude).toBe(28.6123456);
    expect(res.body.client.longitude).toBe(77.2345678);
  });

  test('rejects a client with no location', async () => {
    mockMerchantAuth();

    const res = await request(app)
      .post('/api/clients')
      .set(...merchantAuth)
      .field('businessName', 'No Pin Store')
      .field('phoneNumber', '9811223344');

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/location/i);
  });

  test('rejects an out-of-range latitude', async () => {
    mockMerchantAuth();

    const res = await request(app)
      .post('/api/clients')
      .set(...merchantAuth)
      .field('businessName', 'Bad Pin')
      .field('phoneNumber', '9811223344')
      .field('latitude', '999')
      .field('longitude', '77.2');

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/latitude/i);
  });

  test('409s on a duplicate phone within the same merchant', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({ rows: [clientRow()], rowCount: 1 });

    const res = await request(app)
      .post('/api/clients')
      .set(...merchantAuth)
      .field('businessName', 'Another Store')
      .field('phoneNumber', '9811223344')
      .field('latitude', '28.6')
      .field('longitude', '77.2');

    expect(res.status).toBe(409);
  });

  // ─── Storefront image ─────────────────────────────────────────────────

  test('accepts a JPEG storefront photo and returns a URL', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    mockQuery.mockResolvedValueOnce({
      rows: [clientRow({ image_path: 'clients/abc123.jpg' })],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/clients')
      .set(...merchantAuth)
      .field('businessName', 'Photo Store')
      .field('phoneNumber', '9811223344')
      .field('latitude', '28.6')
      .field('longitude', '77.2')
      .attach('image', jpegBuffer, 'storefront.jpg');

    expect(res.status).toBe(201);
    // Signed and time-bounded now: the path is unchanged, with a signature
    // the static handler checks before serving. See utils/signedUpload.
    expect(res.body.client.imageUrl).toMatch(/^\/uploads\/clients\/abc123\.jpg\?e=\d+&s=[\w-]+$/);
  });

  // Content-Type is client-controlled, so the format check reads magic bytes.
  test('rejects a non-JPEG masquerading as one', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .post('/api/clients')
      .set(...merchantAuth)
      .field('businessName', 'Sneaky Store')
      .field('phoneNumber', '9811223344')
      .field('latitude', '28.6')
      .field('longitude', '77.2')
      .attach('image', notJpegBuffer, { filename: 'evil.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/JPEG/i);
  });

  // ─── Salesman visibility ──────────────────────────────────────────────

  test('salesmen may read the client list', async () => {
    mockEmployeeAuth();
    mockQuery.mockResolvedValueOnce({ rows: [clientRow()], rowCount: 1 });

    const res = await request(app).get('/api/clients').set(...empAuth);

    expect(res.status).toBe(200);
    expect(res.body.clients).toHaveLength(1);
  });

  // Archived clients must not reach the salesman's picker at all.
  test('the salesman list is filtered to active clients in SQL', async () => {
    mockEmployeeAuth();
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await request(app).get('/api/clients').set(...empAuth);

    const [sql] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(sql).toMatch(/is_active = TRUE/i);
    expect(sql).toMatch(/merchant_id/);
  });

  test('a merchant sees archived clients too', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await request(app).get('/api/clients').set(...merchantAuth);

    const [sql] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(sql).not.toMatch(/is_active = TRUE/i);
  });

  // ─── Archive vs delete ────────────────────────────────────────────────

  test('refuses to delete a client that has orders, offering archive instead', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({ rows: [clientRow()], rowCount: 1 });
    mockQuery.mockResolvedValueOnce({ rows: [{ total: '3' }], rowCount: 1 });

    const res = await request(app).delete(`/api/clients/${CLIENT_ID}`).set(...merchantAuth);

    expect(res.status).toBe(409);
    expect(res.body.canArchive).toBe(true);
    expect(res.body.orderCount).toBe(3);
    // Nothing may be deleted — order history has no client snapshot to fall
    // back on, so removing the row would gut those orders.
    expect(
      mockQuery.mock.calls.some(([sql]) => typeof sql === 'string' && /DELETE FROM clients/i.test(sql))
    ).toBe(false);
  });

  test('deletes a client with no orders', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({ rows: [clientRow()], rowCount: 1 });
    mockQuery.mockResolvedValueOnce({ rows: [{ total: '0' }], rowCount: 1 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const res = await request(app).delete(`/api/clients/${CLIENT_ID}`).set(...merchantAuth);

    expect(res.status).toBe(200);
  });

  test('archiving is scoped to the calling merchant', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({
      rows: [clientRow({ is_active: false })],
      rowCount: 1,
    });

    const res = await request(app)
      .patch(`/api/clients/${CLIENT_ID}/status`)
      .set(...merchantAuth)
      .send({ isActive: false });

    expect(res.status).toBe(200);
    expect(res.body.client.is_active).toBe(false);

    const [sql, params] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(sql).toMatch(/UPDATE clients/i);
    expect(sql).toMatch(/merchant_id/);
    expect(params).toContain('merchant-uuid-1');
  });
});

// =========================================================================
//  ORDERS ARE RESTRICTED TO THE MERCHANT'S CLIENT BOOK
// =========================================================================
describe('Order placement is restricted to merchant clients', () => {
  const empAuth = ['Authorization', `Bearer ${employeeToken}`];
  const CLIENT_ID = '550e8400-e29b-41d4-a716-4466554400c1';

  const mockEmployeeAuth = () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: true,
      }],
      rowCount: 1,
    });
  };

  test('a salesman cannot invent client details', async () => {
    mockEmployeeAuth();

    const res = await request(app)
      .post('/api/orders')
      .set(...empAuth)
      .send({
        clientName: 'Some Shop I Made Up',
        clientContact: '+919999999999',
        items: [{ productId: 'product-uuid-1', quantity: 1 }],
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/select a client/i);
  });

  test('rejects a client belonging to another merchant', async () => {
    mockEmployeeAuth();
    // Client.findById is merchant-scoped, so another merchant's client misses.
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .post('/api/orders')
      .set(...empAuth)
      .send({ clientId: CLIENT_ID, items: [{ productId: 'product-uuid-1', quantity: 1 }] });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/client not found/i);
  });

  test('scopes the client lookup by merchant in SQL', async () => {
    mockEmployeeAuth();
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await request(app)
      .post('/api/orders')
      .set(...empAuth)
      .send({ clientId: CLIENT_ID, items: [{ productId: 'product-uuid-1', quantity: 1 }] });

    const [sql, params] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(sql).toMatch(/FROM clients/i);
    expect(sql).toMatch(/merchant_id/);
    expect(params).toContain('merchant-uuid-1');
  });

  test('rejects an archived client', async () => {
    mockEmployeeAuth();
    mockQuery.mockResolvedValueOnce({
      rows: [{ client_id: CLIENT_ID, merchant_id: 'merchant-uuid-1', is_active: false }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/orders')
      .set(...empAuth)
      .send({ clientId: CLIENT_ID, items: [{ productId: 'product-uuid-1', quantity: 1 }] });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/archived/i);
    // No stock may move for an order that was never created.
    expect(
      mockQuery.mock.calls.some(([sql]) => typeof sql === 'string' && /UPDATE\s+inventory/i.test(sql))
    ).toBe(false);
  });

  test('rejects a malformed client id before touching the database', async () => {
    mockEmployeeAuth();

    const res = await request(app)
      .post('/api/orders')
      .set(...empAuth)
      .send({ clientId: 'not-a-uuid', items: [{ productId: 'product-uuid-1', quantity: 1 }] });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid client id/i);
  });
});

// =========================================================================
//  TRACKING STATE
//
//  The merchant map used to show the last known position of every active
//  employee forever, so stopping tracking — or logging out — left a pin
//  behind with nothing to mark it stale.
// =========================================================================
describe('Tracking state', () => {
  const merchantAuth = ['Authorization', `Bearer ${merchantToken}`];
  const empAuth = ['Authorization', `Bearer ${employeeToken}`];

  const mockEmployeeAuth = (isTracking = true) => {
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1',
        merchant_id: 'merchant-uuid-1',
        status: 'active',
        name: 'John',
        phone_number: '+911234',
        login_start_time: '00:00:00',
        country_code: 'IN',
        dial_code: '+91',
        is_tracking: isTracking,
      }],
      rowCount: 1,
    });
  };

  const mockMerchantAuth = () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ merchant_id: 'merchant-uuid-1', business_name: 'Test', country_code: 'IN', dial_code: '+91' }],
      rowCount: 1,
    });
  };

  // ─── Endpoint ─────────────────────────────────────────────────────────

  test('requires authentication', async () => {
    const res = await request(app).patch('/api/locations/tracking').send({ isTracking: true });
    expect(res.status).toBe(401);
  });

  test('is closed to merchants — only the salesman reports their own state', async () => {
    mockMerchantAuth();

    const res = await request(app)
      .patch('/api/locations/tracking')
      .set(...merchantAuth)
      .send({ isTracking: true });

    expect(res.status).toBe(401);
  });

  test.each([['a string', 'maybe'], ['a number', 7], ['nothing', undefined]])(
    'rejects %s for isTracking',
    async (_label, value) => {
      mockEmployeeAuth();

      const res = await request(app)
        .patch('/api/locations/tracking')
        .set(...empAuth)
        .send(value === undefined ? {} : { isTracking: value });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/true or false/i);
    }
  );

  test('records the start of a session', async () => {
    mockEmployeeAuth(false);
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'employee-uuid-1', merchant_id: 'merchant-uuid-1', name: 'John', is_tracking: true }],
      rowCount: 1,
    });

    const res = await request(app)
      .patch('/api/locations/tracking')
      .set(...empAuth)
      .send({ isTracking: true });

    expect(res.status).toBe(200);
    expect(res.body.isTracking).toBe(true);

    const [sql, params] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(sql).toMatch(/UPDATE employees/i);
    expect(sql).toMatch(/is_tracking/);
    expect(params[0]).toBe(true);
  });

  // Starting must NOT announce anything — the pin appears with the first ping.
  test('starting does not emit tracking:stopped', async () => {
    mockEmployeeAuth(false);
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'employee-uuid-1', merchant_id: 'merchant-uuid-1', name: 'John', is_tracking: true }],
      rowCount: 1,
    });

    await request(app).patch('/api/locations/tracking').set(...empAuth).send({ isTracking: true });

    expect(mockSocketEmit).not.toHaveBeenCalledWith('tracking:stopped', expect.anything());
  });

  // ─── Stopping ─────────────────────────────────────────────────────────

  test('stopping tells the merchant dashboard at once', async () => {
    mockEmployeeAuth();
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'employee-uuid-1', merchant_id: 'merchant-uuid-1', name: 'John', is_tracking: false }],
      rowCount: 1,
    });

    const res = await request(app)
      .patch('/api/locations/tracking')
      .set(...empAuth)
      .send({ isTracking: false });

    expect(res.status).toBe(200);
    expect(res.body.isTracking).toBe(false);

    // Straight to the owning merchant's room, so the pin goes without waiting
    // for the next two-minute poll.
    expect(mockSocketTo).toHaveBeenCalledWith('merchant-merchant-uuid-1');
    expect(mockSocketEmit).toHaveBeenCalledWith(
      'tracking:stopped',
      expect.objectContaining({ employeeId: 'employee-uuid-1', employeeName: 'John' })
    );
  });

  // ─── Self-healing ─────────────────────────────────────────────────────

  test('a ping turns the flag back on if a start was lost', async () => {
    mockEmployeeAuth(false);
    // LocationLog.create
    mockQuery.mockResolvedValueOnce({
      rows: [{ log_id: 'log-1', employee_id: 'employee-uuid-1', latitude: '28.6', longitude: '77.2', timestamp: new Date().toISOString() }],
      rowCount: 1,
    });
    // Employee.setTracking(true) — the self-heal
    mockQuery.mockResolvedValueOnce({
      rows: [{ employee_id: 'employee-uuid-1', merchant_id: 'merchant-uuid-1', name: 'John', is_tracking: true }],
      rowCount: 1,
    });

    const res = await request(app)
      .post('/api/locations')
      .set(...empAuth)
      .send({ latitude: 28.6, longitude: 77.2 });

    expect(res.status).toBe(201);

    const healed = mockQuery.mock.calls.filter(
      ([sql, params]) => typeof sql === 'string' && /UPDATE employees/i.test(sql) && /is_tracking/.test(sql) && params[0] === true
    );
    expect(healed).toHaveLength(1);
  });

  test('a ping from an already-tracking salesman writes no extra update', async () => {
    mockEmployeeAuth(true);
    mockQuery.mockResolvedValueOnce({
      rows: [{ log_id: 'log-1', employee_id: 'employee-uuid-1', latitude: '28.6', longitude: '77.2', timestamp: new Date().toISOString() }],
      rowCount: 1,
    });

    await request(app).post('/api/locations').set(...empAuth).send({ latitude: 28.6, longitude: 77.2 });

    const updates = mockQuery.mock.calls.filter(
      ([sql]) => typeof sql === 'string' && /UPDATE employees/i.test(sql)
    );
    expect(updates).toHaveLength(0);
  });

  // ─── Who appears on the map ───────────────────────────────────────────

  test('the map query filters to tracking employees with a recent ping', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await request(app).get('/api/employees/locations').set(...merchantAuth);

    const [sql, params] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    // Both conditions matter: the flag alone leaves a pin forever when an app
    // is killed without reporting, and recency alone can't express "stopped".
    expect(sql).toMatch(/is_tracking\s*=\s*TRUE/i);
    expect(sql).toMatch(/ll\.timestamp\s*>\s*NOW\(\)\s*-\s*INTERVAL/i);
    expect(sql).toMatch(/e\.status\s*=\s*'active'/i);
    expect(params).toContain('merchant-uuid-1');
  });

  // An INNER join, not LEFT: an employee with no pings at all has no position
  // to show and must not appear as a pin at (null, null).
  test('the map query inner-joins location_logs', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await request(app).get('/api/employees/locations').set(...merchantAuth);

    const [sql] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(sql).not.toMatch(/LEFT JOIN location_logs/i);
    expect(sql).toMatch(/JOIN location_logs/i);
  });

  test('exposes is_tracking so the dashboard can label the pin', async () => {
    mockMerchantAuth();
    mockQuery.mockResolvedValueOnce({
      rows: [{
        employee_id: 'employee-uuid-1', name: 'John', phone_number: '+911234',
        status: 'active', is_tracking: true,
        latitude: '28.6', longitude: '77.2', last_location_time: new Date().toISOString(),
      }],
      rowCount: 1,
    });

    const res = await request(app).get('/api/employees/locations').set(...merchantAuth);

    expect(res.status).toBe(200);
    expect(res.body.locations[0].is_tracking).toBe(true);
  });
});
