const { getCountry } = require('./countries');

/**
 * Phone numbers are stored in E.164 (`+<dial code><national number>`), which is
 * what makes them comparable and unambiguous. Clients send the *national*
 * number only — the country code comes from the owning merchant's record, so no
 * one has to type or maintain a `+91` prefix by hand.
 */

/** Strip spaces, dashes, brackets and dots — anything a human might type. */
function stripFormatting(value) {
  return String(value ?? '').replace(/[\s\-().]/g, '');
}

/**
 * Compose a national number into E.164 using a country's dial code.
 *
 * Accepts what users and older clients actually send:
 *   - a bare national number      → "9876543210"
 *   - a national number with a leading trunk zero → "09876543210"
 *   - an already-complete E.164   → "+919876543210" (passed through if it
 *     matches the country, rejected if it claims a different one)
 *
 * @param {string} input       - what the client supplied
 * @param {string} countryCode - ISO-3166-1 alpha-2 of the owning merchant
 * @returns {{ ok: true, phone: string } | { ok: false, error: string }}
 */
function toE164(input, countryCode) {
  const country = getCountry(countryCode);
  if (!country) {
    return { ok: false, error: `Unsupported country code: ${countryCode}.` };
  }

  const cleaned = stripFormatting(input);
  if (!cleaned) {
    return { ok: false, error: 'Phone number is required.' };
  }

  let national = cleaned;

  if (cleaned.startsWith('+')) {
    if (!cleaned.startsWith(country.dialCode)) {
      return {
        ok: false,
        error: `Phone number must be a ${country.name} number (${country.dialCode}).`,
      };
    }
    national = cleaned.slice(country.dialCode.length);
  } else if (cleaned.startsWith('00')) {
    // International prefix used in much of Europe.
    const withPlus = `+${cleaned.slice(2)}`;
    if (!withPlus.startsWith(country.dialCode)) {
      return {
        ok: false,
        error: `Phone number must be a ${country.name} number (${country.dialCode}).`,
      };
    }
    national = withPlus.slice(country.dialCode.length);
  }

  // Drop a national trunk prefix, e.g. UK "07911..." dialled as +44 7911...
  if (national.length > 1 && national.startsWith('0')) {
    national = national.replace(/^0+/, '');
  }

  if (!/^\d+$/.test(national)) {
    return { ok: false, error: 'Phone number may only contain digits.' };
  }

  if (!country.nationalDigits.includes(national.length)) {
    const expected = country.nationalDigits.join(' or ');
    return {
      ok: false,
      error: `A ${country.name} phone number must be ${expected} digits (you entered ${national.length}).`,
    };
  }

  return { ok: true, phone: `${country.dialCode}${national}` };
}

/**
 * Split a stored E.164 number back into its national part, for pre-filling an
 * edit form. Returns the input unchanged if it doesn't carry the dial code.
 */
function toNational(phone, countryCode) {
  const country = getCountry(countryCode);
  const value = stripFormatting(phone);
  if (!country || !value.startsWith(country.dialCode)) return value;
  return value.slice(country.dialCode.length);
}

module.exports = { toE164, toNational, stripFormatting };
