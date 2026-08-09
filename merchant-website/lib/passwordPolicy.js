/**
 * The password rule, mirrored from the server.
 *
 * Must match backend-server/src/middleware/validators.js MIN_PASSWORD_LENGTH.
 * This lives in one file because it was previously copied into the login page
 * and the layout's change-password modal, and the two disagreed — the modal
 * checked one length while the input's minLength said another and the API
 * enforced a third, so users passed client validation and got a 400.
 *
 * The server also rejects passwords found in a public breach corpus. That
 * check cannot be mirrored here (it needs a network lookup the form should not
 * block on), so the message for it comes back from the API.
 */
export const MIN_PASSWORD_LENGTH = 12;
