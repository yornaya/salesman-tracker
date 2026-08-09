const crypto = require('crypto');
const path = require('path');
const { signedUrl } = require('../signedUpload');

/**
 * Storefront image storage.
 *
 * Everything about *where* bytes live is behind a driver; everything above
 * this line — validation, naming, URL signing — is the same either way.
 *
 *   STORAGE_DRIVER=local  (default) filesystem, one host only
 *   STORAGE_DRIVER=s3     any S3-compatible bucket: AWS, R2, B2, MinIO
 *
 * The local driver is correct until there is a second backend replica, at
 * which point each one holds a different subset of the photos and serves 404s
 * for the rest.
 */

const DRIVERS = {
  local: () => require('./local'),
  s3: () => require('./s3'),
};

const DRIVER_NAME = (process.env.STORAGE_DRIVER || 'local').toLowerCase();

if (!DRIVERS[DRIVER_NAME]) {
  throw new Error(
    `Unknown STORAGE_DRIVER "${DRIVER_NAME}". Expected one of: ${Object.keys(DRIVERS).join(', ')}.`
  );
}

// Required rather than imported: loading the s3 driver pulls in the AWS SDK,
// which a local-disk deployment has no reason to pay for.
const driver = DRIVERS[DRIVER_NAME]();

// Filenames are 32 random hex chars, so a URL cannot be guessed from a client
// id or business name. Unguessability is not the only protection any more —
// see utils/signedUpload — but it still means one leaked link tells an
// attacker nothing about the next one.
const NAME_BYTES = 16;

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * JPEG magic bytes. Checked instead of trusting the multipart Content-Type,
 * which the client controls and can simply lie about.
 */
function isJpeg(buffer) {
  return (
    buffer.length > 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  );
}

/**
 * Validate an uploaded buffer, returning a human-readable reason if unusable.
 * @returns {string|null} error message, or null when the buffer is acceptable
 */
function validateJpeg(buffer) {
  if (!buffer || buffer.length === 0) return 'The uploaded file is empty.';
  if (buffer.length > MAX_BYTES) {
    return `Image must be ${MAX_BYTES / (1024 * 1024)} MB or smaller.`;
  }
  if (!isJpeg(buffer)) return 'Only JPEG images are accepted.';
  return null;
}

/**
 * Persist an image and return the path to store on the row.
 * @param {Buffer} buffer
 * @param {string} folder - logical grouping, e.g. 'clients'
 * @returns {Promise<string>} relative path, e.g. "clients/a1b2….jpg"
 */
async function save(buffer, folder = 'clients') {
  // posix.join even on Windows: this string becomes an object key and part of
  // a URL, neither of which wants a backslash.
  const relativePath = path.posix.join(
    folder,
    `${crypto.randomBytes(NAME_BYTES).toString('hex')}.jpg`
  );

  await driver.save(relativePath, buffer);
  return relativePath;
}

/**
 * Open a stored image for reading.
 * @returns {Promise<{stream: ReadableStream, length: number}|null>} null when absent
 */
function read(relativePath) {
  if (!relativePath) return Promise.resolve(null);
  return driver.read(relativePath);
}

/** Delete a stored image. Never throws. */
async function remove(relativePath) {
  if (!relativePath) return;
  await driver.remove(relativePath);
}

/**
 * URL for a stored path, or null.
 *
 * Signed and time-bounded. The name is kept for its callers, but the URL is no
 * longer "public" in the sense of working forever — see utils/signedUpload.
 * Identical under both drivers: images are always served through this API, so
 * the signature stays the one gate on who can see a photo.
 */
function publicUrl(relativePath) {
  return signedUrl(relativePath);
}

module.exports = {
  DRIVER_NAME,
  // Only meaningful for the local driver; kept for tests and for anything
  // still reasoning about the on-disk layout.
  UPLOAD_ROOT: driver.UPLOAD_ROOT,
  MAX_BYTES,
  validateJpeg,
  save,
  read,
  remove,
  publicUrl,
};
