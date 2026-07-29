const rateLimit = require('express-rate-limit');

/**
 * Shared configuration for all rate limiters.
 */
const defaultOptions = {
  standardHeaders: true,   // Return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false,    // Disable the `X-RateLimit-*` headers
  message: {
    error: 'Too many requests. Please try again later.',
  },
};

// Loosen limits in development and under test so a suite that exercises many
// auth endpoints in one process doesn't exhaust the shared budget. The
// middleware still runs — only the ceiling changes.
const isDev = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';

/**
 * General API limiter — applied to all routes as a baseline.
 */
const apiLimiter = rateLimit({
  ...defaultOptions,
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: isDev ? 5000 : 200,
  message: {
    error: `Too many API requests. Limit: ${isDev ? 5000 : 200} requests per 15 minutes.`,
  },
});

/**
 * Strict limiter for auth endpoints (login / register).
 * Mitigates brute-force attacks.
 */
const authLimiter = rateLimit({
  ...defaultOptions,
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: isDev ? 200 : 10,
  message: {
    error: 'Too many login attempts. Please try again after 15 minutes.',
  },
});

module.exports = {
  apiLimiter,
  authLimiter,
};
