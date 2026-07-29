/**
 * Countries a merchant can register under.
 *
 * Mirror of backend-server/src/utils/countries.js — the server validates
 * against its own copy, so the two must agree. India is first: it is the
 * default market.
 */
export const COUNTRIES = [
  { code: 'IN', name: 'India',                dialCode: '+91',  nationalDigits: [10] },
  { code: 'US', name: 'United States',        dialCode: '+1',   nationalDigits: [10] },
  { code: 'GB', name: 'United Kingdom',       dialCode: '+44',  nationalDigits: [10] },
  { code: 'AE', name: 'United Arab Emirates', dialCode: '+971', nationalDigits: [9] },
  { code: 'SG', name: 'Singapore',            dialCode: '+65',  nationalDigits: [8] },
  { code: 'AU', name: 'Australia',            dialCode: '+61',  nationalDigits: [9] },
  { code: 'CA', name: 'Canada',               dialCode: '+1',   nationalDigits: [10] },
  { code: 'DE', name: 'Germany',              dialCode: '+49',  nationalDigits: [10, 11] },
  { code: 'ZA', name: 'South Africa',         dialCode: '+27',  nationalDigits: [9] },
  { code: 'BD', name: 'Bangladesh',           dialCode: '+880', nationalDigits: [10] },
];

export const DEFAULT_COUNTRY_CODE = 'IN';

export function getCountry(code) {
  return COUNTRIES.find((c) => c.code === String(code || '').toUpperCase()) || null;
}

/** Dial code for an ISO country code, falling back to the default market. */
export function dialCodeFor(code) {
  return (getCountry(code) || getCountry(DEFAULT_COUNTRY_CODE)).dialCode;
}

/**
 * Strip a leading dial code so an edit form shows just the national number.
 * Stored numbers are E.164; users only ever type the national part.
 */
export function toNational(phone, countryCode) {
  const value = String(phone || '').replace(/[\s\-().]/g, '');
  const dial = dialCodeFor(countryCode);
  return value.startsWith(dial) ? value.slice(dial.length) : value.replace(/^\+/, '');
}

/** Longest national number this country accepts — used for maxLength. */
export function maxNationalDigits(countryCode) {
  const country = getCountry(countryCode) || getCountry(DEFAULT_COUNTRY_CODE);
  return Math.max(...country.nationalDigits);
}
