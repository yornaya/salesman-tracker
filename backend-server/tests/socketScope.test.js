/**
 * Socket Token Scope Tests
 *
 * The dashboard's real token lives in an HttpOnly cookie precisely so page
 * JavaScript cannot read it. A Socket.io handshake needs its credential in
 * JavaScript, so the page is handed a different one: valid for a minute, and
 * good only for opening a socket.
 *
 * The scope is the whole point. Without an HTTP route that refuses it, this is
 * just a short-lived access token given to page scripts, and the cookie has
 * bought nothing.
 */

process.env.JWT_SECRET = 'socket-scope-test-secret-abcdefghijkl';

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
    runInTransaction: async (cb) => cb(await poolConnect()),
    runMigrations: jest.fn().mockResolvedValue(),
  };
});

jest.mock('socket.io', () => {
  const EventEmitter = require('events');
  class MockServer extends EventEmitter {
    on() { return this; }
    to() { return { emit: jest.fn() }; }
    use(fn) { this.handshakeMiddleware = fn; return this; }
  }
  return { Server: MockServer };
});

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app, server } = require('../src/app');
const { generateToken, generateSocketToken, SOCKET_SCOPE } = require('../src/utils/jwtHelper');

const MERCHANT = '00000000-0000-4000-8000-000000000001';

const merchantRow = {
  merchant_id: MERCHANT,
  business_name: 'Test Merchant',
  email: 'test@example.com',
  login_start_time: '08:00:00',
  token_version: 0,
};

const mockAuth = () => mockQuery.mockResolvedValueOnce({ rows: [merchantRow], rowCount: 1 });

afterAll((done) => {
  if (server.listening) server.close(done);
  else done();
});

beforeEach(() => {
  jest.resetAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  mockPoolConnect.mockResolvedValue({ query: mockQuery, release: jest.fn() });
});

describe('minting a socket token', () => {
  it('issues one to a signed-in merchant', async () => {
    mockAuth();
    const accessToken = generateToken({ id: MERCHANT, role: 'merchant', tokenVersion: 0 });

    const res = await request(app)
      .post('/api/auth/socket-token')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
  });

  it('refuses an anonymous request', async () => {
    const res = await request(app).post('/api/auth/socket-token');
    expect(res.status).toBe(401);
  });

  it('marks the token with the socket scope and a short life', () => {
    const token = generateSocketToken({ id: MERCHANT, role: 'merchant', tokenVersion: 0 });
    const claims = jwt.verify(token, process.env.JWT_SECRET);

    expect(claims.scope).toBe(SOCKET_SCOPE);
    // Short enough that having one is close to worthless.
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(120);
  });

  it('carries the account id and token version, so revocation still applies', () => {
    const token = generateSocketToken({ id: MERCHANT, role: 'merchant', tokenVersion: 4 });
    const claims = jwt.verify(token, process.env.JWT_SECRET);

    expect(claims.id).toBe(MERCHANT);
    expect(claims.tokenVersion).toBe(4);
  });
});

describe('a socket token on an HTTP route', () => {
  it('is refused', async () => {
    const socketToken = generateSocketToken({ id: MERCHANT, role: 'merchant', tokenVersion: 0 });

    const res = await request(app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${socketToken}`);

    // Without this the scope is decorative and the HttpOnly cookie pointless.
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_WRONG_SCOPE');
  });

  it('is refused before the account is even looked up', async () => {
    const socketToken = generateSocketToken({ id: MERCHANT, role: 'merchant', tokenVersion: 0 });

    await request(app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${socketToken}`);

    // A rejected token should cost no database work.
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('cannot mint itself a fresh one', async () => {
    const socketToken = generateSocketToken({ id: MERCHANT, role: 'merchant', tokenVersion: 0 });

    const res = await request(app)
      .post('/api/auth/socket-token')
      .set('Authorization', `Bearer ${socketToken}`);

    // Otherwise a leaked ticket renews itself indefinitely.
    expect(res.status).toBe(401);
  });

  it('does not affect an ordinary access token', async () => {
    mockAuth();
    const accessToken = generateToken({ id: MERCHANT, role: 'merchant', tokenVersion: 0 });

    const res = await request(app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(res.status).toBe(200);
  });
});
