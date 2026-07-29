import Cookies from 'js-cookie';
import { DEFAULT_COUNTRY_CODE, dialCodeFor } from './countries';

/**
 * The signed-in merchant's profile, as stored at login.
 * Returns null before hydration or when the cookie is missing/corrupt.
 */
export function getMerchant() {
  try {
    const raw = Cookies.get('merchant_data');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * The merchant's country and dial code, for rendering phone inputs.
 *
 * Falls back to the default market so a merchant who signed in before
 * migration 008 (whose cookie predates the field) still gets a sane prefix.
 */
export function getMerchantCountry() {
  const merchant = getMerchant();
  const countryCode = merchant?.countryCode || DEFAULT_COUNTRY_CODE;
  return { countryCode, dialCode: merchant?.dialCode || dialCodeFor(countryCode) };
}
