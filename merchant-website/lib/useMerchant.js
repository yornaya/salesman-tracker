import { useSyncExternalStore } from 'react';
import { getMerchant, getMerchantCountry } from './merchant';
import { DEFAULT_COUNTRY_CODE, dialCodeFor } from './countries';

/**
 * Read the signed-in merchant's profile from its cookie.
 *
 * Every page that needed this used to do the same thing: an empty state, then
 * a `useEffect` that read the cookie and called setState. That is what the
 * pages-router advice was — read it after hydration so the server and client
 * markup agree — and it works, but it renders twice on every page load and
 * flashes an empty header in between.
 *
 * useSyncExternalStore says the same thing properly. It takes a server
 * snapshot, used for SSR and for the hydration pass, and a client snapshot
 * used from then on. React handles the changeover itself, so the markup still
 * matches on hydration without a cascading render to correct it afterwards.
 *
 * The snapshots must be referentially stable: React calls them on every render
 * and re-renders if the result differs by identity. getMerchant() parses JSON
 * and would hand back a fresh object each time, so the parsed value is cached
 * against the raw cookie string and only rebuilt when that string changes.
 */

/**
 * The cookie is only mutated by login and logout, both of which navigate. No
 * subscription is needed beyond satisfying the signature.
 */
const subscribe = () => () => {};

/** Cache keyed on the raw cookie, so repeated snapshots are identical. */
let cache = { raw: undefined, merchant: null, country: null };

function readMerchant() {
  const merchant = getMerchant();
  const raw = merchant ? JSON.stringify(merchant) : null;
  if (raw !== cache.raw) {
    cache = { raw, merchant, country: getMerchantCountry() };
  }
  return cache.merchant;
}

function readCountry() {
  readMerchant();
  return cache.country;
}

// Nothing is known on the server, and the same must be true of the hydration
// pass or the markup will not match.
const NO_MERCHANT = null;
const serverMerchant = () => NO_MERCHANT;

/**
 * The default market, used until the cookie is readable.
 *
 * The same fallback getMerchantCountry() applies when there is no cookie, so a
 * phone input renders a real dial code on the server instead of a blank that
 * fills in a moment later. Frozen, and built once, so its identity is stable
 * across renders — a fresh object here would re-render on every pass.
 */
const SERVER_COUNTRY = Object.freeze({
  countryCode: DEFAULT_COUNTRY_CODE,
  dialCode: dialCodeFor(DEFAULT_COUNTRY_CODE),
});
const serverCountry = () => SERVER_COUNTRY;

/** @returns {object|null} the merchant profile, or null before hydration */
export function useMerchant() {
  return useSyncExternalStore(subscribe, readMerchant, serverMerchant);
}

/** @returns {{countryCode: string|null, dialCode: string|null}} */
export function useMerchantCountry() {
  return useSyncExternalStore(subscribe, readCountry, serverCountry);
}
