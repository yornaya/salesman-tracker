const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';

/**
 * Absolute URL for an uploaded image.
 *
 * The API returns paths like "/uploads/clients/<hash>.jpg", which are served
 * from the server root — not from under /api — so the "/api" suffix has to be
 * stripped off the configured base.
 */
export function mediaUrl(pathOrUrl) {
  if (!pathOrUrl) return null;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${API_URL.replace(/\/api\/?$/, '')}${pathOrUrl}`;
}
