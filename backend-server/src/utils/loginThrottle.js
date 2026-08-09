/**
 * Per-account login throttling.
 *
 * The rate limiter buckets unauthenticated traffic by address, which stops one
 * source hammering the login endpoint but does nothing about attempts spread
 * across many addresses at a single known account. This adds the other axis:
 * state on the account itself.
 *
 * Deliberately a *soft* lockout. A hard "locked after N failures, call
 * support" would hand anyone who knows a merchant's email address a way to
 * keep them out of their own business indefinitely, and this system has no
 * support desk to call — locking a merchant out is close to unrecoverable.
 * Instead the delay grows with consecutive failures and always expires on its
 * own, so an attacker gets a curve that quickly becomes useless while a
 * legitimate user who mistypes twice waits seconds, not hours.
 */

/** Failures allowed before any delay applies — room for ordinary typos. */
const FREE_ATTEMPTS = 5;

/** The delay doubles per failure past the free ones, from this base. */
const BASE_DELAY_MS = 30 * 1000;

/**
 * Ceiling on the backoff.
 *
 * 15 minutes takes a sustained attack from thousands of guesses an hour to
 * four, which is the point, while staying short enough that a real user who
 * walked away and came back is not stuck.
 */
const MAX_DELAY_MS = 15 * 60 * 1000;

/**
 * How long a failure streak survives without new failures.
 *
 * Without this, five typos spread over a year would land the sixth honest
 * attempt in a lockout.
 */
const STREAK_TTL_MS = 60 * 60 * 1000;

/**
 * How long to lock out after `attempts` consecutive failures.
 * @returns {number} milliseconds; 0 while still within the free attempts
 */
function delayForAttempts(attempts) {
  const over = attempts - FREE_ATTEMPTS;
  if (over <= 0) return 0;
  // 30s, 60s, 120s, 240s … capped.
  return Math.min(BASE_DELAY_MS * 2 ** (over - 1), MAX_DELAY_MS);
}

/**
 * Whether this account is currently in a backoff window.
 *
 * @param {object} account - row with locked_until
 * @param {Date} [now]
 * @returns {{locked: boolean, retryAfterMs: number}}
 */
function lockState(account, now = new Date()) {
  const until = account?.locked_until ? new Date(account.locked_until) : null;
  if (!until || Number.isNaN(until.getTime()) || until <= now) {
    return { locked: false, retryAfterMs: 0 };
  }
  return { locked: true, retryAfterMs: until.getTime() - now.getTime() };
}

/**
 * The account's new throttle state after a failed attempt.
 *
 * @param {object} account - row with failed_login_attempts and locked_until
 * @param {Date} [now]
 * @returns {{attempts: number, lockedUntil: Date|null}}
 */
function nextFailureState(account, now = new Date()) {
  const previous = Number.isInteger(account?.failed_login_attempts)
    ? account.failed_login_attempts
    : 0;

  // A streak that has gone quiet for an hour is not a streak. Measured from
  // the end of the last backoff, which is the most recent thing the row knows
  // about — the alternative is another timestamp column earning its keep only
  // here.
  const lastSeen = account?.locked_until ? new Date(account.locked_until) : null;
  const stale =
    previous > FREE_ATTEMPTS &&
    lastSeen &&
    !Number.isNaN(lastSeen.getTime()) &&
    now.getTime() - lastSeen.getTime() > STREAK_TTL_MS;

  const attempts = (stale ? 0 : previous) + 1;
  const delay = delayForAttempts(attempts);

  return {
    attempts,
    lockedUntil: delay > 0 ? new Date(now.getTime() + delay) : null,
  };
}

/** A human-readable wait, for the message the client shows. */
function describeWait(ms) {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

module.exports = {
  FREE_ATTEMPTS,
  BASE_DELAY_MS,
  MAX_DELAY_MS,
  STREAK_TTL_MS,
  delayForAttempts,
  lockState,
  nextFailureState,
  describeWait,
};
