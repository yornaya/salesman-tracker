/**
 * Signed Upload URL Tests
 *
 * Storefront photos are served as static files, because an <img> tag cannot
 * send an Authorization header. That left the unguessable filename as the only
 * protection, which makes every URL a permanent capability: one leaked link
 * worked forever, for anyone, and there was no way to withdraw it.
 *
 * The signature turns the URL into a lease. These cover the two ways that can
 * go wrong — a signature that does not actually bind the path it is attached
 * to, and an expiry that does not actually expire.
 */

process.env.JWT_SECRET = 'signed-upload-test-secret-abcdefghijklmnop';

jest.mock('dotenv', () => ({ config: jest.fn() }));

const { signedUrl, verifyUrl, TTL_MS, SKEW_MS } = require('../src/utils/signedUpload');

const PATH = 'clients/0123456789abcdef0123456789abcdef.jpg';

/** Pull { path, e, s } back out of a signed URL. */
function parse(url) {
  const [pathname, query] = url.split('?');
  const params = new URLSearchParams(query);
  return {
    path: pathname.replace('/uploads/', ''),
    e: params.get('e'),
    s: params.get('s'),
  };
}

describe('signing', () => {
  it('produces a URL an <img> tag can use unchanged', () => {
    const url = signedUrl(PATH);

    expect(url).toMatch(/^\/uploads\/clients\/[0-9a-f]{32}\.jpg\?e=\d+&s=[\w-]+$/);
  });

  it('returns null for no path, as the callers expect', () => {
    expect(signedUrl(null)).toBeNull();
    expect(signedUrl('')).toBeNull();
    expect(signedUrl(undefined)).toBeNull();
  });

  it('verifies its own output', () => {
    const { path, e, s } = parse(signedUrl(PATH));

    expect(verifyUrl(path, e, s)).toEqual({ valid: true });
  });

  it('sets the expiry a day out', () => {
    const now = Date.now();
    const { e } = parse(signedUrl(PATH, now));

    expect(Number(e)).toBe(now + TTL_MS);
  });
});

describe('a signature binds the path it was issued for', () => {
  it('rejects the signature moved to a different file', () => {
    const { e, s } = parse(signedUrl(PATH));

    // The whole point: otherwise one valid link is a key to every upload.
    const other = 'clients/ffffffffffffffffffffffffffffffff.jpg';
    expect(verifyUrl(other, e, s).valid).toBe(false);
  });

  it('rejects a tampered expiry', () => {
    const { path, e, s } = parse(signedUrl(PATH));
    const later = String(Number(e) + 365 * 24 * 60 * 60 * 1000);

    expect(verifyUrl(path, later, s).valid).toBe(false);
  });

  it('rejects a forged signature of the right shape', () => {
    const { path, e, s } = parse(signedUrl(PATH));
    // Same length, one character different — a length-only check would pass.
    const forged = (s[0] === 'A' ? 'B' : 'A') + s.slice(1);

    expect(verifyUrl(path, e, forged)).toEqual({ valid: false, reason: 'mismatch' });
  });

  it('rejects an unsigned request outright', () => {
    expect(verifyUrl(PATH, undefined, undefined)).toEqual({ valid: false, reason: 'unsigned' });
    expect(verifyUrl(PATH, '', '')).toEqual({ valid: false, reason: 'unsigned' });
  });

  it('rejects a non-numeric expiry without throwing', () => {
    const { path, s } = parse(signedUrl(PATH));

    expect(verifyUrl(path, 'tomorrow', s)).toEqual({ valid: false, reason: 'malformed' });
  });

  it('survives a signature of a wildly different length', () => {
    const { path, e } = parse(signedUrl(PATH));

    // timingSafeEqual throws on mismatched lengths — this must be caught
    // before it gets there, or an attacker crashes the request instead.
    expect(() => verifyUrl(path, e, 'x')).not.toThrow();
    expect(() => verifyUrl(path, e, 'x'.repeat(10000))).not.toThrow();
    expect(verifyUrl(path, e, 'x').valid).toBe(false);
  });

  it('rejects a traversal attempt, since the path is what was signed', () => {
    const { e, s } = parse(signedUrl(PATH));

    expect(verifyUrl('../../etc/passwd', e, s).valid).toBe(false);
    expect(verifyUrl(`../../${PATH}`, e, s).valid).toBe(false);
  });
});

describe('expiry', () => {
  it('accepts a link inside its window', () => {
    const issued = Date.now();
    const { path, e, s } = parse(signedUrl(PATH, issued));

    expect(verifyUrl(path, e, s, issued + TTL_MS - 1000).valid).toBe(true);
  });

  it('refuses a link past its window', () => {
    const issued = Date.now();
    const { path, e, s } = parse(signedUrl(PATH, issued));

    // A copy taken today should not work tomorrow.
    const wellPast = issued + TTL_MS + SKEW_MS + 1000;
    expect(verifyUrl(path, e, s, wellPast)).toEqual({ valid: false, reason: 'expired' });
  });

  it('tolerates a little clock skew rather than failing on the boundary', () => {
    const issued = Date.now();
    const { path, e, s } = parse(signedUrl(PATH, issued));

    expect(verifyUrl(path, e, s, issued + TTL_MS + SKEW_MS - 1000).valid).toBe(true);
  });
});

describe('key handling', () => {
  it('produces a different signature under a different secret', () => {
    const { path, e, s } = parse(signedUrl(PATH));

    jest.resetModules();
    process.env.JWT_SECRET = 'a-completely-different-secret-value-here';
    const reloaded = require('../src/utils/signedUpload');

    // Rotating JWT_SECRET should invalidate outstanding image links too.
    expect(reloaded.verifyUrl(path, e, s).valid).toBe(false);

    process.env.JWT_SECRET = 'signed-upload-test-secret-abcdefghijklmnop';
    jest.resetModules();
  });
});
