/**
 * The country list is duplicated in three places — there is no shared package
 * between the backend, the Next.js site and the Expo app. The server validates
 * `countryCode` against its own copy and composes every stored phone number
 * from it, so a client list that has drifted would let a merchant pick a
 * country the server then rejects, or render the wrong dial code.
 *
 * This reads the two client copies as text and checks they declare exactly the
 * same countries, in the same order, with the same dial codes.
 */

const fs = require('fs');
const path = require('path');
const { COUNTRIES } = require('../src/utils/countries');

const CLIENT_LISTS = {
  'merchant-website/lib/countries.js': path.join(
    __dirname, '..', '..', 'merchant-website', 'lib', 'countries.js'
  ),
  'salesman-android-app/src/constants/countries.js': path.join(
    __dirname, '..', '..', 'salesman-android-app', 'src', 'constants', 'countries.js'
  ),
};

/** Pull the { code, name, dialCode, nationalDigits } rows out of a source file. */
function parseCountries(source) {
  const entryPattern =
    /\{\s*code:\s*'([A-Z]{2})',\s*name:\s*'([^']+)',\s*dialCode:\s*'(\+\d+)',\s*nationalDigits:\s*\[([\d,\s]+)\]\s*\}/g;

  const found = [];
  let match;
  while ((match = entryPattern.exec(source)) !== null) {
    found.push({
      code: match[1],
      name: match[2],
      dialCode: match[3],
      nationalDigits: match[4].split(',').map((n) => parseInt(n.trim(), 10)),
    });
  }
  return found;
}

describe('country list parity across backend and clients', () => {
  test.each(Object.keys(CLIENT_LISTS))('%s matches the backend list exactly', (label) => {
    const source = fs.readFileSync(CLIENT_LISTS[label], 'utf8');
    const clientCountries = parseCountries(source);

    // A parse failure would silently pass an empty-vs-empty comparison.
    expect(clientCountries.length).toBe(COUNTRIES.length);
    expect(clientCountries).toEqual(COUNTRIES);
  });

  test.each(Object.keys(CLIENT_LISTS))('%s declares the same default country', (label) => {
    const source = fs.readFileSync(CLIENT_LISTS[label], 'utf8');
    expect(source).toMatch(/DEFAULT_COUNTRY_CODE\s*=\s*'IN'/);
  });
});
