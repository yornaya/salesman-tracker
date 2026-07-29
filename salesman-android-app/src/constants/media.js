const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:5000/api';

/**
 * Absolute URL for an uploaded image.
 *
 * The API returns paths like "/uploads/clients/<hash>.jpg" served from the
 * server root, not from under /api, so the "/api" suffix must be stripped.
 */
export function mediaUrl(pathOrUrl) {
  if (!pathOrUrl) return null;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${API_URL.replace(/\/api\/?$/, '')}${pathOrUrl}`;
}
