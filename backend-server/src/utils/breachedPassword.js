const crypto = require('crypto');

/**
 * Check a password against Have I Been Pwned's breach corpus.
 *
 * Uses their k-anonymity range API: the password is SHA-1'd locally, the first
 * five hex characters of the digest are sent, and the response is the list of
 * every suffix sharing that prefix along with how many times each was seen.
 * The password never leaves this process, and the service cannot tell which of
 * the ~800 returned hashes was being asked about.
 *
 * SHA-1 is not a security choice here — it is the digest their corpus is
 * indexed by. Nothing is stored or compared against it beyond this lookup.
 *
 * Why this and not complexity rules: NIST 800-63B has advised against
 * mandatory symbols and mixed case for years, because they push people toward
 * predictable substitutions while barely denting the search space. Length plus
 * "has this exact password already been breached" is the guidance that
 * replaced them.
 */

const RANGE_URL = 'https://api.pwnedpasswords.com/range';

/** Slow enough to tolerate a cold connection, fast enough not to hang a form. */
const TIMEOUT_MS = 2500;

/**
 * How many appearances in the corpus make a password unusable.
 *
 * 1 rather than a higher threshold: this is a business system where an account
 * is a whole tenant's data, and a password in the corpus at all is one an
 * attacker's list already contains.
 */
const MAX_APPEARANCES = 0;

/**
 * @param {string} password
 * @returns {Promise<{breached: boolean, count: number, checked: boolean}>}
 *   `checked` is false when the service could not be reached — see the note
 *   about failing open below.
 */
async function isBreached(password) {
  if (typeof password !== 'string' || password.length === 0) {
    return { breached: false, count: 0, checked: false };
  }

  const digest = crypto.createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  const prefix = digest.slice(0, 5);
  const suffix = digest.slice(5);

  let body;
  try {
    const res = await fetch(`${RANGE_URL}/${prefix}`, {
      headers: {
        // Opts into padded responses: without it the size of the reply leaks
        // roughly how many hashes share the prefix.
        'Add-Padding': 'true',
        'User-Agent': 'salesman-tracker',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { breached: false, count: 0, checked: false };
    body = await res.text();
  } catch {
    // Fail open, deliberately.
    //
    // The alternative is that an outage at a third party — or a deployment
    // with no outbound network — stops anyone registering or changing a
    // password. Refusing a password change during an incident is the worse
    // failure, since a change is often the response to the incident. The
    // length floor still applies either way.
    return { breached: false, count: 0, checked: false };
  }

  for (const line of body.split('\n')) {
    const [hashSuffix, times] = line.trim().split(':');
    if (hashSuffix === suffix) {
      const count = parseInt(times, 10) || 0;
      return { breached: count > MAX_APPEARANCES, count, checked: true };
    }
  }

  return { breached: false, count: 0, checked: true };
}

module.exports = { isBreached, TIMEOUT_MS, MAX_APPEARANCES };
