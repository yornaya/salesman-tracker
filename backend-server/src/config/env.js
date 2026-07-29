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

// Validate critical env vars in production
if (env.NODE_ENV === 'production') {
  const required = ['DATABASE_URL', 'JWT_SECRET'];
  for (const key of required) {
    if (!env[key]) {
      throw new Error(`❌ Missing required environment variable: ${key}`);
    }
  }
}

module.exports = env;
