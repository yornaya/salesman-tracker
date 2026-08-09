import { setSession } from '../../../lib/server/session';
import { API_URL } from '../../../lib/server/apiUrl';

/**
 * Sign in, and keep the token on the server side of the browser.
 *
 * The page posts credentials here instead of to the API directly. This asks
 * the API, then puts the token in an HttpOnly cookie and hands back only the
 * merchant profile — so the one thing worth stealing never reaches page
 * JavaScript at all.
 *
 * Registration goes through the same route, since it also returns a token and
 * signs the merchant straight in.
 */


export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const { register, ...credentials } = req.body || {};
  const endpoint = register ? '/auth/merchant/register' : '/auth/merchant/login';

  let upstream;
  let payload;
  try {
    upstream = await fetch(`${API_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
    });
    payload = await upstream.json();
  } catch (err) {
    console.error('Login proxy failed:', err.message);
    return res.status(502).json({ error: 'The server is unreachable. Please try again.' });
  }

  if (!upstream.ok || !payload?.token) {
    // Pass the API's own message through — it distinguishes bad credentials
    // from a throttled account, and the form shows whichever applies.
    return res.status(upstream.status).json(payload);
  }

  setSession(req, res, payload.token);

  // Everything except the token. The profile is not a credential and the
  // dashboard renders from it, so it goes back for the page to store.
  const { token, ...rest } = payload;
  return res.status(upstream.status).json(rest);
}
