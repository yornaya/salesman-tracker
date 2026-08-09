/**
 * Rate Limit Bucketing Tests
 *
 * The general limiter used to key on IP alone. With the app pinging every 30
 * seconds, a shop where several salesmen share one Wi-Fi — or any carrier NAT,
 * where thousands do — pooled all of that into one bucket, and one salesman's
 * traffic locked out the rest.
 *
 * These exercise the key generator directly rather than driving 600 requests
 * through supertest: what matters is which bucket a request lands in.
 */

process.env.JWT_SECRET = 'rate-limit-test-jwt-secret';

jest.mock('dotenv', () => ({ config: jest.fn() }));

const jwt = require('jsonwebtoken');

/** The keyGenerator handed to the general limiter, captured at require time. */
let apiKeyGenerator;
let authKeyGenerator;

jest.mock('express-rate-limit', () => {
  const actual = jest.requireActual('express-rate-limit');
  const captured = [];
  const mock = (options) => {
    captured.push(options);
    return actual.rateLimit(options);
  };
  mock.captured = captured;
  mock.ipKeyGenerator = actual.ipKeyGenerator;
  mock.rateLimit = mock;
  return mock;
});

beforeAll(() => {
  require('../src/middleware/rateLimiter');
  const captured = require('express-rate-limit').captured;
  apiKeyGenerator = captured[0].keyGenerator;
  authKeyGenerator = captured[1].keyGenerator;
});

const tokenFor = (id, role) => jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: '1h' });

const reqWith = (token, ip = '203.0.113.7') => ({
  ip,
  headers: token ? { authorization: `Bearer ${token}` } : {},
});

const EMP_A = '00000000-0000-4000-8000-0000000000a1';
const EMP_B = '00000000-0000-4000-8000-0000000000b2';

describe('general API limiter bucketing', () => {
  it('gives two salesmen behind one IP separate budgets', () => {
    const ip = '198.51.100.4';
    const a = apiKeyGenerator(reqWith(tokenFor(EMP_A, 'employee'), ip));
    const b = apiKeyGenerator(reqWith(tokenFor(EMP_B, 'employee'), ip));

    expect(a).not.toBe(b);
  });

  it('keeps one salesman in one bucket across changing addresses', () => {
    const token = tokenFor(EMP_A, 'employee');
    const onWifi = apiKeyGenerator(reqWith(token, '198.51.100.4'));
    const onMobile = apiKeyGenerator(reqWith(token, '203.0.113.99'));

    expect(onWifi).toBe(onMobile);
  });

  it('separates a merchant from a salesman that share an id space', () => {
    const asMerchant = apiKeyGenerator(reqWith(tokenFor(EMP_A, 'merchant')));
    const asEmployee = apiKeyGenerator(reqWith(tokenFor(EMP_A, 'employee')));

    expect(asMerchant).not.toBe(asEmployee);
  });

  it('falls back to the address when there is no token', () => {
    const one = apiKeyGenerator(reqWith(null, '198.51.100.4'));
    const two = apiKeyGenerator(reqWith(null, '203.0.113.99'));

    expect(one).not.toBe(two);
    expect(one).toContain('198.51.100.4');
  });

  it('ignores a forged token rather than trusting its id', () => {
    // Signed with the wrong key: accepting this would let anyone mint a fresh
    // bucket per request and sidestep the limit entirely.
    const forged = jwt.sign({ id: EMP_B, role: 'employee' }, 'not-the-real-secret');
    const key = apiKeyGenerator(reqWith(forged, '198.51.100.4'));

    expect(key).not.toContain(EMP_B);
    expect(key).toContain('198.51.100.4');
  });

  it('ignores an expired token', () => {
    const expired = jwt.sign({ id: EMP_A, role: 'employee' }, process.env.JWT_SECRET, { expiresIn: '-1h' });
    const key = apiKeyGenerator(reqWith(expired, '198.51.100.4'));

    expect(key).not.toContain(EMP_A);
  });

  it('ignores a malformed Authorization header', () => {
    for (const header of ['Bearer', 'Bearer ', 'Basic abc', 'garbage']) {
      const key = apiKeyGenerator({ ip: '198.51.100.4', headers: { authorization: header } });
      expect(key).toContain('198.51.100.4');
    }
  });
});

describe('auth limiter bucketing', () => {
  it('stays on the address, so a token cannot buy extra login attempts', () => {
    // Credential guessing arrives without a valid token; per-identity buckets
    // would hand each guessed account its own budget.
    expect(authKeyGenerator).toBeUndefined();
  });
});
