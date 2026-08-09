/**
 * Password Policy Tests
 *
 * Two halves: the breach lookup that replaced complexity rules, and the
 * per-account backoff that covers what an address-keyed rate limiter cannot.
 *
 * The lookup is a network call, so fetch is mocked per case. jest.setup.js
 * already blocks real outbound requests; these tests replace that default with
 * specific responses.
 */

const crypto = require('crypto');

const { isBreached } = require('../src/utils/breachedPassword');
const {
  FREE_ATTEMPTS,
  MAX_DELAY_MS,
  STREAK_TTL_MS,
  delayForAttempts,
  lockState,
  nextFailureState,
  describeWait,
} = require('../src/utils/loginThrottle');

/** The suffix HIBP would return for this password, and the prefix we'd send. */
function hibpParts(password) {
  const digest = crypto.createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  return { prefix: digest.slice(0, 5), suffix: digest.slice(5) };
}

/** Mock the range endpoint to return `lines` for any prefix. */
function mockRange(lines, { ok = true } = {}) {
  global.fetch = jest.fn(async () => ({ ok, status: ok ? 200 : 503, text: async () => lines.join('\n') }));
}

// ─── Breach lookup ────────────────────────────────────────────────────

describe('breached password lookup', () => {
  it('sends only the first five hash characters, never the password', async () => {
    const password = 'a-long-enough-passphrase';
    const { prefix } = hibpParts(password);
    mockRange(['0000000000000000000000000000000000A:1']);

    await isBreached(password);

    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${prefix}`);
    expect(url).not.toContain(password);
    // No body at all — it is a GET of a prefix.
    expect(options.body).toBeUndefined();
    expect(JSON.stringify(options)).not.toContain(password);
  });

  it('asks for padding, so the response size leaks nothing', async () => {
    mockRange(['0000000000000000000000000000000000A:1']);

    await isBreached('a-long-enough-passphrase');

    expect(global.fetch.mock.calls[0][1].headers['Add-Padding']).toBe('true');
  });

  it('reports a password whose suffix comes back in the range', async () => {
    const password = 'a-long-enough-passphrase';
    const { suffix } = hibpParts(password);
    mockRange([`${suffix}:4218`, '0000000000000000000000000000000000A:1']);

    await expect(isBreached(password)).resolves.toEqual({ breached: true, count: 4218, checked: true });
  });

  it('clears a password whose suffix is absent', async () => {
    mockRange(['0000000000000000000000000000000000A:1', '1111111111111111111111111111111111B:9']);

    await expect(isBreached('a-long-enough-passphrase')).resolves.toEqual({
      breached: false, count: 0, checked: true,
    });
  });

  it('ignores a suffix that only looks like a prefix match', async () => {
    const { suffix } = hibpParts('a-long-enough-passphrase');
    // Same opening characters, different hash — a substring match would fail.
    mockRange([`${suffix.slice(0, 20)}AAAAAAAAAAAAAAA:99`]);

    await expect(isBreached('a-long-enough-passphrase')).resolves.toMatchObject({ breached: false });
  });

  describe('when the service cannot be reached', () => {
    it('fails open on a network error', async () => {
      global.fetch = jest.fn(async () => { throw new Error('ENOTFOUND'); });

      // Refusing password changes during someone else's outage is the worse
      // failure — a change is often the response to an incident.
      await expect(isBreached('a-long-enough-passphrase')).resolves.toEqual({
        breached: false, count: 0, checked: false,
      });
    });

    it('fails open on a non-200', async () => {
      mockRange([], { ok: false });

      await expect(isBreached('a-long-enough-passphrase')).resolves.toMatchObject({
        breached: false, checked: false,
      });
    });

    it('fails open on a timeout', async () => {
      global.fetch = jest.fn(async () => {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      });

      await expect(isBreached('a-long-enough-passphrase')).resolves.toMatchObject({ checked: false });
    });

    it('says so, so a caller could tell "clean" from "unknown"', async () => {
      global.fetch = jest.fn(async () => { throw new Error('down'); });

      const { checked } = await isBreached('a-long-enough-passphrase');
      expect(checked).toBe(false);
    });
  });
});

// ─── Login backoff ────────────────────────────────────────────────────

describe('login backoff', () => {
  const at = (iso) => new Date(iso);

  it('lets ordinary typos through without delay', () => {
    for (let attempts = 1; attempts <= FREE_ATTEMPTS; attempts++) {
      expect(delayForAttempts(attempts)).toBe(0);
    }
  });

  it('doubles the wait for each failure past the free ones', () => {
    expect(delayForAttempts(FREE_ATTEMPTS + 1)).toBe(30_000);
    expect(delayForAttempts(FREE_ATTEMPTS + 2)).toBe(60_000);
    expect(delayForAttempts(FREE_ATTEMPTS + 3)).toBe(120_000);
    expect(delayForAttempts(FREE_ATTEMPTS + 4)).toBe(240_000);
  });

  it('caps the wait, so an account is never locked out for good', () => {
    // A hard lock would let anyone who knows a merchant's email keep them out
    // of their own business, and there is no support desk to call.
    expect(delayForAttempts(FREE_ATTEMPTS + 50)).toBe(MAX_DELAY_MS);
    expect(delayForAttempts(FREE_ATTEMPTS + 500)).toBe(MAX_DELAY_MS);
  });

  describe('reading the lock on an account row', () => {
    it('treats a future locked_until as locked', () => {
      const state = lockState({ locked_until: at('2026-01-01T00:05:00Z') }, at('2026-01-01T00:00:00Z'));
      expect(state).toEqual({ locked: true, retryAfterMs: 5 * 60 * 1000 });
    });

    it('treats a past locked_until as expired', () => {
      const state = lockState({ locked_until: at('2026-01-01T00:00:00Z') }, at('2026-01-01T00:05:00Z'));
      expect(state.locked).toBe(false);
    });

    it('treats a clean account as unlocked', () => {
      expect(lockState({ locked_until: null }).locked).toBe(false);
      expect(lockState({}).locked).toBe(false);
      expect(lockState(null).locked).toBe(false);
    });

    it('ignores an unparseable timestamp rather than locking forever', () => {
      expect(lockState({ locked_until: 'not-a-date' }).locked).toBe(false);
    });
  });

  describe('recording a failure', () => {
    it('counts up without locking while attempts are free', () => {
      const next = nextFailureState({ failed_login_attempts: 2, locked_until: null });
      expect(next).toEqual({ attempts: 3, lockedUntil: null });
    });

    it('starts locking once the free attempts are gone', () => {
      const now = at('2026-01-01T00:00:00Z');
      const next = nextFailureState({ failed_login_attempts: FREE_ATTEMPTS, locked_until: null }, now);

      expect(next.attempts).toBe(FREE_ATTEMPTS + 1);
      expect(next.lockedUntil.getTime()).toBe(now.getTime() + 30_000);
    });

    it('starts from zero on an account that has never failed', () => {
      expect(nextFailureState({}).attempts).toBe(1);
      expect(nextFailureState(null).attempts).toBe(1);
    });

    it('forgets a streak that has gone quiet', () => {
      const now = at('2026-06-01T12:00:00Z');
      const longAgo = new Date(now.getTime() - STREAK_TTL_MS - 1000);

      const next = nextFailureState(
        { failed_login_attempts: 20, locked_until: longAgo.toISOString() },
        now
      );

      // Otherwise five typos spread over a year would land the sixth honest
      // attempt in a lockout.
      expect(next.attempts).toBe(1);
      expect(next.lockedUntil).toBeNull();
    });

    it('keeps a streak that is still warm', () => {
      const now = at('2026-06-01T12:00:00Z');
      const recent = new Date(now.getTime() - 60_000);

      const next = nextFailureState(
        { failed_login_attempts: FREE_ATTEMPTS + 1, locked_until: recent.toISOString() },
        now
      );

      expect(next.attempts).toBe(FREE_ATTEMPTS + 2);
      expect(next.lockedUntil.getTime()).toBe(now.getTime() + 60_000);
    });
  });

  describe('describing the wait', () => {
    it.each([
      [1_000, '1 second'],
      [30_000, '30 seconds'],
      [60_000, '1 minute'],
      [90_000, '2 minutes'],
      [MAX_DELAY_MS, '15 minutes'],
    ])('renders %ims as %s', (ms, expected) => {
      expect(describeWait(ms)).toBe(expected);
    });
  });
});
