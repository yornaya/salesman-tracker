/**
 * Supported merchant countries.
 *
 * A merchant picks one at registration; every phone number stored under that
 * merchant is then composed as `<dialCode><nationalNumber>` so nobody has to
 * type a country code by hand.
 *
 * India is deliberately first — it is the primary market and the default.
 *
 * Keep this list in sync with its two client-side copies:
 *   merchant-website/lib/countries.js
 *   salesman-android-app/src/constants/countries.js
 *
 * `nationalDigits` is the expected length of the subscriber number, used to
 * reject obvious typos. Where a country genuinely varies, it lists each length.
 */
const COUNTRIES = [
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

const DEFAULT_COUNTRY_CODE = 'IN';

const BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c]));

/** Look up a country by ISO-3166-1 alpha-2 code. */
function getCountry(code) {
  return BY_CODE.get(String(code || '').toUpperCase()) || null;
}

/** Whether the given ISO code is one we support. */
function isSupportedCountry(code) {
  return BY_CODE.has(String(code || '').toUpperCase());
}

/** The dial code for an ISO country code, or null if unsupported. */
function dialCodeFor(code) {
  return getCountry(code)?.dialCode ?? null;
}

module.exports = {
  COUNTRIES,
  DEFAULT_COUNTRY_CODE,
  getCountry,
  isSupportedCountry,
  dialCodeFor,
};
