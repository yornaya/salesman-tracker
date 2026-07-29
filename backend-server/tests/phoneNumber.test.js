/**
 * Phone normalisation tests.
 *
 * Clients send a *national* number and the country comes from the owning
 * merchant's record, so no UI has to hardcode a "+91" prefix. These pin the
 * composition rules, including the inputs real users actually type.
 */

const { toE164, toNational, stripFormatting } = require('../src/utils/phoneNumber');
const { COUNTRIES, getCountry, isSupportedCountry, dialCodeFor } = require('../src/utils/countries');

describe('country list', () => {
  test('India is first — it is the default market', () => {
    expect(COUNTRIES[0]).toMatchObject({ code: 'IN', dialCode: '+91' });
  });

  test('offers exactly 10 countries', () => {
    expect(COUNTRIES).toHaveLength(10);
  });

  test('every entry is well formed', () => {
    for (const c of COUNTRIES) {
      expect(c.code).toMatch(/^[A-Z]{2}$/);
      expect(c.dialCode).toMatch(/^\+\d{1,4}$/);
      expect(c.name).toEqual(expect.any(String));
      expect(c.nationalDigits.length).toBeGreaterThan(0);
    }
  });

  test('ISO codes are unique', () => {
    const codes = COUNTRIES.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  test('lookup is case-insensitive and rejects unknown codes', () => {
    expect(getCountry('in')).toMatchObject({ code: 'IN' });
    expect(isSupportedCountry('IN')).toBe(true);
    expect(isSupportedCountry('XX')).toBe(false);
    expect(getCountry('XX')).toBeNull();
    expect(dialCodeFor('XX')).toBeNull();
  });
});

describe('toE164', () => {
  test('composes a bare national number', () => {
    expect(toE164('9876543210', 'IN')).toEqual({ ok: true, phone: '+919876543210' });
  });

  test('strips the formatting people actually type', () => {
    expect(toE164('98765 43210', 'IN').phone).toBe('+919876543210');
    expect(toE164('(987) 654-3210', 'IN').phone).toBe('+919876543210');
    expect(toE164('987.654.3210', 'IN').phone).toBe('+919876543210');
  });

  test('drops a national trunk zero', () => {
    // A UK mobile written 07911123456 dials as +44 7911123456.
    expect(toE164('07911123456', 'GB')).toEqual({ ok: true, phone: '+447911123456' });
  });

  test('accepts an already-complete E.164 for the same country', () => {
    expect(toE164('+919876543210', 'IN')).toEqual({ ok: true, phone: '+919876543210' });
  });

  test('accepts the 00 international prefix', () => {
    expect(toE164('00919876543210', 'IN')).toEqual({ ok: true, phone: '+919876543210' });
  });

  test('rejects an E.164 number from a different country', () => {
    const result = toE164('+447911123456', 'IN');
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/must be a India number/i);
  });

  test.each([
    ['too short', '98765', 'IN'],
    ['too long', '98765432109', 'IN'],
  ])('rejects a national number that is %s', (_label, input, country) => {
    const result = toE164(input, country);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/must be 10 digits/i);
  });

  test('rejects letters', () => {
    const result = toE164('98765abcde', 'IN');
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/only contain digits/i);
  });

  test('rejects an empty value', () => {
    expect(toE164('', 'IN')).toEqual({ ok: false, error: 'Phone number is required.' });
    expect(toE164(null, 'IN').ok).toBe(false);
    expect(toE164(undefined, 'IN').ok).toBe(false);
  });

  test('rejects an unsupported country', () => {
    const result = toE164('9876543210', 'XX');
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/unsupported country/i);
  });

  test('honours per-country length rules', () => {
    // Singapore is 8 digits, UAE is 9 — a 10-digit Indian number fits neither.
    expect(toE164('98765432', 'SG')).toEqual({ ok: true, phone: '+6598765432' });
    expect(toE164('9876543210', 'SG').ok).toBe(false);
    expect(toE164('501234567', 'AE')).toEqual({ ok: true, phone: '+971501234567' });
  });

  test('accepts either length where a country has two', () => {
    // Germany allows 10 or 11 national digits.
    expect(toE164('1512345678', 'DE').ok).toBe(true);
    expect(toE164('15123456789', 'DE').ok).toBe(true);
    expect(toE164('151234567', 'DE').ok).toBe(false);
  });
});

describe('toNational', () => {
  test('strips the dial code for edit forms', () => {
    expect(toNational('+919876543210', 'IN')).toBe('9876543210');
    expect(toNational('+6598765432', 'SG')).toBe('98765432');
  });

  test('passes through a number that does not carry the dial code', () => {
    expect(toNational('9876543210', 'IN')).toBe('9876543210');
  });

  test('is the inverse of toE164', () => {
    for (const country of COUNTRIES) {
      const national = '1'.repeat(country.nationalDigits[0]);
      const composed = toE164(national, country.code);
      expect(composed.ok).toBe(true);
      expect(toNational(composed.phone, country.code)).toBe(national);
    }
  });

  test('handles an unsupported country without throwing', () => {
    expect(toNational('+919876543210', 'XX')).toBe('+919876543210');
  });
});

describe('stripFormatting', () => {
  test('removes spaces, dashes, brackets and dots only', () => {
    expect(stripFormatting(' (987) 654-3210. ')).toBe('9876543210');
    expect(stripFormatting('+91 98765 43210')).toBe('+919876543210');
  });
});
