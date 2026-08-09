import { clearSession } from '../../../lib/server/session';

/**
 * Sign out.
 *
 * The session cookie is HttpOnly, so page JavaScript cannot delete it — only
 * the server that set it can. That is the whole reason this route exists.
 */
export default function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  clearSession(req, res);
  return res.status(200).json({ message: 'Signed out.' });
}
