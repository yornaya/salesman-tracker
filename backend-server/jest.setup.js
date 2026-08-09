/* eslint-env jest */

/**
 * Block outbound network from the test suite.
 *
 * Registration and password changes check the new password against Have I
 * Been Pwned. Left alone, running the suite makes a real HTTPS request per
 * case: slow, dependent on someone else's uptime, and it leaks the fact that
 * the suite ran to a third party.
 *
 * The default answer is "prefix not found", i.e. not breached, which is what
 * an ordinary fixture password should be. Tests that care about the breached
 * path mock fetch themselves — see breachedPassword.test.js.
 *
 * Anything else calling fetch throws rather than escaping quietly, so a new
 * outbound dependency shows up as a failure instead of a slow test.
 */
global.fetch = jest.fn(async (url) => {
  if (String(url).startsWith('https://api.pwnedpasswords.com/range/')) {
    return {
      ok: true,
      status: 200,
      // A realistic-looking body whose suffixes match nothing.
      text: async () => '0000000000000000000000000000000000A:3\n1111111111111111111111111111111111B:9',
    };
  }
  throw new Error(`Unmocked network call in tests: ${url}`);
});
