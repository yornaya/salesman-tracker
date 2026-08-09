/**
 * Production Environment Validation Tests
 *
 * The guard these cover was dead code: JWT_SECRET carries a fallback, so
 * `env.JWT_SECRET` is never falsy and `if (!env[key])` could not fire. A
 * production deploy that never set JWT_SECRET therefore booted happily and
 * signed every merchant and salesman token with a secret published in this
 * repository — enough for anyone to forge a token for any account.
 */

jest.mock('dotenv', () => ({ config: jest.fn() }));

/** Load config fresh under a given environment. */
function loadEnv(vars) {
  let result;
  jest.isolateModules(() => {
    const saved = { ...process.env };
    // dotenv is mocked, so nothing leaks in from a local .env file.
    for (const key of ['NODE_ENV', 'DATABASE_URL', 'JWT_SECRET', 'JWT_EXPIRES_IN', 'PORT', 'CORS_ORIGIN']) {
      delete process.env[key];
    }
    Object.assign(process.env, vars);
    try {
      result = { env: require('../src/config/env'), error: null };
    } catch (err) {
      result = { env: null, error: err };
    } finally {
      process.env = saved;
    }
  });
  return result;
}

const STRONG = 'K7f2Qw9zR4tY6uI8oP1aS3dF5gH0jK2lZ9xC4vB6nM8q';
const PROD = { NODE_ENV: 'production', DATABASE_URL: 'postgres://user:pw@db:5432/app' };

describe('production environment validation', () => {
  it('refuses to start with no JWT_SECRET', () => {
    const { error } = loadEnv(PROD);

    expect(error).toBeTruthy();
    expect(error.message).toMatch(/JWT_SECRET/);
  });

  it('refuses to start with no DATABASE_URL', () => {
    const { error } = loadEnv({ NODE_ENV: 'production', JWT_SECRET: STRONG });

    expect(error).toBeTruthy();
    expect(error.message).toMatch(/DATABASE_URL/);
  });

  it.each([
    ['the fallback baked into config', 'fallback-dev-secret'],
    ['the one in backend-server/.env.example', 'your-super-secret-jwt-key-change-in-production'],
    ['the one in .env.prod.example', 'change-this-to-a-random-secret-at-least-32-characters'],
  ])('refuses a secret published in this repo — %s', (_label, secret) => {
    const { error } = loadEnv({ ...PROD, JWT_SECRET: secret });

    expect(error).toBeTruthy();
    expect(error.message).toMatch(/example values/);
  });

  it('refuses a secret short enough to brute force', () => {
    const { error } = loadEnv({ ...PROD, JWT_SECRET: 'short-but-unique-42' });

    expect(error).toBeTruthy();
    expect(error.message).toMatch(/at least 32 characters/);
  });

  it('starts with a real secret', () => {
    const { env, error } = loadEnv({ ...PROD, JWT_SECRET: STRONG });

    expect(error).toBeNull();
    expect(env.JWT_SECRET).toBe(STRONG);
  });
});

describe('development environment', () => {
  it('still starts with no secret set, so local work needs no setup', () => {
    const { env, error } = loadEnv({ NODE_ENV: 'development' });

    expect(error).toBeNull();
    expect(env.JWT_SECRET).toBe('fallback-dev-secret');
  });

  it('warns that the fallback is in use', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    loadEnv({ NODE_ENV: 'development' });

    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/fallback JWT_SECRET/i));
    warn.mockRestore();
  });
});
