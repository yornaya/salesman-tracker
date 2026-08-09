require('dotenv').config();

const env = {
  PORT: process.env.PORT ? parseInt(process.env.PORT, 10) : 5000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  DATABASE_URL: process.env.DATABASE_URL,
  JWT_SECRET: process.env.JWT_SECRET || 'fallback-dev-secret',
  // 7d matches what the compose files set. The old 1h default disagreed with
  // them and hard-logged salesmen out mid-shift (there is no refresh flow).
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  CORS_ORIGIN: process.env.CORS_ORIGIN || '',
};

// Warn when using the fallback JWT secret in development (skip in test runs)
if (!process.env.JWT_SECRET && env.NODE_ENV === 'development') {
  console.warn(
    '⚠️  WARNING: Using fallback JWT_SECRET. Set a strong random secret in production.'
  );
}

/**
 * Secrets that are published somewhere — the fallback above, the values in
 * .env.example and .env.prod.example, the ones written into the compose
 * comments. Any of them in production means every token can be forged by
 * anyone who has read this repository, so they are treated as "unset".
 */
const PUBLISHED_SECRETS = new Set([
  'fallback-dev-secret',
  'your-super-secret-jwt-key-change-in-production',
  'change-this-to-a-random-secret-at-least-32-characters',
  'my-super-secret-key-change-this',
  'your-strong-secret-here',
  'changeme',
  'secret',
]);

const MIN_SECRET_LENGTH = 32;

// Validate critical env vars in production.
if (env.NODE_ENV === 'production') {
  // Checked against process.env, not env: JWT_SECRET carries a fallback, so it
  // is never falsy and a `!env[key]` test on it could never fire. A production
  // deploy that forgot to set it started anyway, signing every token with a
  // secret published in this file.
  if (!process.env.DATABASE_URL) {
    throw new Error('❌ Missing required environment variable: DATABASE_URL');
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('❌ Missing required environment variable: JWT_SECRET');
  }
  if (PUBLISHED_SECRETS.has(secret.trim().toLowerCase())) {
    throw new Error(
      '❌ JWT_SECRET is one of the example values shipped with this repository. ' +
      'Generate a real one: `node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))"`'
    );
  }
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `❌ JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters (got ${secret.length}).`
    );
  }
}

module.exports = env;
