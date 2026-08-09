/** @type {import('next').NextConfig} */

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';

/**
 * The API origin, for connect-src and img-src.
 *
 * Storefront photos are served by the backend as static files, and every XHR
 * goes there too, so the CSP has to name it. Derived from the same env var the
 * client uses rather than hardcoded, or the policy would silently block every
 * request the moment this is deployed anywhere but localhost.
 */
function apiOrigin() {
  try {
    return new URL(API_URL).origin;
  } catch {
    return '';
  }
}

/**
 * Content Security Policy.
 *
 * 'unsafe-inline' in script-src is not optional here: the pages router inlines
 * __NEXT_DATA__ and its bootstrap on every page, and nonces need a server
 * component or middleware to generate per request.
 *
 * 'unsafe-eval' is allowed in development only. Webpack's dev build evaluates
 * every module as a string for hot reload and source maps, so a policy without
 * it leaves a blank page locally. Production builds never eval, and mapbox-gl
 * v3 runs its workers from a blob rather than eval, so it is dropped there —
 * which is the build that faces anyone.
 *
 * style-src likewise needs 'unsafe-inline': mapbox-gl sets element styles
 * directly for marker positioning.
 */
function contentSecurityPolicy() {
  const api = apiOrigin();
  const scriptSrc = ["'self'", "'unsafe-inline'"];
  if (process.env.NODE_ENV !== 'production') scriptSrc.push("'unsafe-eval'");

  return [
    "default-src 'self'",
    "base-uri 'self'",
    // Nothing here posts a form anywhere; every write is an XHR.
    "form-action 'self'",
    // Belt and braces with X-Frame-Options, which older browsers honour instead.
    "frame-ancestors 'none'",
    "object-src 'none'",
    `script-src ${scriptSrc.join(' ')}`,
    // mapbox-gl compiles its worker into a blob: URL.
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    // Map tiles and sprites from Mapbox; storefront photos from the API; data:
    // and blob: for the canvases mapbox-gl draws into.
    `img-src 'self' data: blob: https://api.mapbox.com ${api}`.trim(),
    // Tiles, geocoding, telemetry (events.mapbox.com), the API, and its socket.
    `connect-src 'self' https://api.mapbox.com https://events.mapbox.com ${api} ${api.replace(/^http/, 'ws')}`.trim(),
  ].join('; ');
}

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy() },
  // The dashboard holds a bearer token a click could act on. Never frame it.
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Map URLs carry client coordinates in the query string; don't leak them to
  // Mapbox as a Referer.
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Nothing here uses these, and saying so stops an injected script from
  // asking on the page's behalf.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  // Only meaningful over HTTPS; harmless on a plain-HTTP dev origin, which
  // browsers ignore it on.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
];

const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  // Next 16 writes AGENTS.md and CLAUDE.md into the project on every dev run.
  // Nothing here asked for them and they arrive untracked, ready to be
  // committed by accident.
  agentRules: false,
  // The version banner tells an attacker which advisories to reach for.
  poweredByHeader: false,
  env: {
    NEXT_PUBLIC_API_URL: API_URL,
    NEXT_PUBLIC_MAPBOX_TOKEN: process.env.NEXT_PUBLIC_MAPBOX_TOKEN || '',
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
    ];
  },
};

module.exports = nextConfig;
