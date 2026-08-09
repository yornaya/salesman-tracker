/**
 * Where the Next server reaches the API.
 *
 * NEXT_PUBLIC_API_URL is a *browser* address. It has to be, because the
 * browser is what uses it for image URLs and the socket. Server-side code in
 * these API routes cannot use it under Docker: inside the frontend container
 * "localhost:5000" is the frontend container, not the backend, and every proxy
 * request fails with a 502 that looks like the API being down.
 *
 * So the server gets its own variable, defaulting to the public one for the
 * ordinary case where both run on the same host.
 */
const API_URL =
  process.env.API_INTERNAL_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://localhost:5000/api';

module.exports = { API_URL };
