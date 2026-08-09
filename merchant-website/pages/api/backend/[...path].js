import { getToken, setSession } from '../../../lib/server/session';
import { API_URL } from '../../../lib/server/apiUrl';

/**
 * Same-origin proxy to the API.
 *
 * Everything the dashboard calls goes through here. The point is the one line
 * that matters: the Authorization header is added on the server, from an
 * HttpOnly cookie, so the token never exists anywhere page JavaScript can
 * reach it. An XSS on the dashboard can still make requests as the merchant —
 * nothing stops that — but it cannot steal a seven-day credential and use it
 * from somewhere else, later, unattended.
 *
 * Bodies are streamed rather than parsed. Next's body parser would turn a
 * multipart upload into fields and drop the file, and re-encoding JSON would
 * mean two parsers having to agree on limits. Forwarding the raw bytes leaves
 * the API's own validation as the single authority on what is acceptable.
 */

export const config = {
  api: {
    bodyParser: false,
    // Storefront photos are capped at 5 MB by the API; this only needs to be
    // out of the way, since the real limit is enforced downstream.
    responseLimit: false,
  },
};


/** Headers that describe *this* hop and must not be replayed to the next. */
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'upgrade',
  'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
  // Never forwarded: the cookie carries the session, and the API has no
  // business seeing it. Authorization is set below from the cookie, so
  // anything a client sent is ignored rather than passed along.
  'cookie', 'authorization', 'host', 'content-length',
]);

function forwardableHeaders(req) {
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (!HOP_BY_HOP.has(key.toLowerCase())) headers[key] = value;
  }
  return headers;
}

/** Collect the raw request body, or undefined for methods that have none. */
function readBody(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(chunks.length ? Buffer.concat(chunks) : undefined));
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  const token = getToken(req);
  if (!token) {
    // Same shape the API uses, so the client's existing 401 handling applies
    // without knowing a proxy is involved.
    return res.status(401).json({ error: 'Not signed in.', code: 'NO_TOKEN' });
  }

  const segments = Array.isArray(req.query.path) ? req.query.path : [req.query.path];
  const search = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  const target = `${API_URL}/${segments.join('/')}${search}`;

  let upstream;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers: { ...forwardableHeaders(req), Authorization: `Bearer ${token}` },
      body: await readBody(req),
      redirect: 'manual',
    });
  } catch (err) {
    console.error('Proxy to API failed:', req.method, target, err.message);
    return res.status(502).json({ error: 'The server is unreachable. Please try again.' });
  }

  res.status(upstream.status);
  upstream.headers.forEach((value, key) => {
    // The API never sets cookies, but if it ever did they would belong to its
    // origin, not this one — passing them through would be a way to overwrite
    // the session cookie from outside.
    if (key.toLowerCase() === 'set-cookie') return;
    if (HOP_BY_HOP.has(key.toLowerCase())) return;
    res.setHeader(key, value);
  });

  const buffer = Buffer.from(await upstream.arrayBuffer());

  // If the API hands back a token, it becomes the session — and does not reach
  // the page.
  //
  // Changing a password bumps the account's token version, which invalidates
  // every existing token including the one that made the request. The API
  // returns a replacement so the merchant is not signed out by their own
  // successful change. Swapping it in here is what keeps that working now the
  // page cannot hold a token itself.
  //
  // Framed as a general rule rather than a special case for one path: nothing
  // the browser talks to has any reason to receive a raw token, so any token
  // in a successful response is treated the same way.
  if (upstream.ok && upstream.headers.get('content-type')?.includes('application/json')) {
    try {
      const payload = JSON.parse(buffer.toString('utf8'));
      if (typeof payload?.token === 'string') {
        setSession(req, res, payload.token);
        const { token: _replaced, ...rest } = payload;
        const stripped = Buffer.from(JSON.stringify(rest));
        res.setHeader('Content-Length', stripped.length);
        return res.end(stripped);
      }
    } catch {
      // Not JSON after all, or malformed. Pass it through untouched — this is
      // an optimisation on one field, not a parser the response depends on.
    }
  }

  res.end(buffer);
}
