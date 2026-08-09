import { getToken } from '../../../lib/server/session';
import { API_URL } from '../../../lib/server/apiUrl';

/**
 * A one-minute token the page can hand to Socket.io.
 *
 * A websocket handshake needs its credential in JavaScript, which is exactly
 * what the HttpOnly cookie exists to prevent for the real token. So the page
 * asks for this instead: the API mints a token scoped to opening a socket and
 * nothing else, valid for a minute. Every HTTP route refuses it.
 *
 * An XSS could call this and get a socket. It could not use the result to read
 * the catalogue, place an order, or do anything else — and it expires before
 * it could be carried anywhere.
 */


export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const token = getToken(req);
  if (!token) return res.status(401).json({ error: 'Not signed in.', code: 'NO_TOKEN' });

  try {
    const upstream = await fetch(`${API_URL}/auth/socket-token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const payload = await upstream.json();
    return res.status(upstream.status).json(payload);
  } catch (err) {
    console.error('Socket ticket proxy failed:', err.message);
    return res.status(502).json({ error: 'The server is unreachable.' });
  }
}
