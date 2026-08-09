/**
 * The readable half of the session.
 *
 * The token lives in an HttpOnly cookie that page scripts cannot see, so pages
 * cannot check it to decide whether to render or redirect. This carries that
 * one bit and nothing else: forging it gets you a dashboard whose first
 * request 401s straight back to the login page.
 *
 * Kept apart from lib/server/session.js so importing the name into a page does
 * not drag server-only code into the browser bundle.
 */
export const FLAG_COOKIE = 'merchant_signed_in';
