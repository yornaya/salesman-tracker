const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const { verifyToken } = require('../utils/jwtHelper');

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

/**
 * Bucket a signed-in caller by who they are, and everyone else by address.
 *
 * Keying purely on IP does not survive how this system is actually used: the
 * app pings every 30 seconds, so a shop where several salesmen share one
 * Wi-Fi — or a carrier NAT, where thousands do — pools all of that traffic
 * into a single bucket, and one busy salesman locks out the rest.
 *
 * The token is verified rather than merely decoded. An unverified id would be
 * attacker-chosen, so a fresh one per request would sidestep the limit
 * entirely, and a borrowed one could be used to exhaust someone else's budget.
 * An unverified or expired token falls through to the address, so this can
 * never be used to *gain* a larger budget than an anonymous caller has.
 */
function callerKey(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    const { payload } = verifyToken(header.slice(7));
    if (payload && payload.id) return `${payload.role || 'user'}:${payload.id}`;
  }
  // ipKeyGenerator normalises IPv6 to a /56 prefix — without it a single
  // client can walk its own address space and mint a new bucket each request.
  return ipKeyGenerator(req.ip);
}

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
  // A tracked salesman spends 30 of these on location pings alone (one every
  // 30s), before any catalogue browsing or order placement. 200 was set when
  // pings were far less frequent and left almost no headroom for real work.
  max: isDev ? 5000 : 600,
  keyGenerator: callerKey,
  message: {
    error: `Too many API requests. Limit: ${isDev ? 5000 : 600} requests per 15 minutes.`,
  },
});

/**
 * Strict limiter for auth endpoints (login / register).
 * Mitigates brute-force attacks.
 *
 * Deliberately left on the address, not on `callerKey`: the traffic worth
 * limiting here is guessing at credentials, which by definition arrives
 * without a valid token. Bucketing by identity would give each guessed
 * account its own budget, which is the opposite of what this is for.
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
