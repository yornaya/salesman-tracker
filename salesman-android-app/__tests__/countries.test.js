/**
 * The app composes E.164 numbers locally (login and code lookup happen before
 * it knows which merchant the user belongs to), so these helpers have to agree
 * exactly with backend-server/src/utils/countries.js.
 */

import {
  COUNTRIES,
  DEFAULT_COUNTRY_CODE,
  getCountry,
  dialCodeFor,
  maxNationalDigits,
  sanitiseNational,
  toE164,
  toNational,
} from '../src/constants/countries';

describe('country list', () => {
  test('India is first and is the default', () => {
    expect(COUNTRIES[0].code).toBe('IN');
    expect(DEFAULT_COUNTRY_CODE).toBe('IN');
  });

  test('offers exactly 10 countries with unique ISO codes', () => {
    expect(COUNTRIES).toHaveLength(10);
    expect(new Set(COUNTRIES.map((c) => c.code)).size).toBe(10);
  });

  test('unknown codes fall back to the default market rather than throwing', () => {
    expect(getCountry('XX')).toBeNull();
    expect(dialCodeFor('XX')).toBe('+91');
    expect(maxNationalDigits('XX')).toBe(10);
  });
});

describe('sanitiseNational', () => {
  test('keeps digits only', () => {
    expect(sanitiseNational('98765 43210', 'IN')).toBe('9876543210');
    expect(sanitiseNational('(987) 654-3210', 'IN')).toBe('9876543210');
  });

  // Typing "+91..." into the field must not smuggle the dial code into the
  // national part, or the stored number would carry it twice.
  test('drops a typed plus sign', () => {
    expect(sanitiseNational('+919876543210', 'IN')).toBe('9198765432');
  });

  test('clips to the country length', () => {
    expect(sanitiseNational('123456789012345', 'IN')).toBe('1234567890');
    expect(sanitiseNational('123456789012345', 'SG')).toBe('12345678');
    expect(sanitiseNational('123456789012345', 'DE')).toBe('12345678901');
  });

  test('handles empty input', () => {
    expect(sanitiseNational('', 'IN')).toBe('');
    expect(sanitiseNational(null, 'IN')).toBe('');
    expect(sanitiseNational(undefined, 'IN')).toBe('');
  });
});

describe('toE164', () => {
  test('prefixes the country dial code', () => {
    expect(toE164('9876543210', 'IN')).toBe('+919876543210');
    expect(toE164('98765432', 'SG')).toBe('+6598765432');
    expect(toE164('501234567', 'AE')).toBe('+971501234567');
  });

  test('sanitises before composing', () => {
    expect(toE164('98765 43210', 'IN')).toBe('+919876543210');
  });
});

describe('toNational', () => {
  test('strips the dial code from a stored number', () => {
    expect(toNational('+919876543210', 'IN')).toBe('9876543210');
    expect(toNational('+6598765432', 'SG')).toBe('98765432');
  });

  test('passes through a number already in national form', () => {
    expect(toNational('9876543210', 'IN')).toBe('9876543210');
    expect(toNational('', 'IN')).toBe('');
    expect(toNational(null, 'IN')).toBe('');
  });

  test('round-trips with toE164 for every supported country', () => {
    for (const country of COUNTRIES) {
      const national = '1'.repeat(country.nationalDigits[0]);
      expect(toNational(toE164(national, country.code), country.code)).toBe(national);
    }
  });
});
