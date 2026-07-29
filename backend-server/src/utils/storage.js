const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');

/**
 * Storefront image storage.
 *
 * Backed by the local filesystem, persisted by a named Docker volume. Every
 * filesystem detail is confined to this module — swapping in S3 or R2 means
 * reimplementing `save` and `remove` and nothing else.
 *
 * Single-host only: with more than one backend replica each would hold a
 * different subset of files. Move to object storage before scaling out.
 */

const UPLOAD_ROOT = process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads');

// Filenames are 32 random hex chars, so a URL cannot be guessed from a client
// id or business name. That unguessability is what protects the files, since
// they are served as static assets (an <img> tag cannot send an auth header).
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
  const relativePath = path.posix.join(
    folder,
    `${crypto.randomBytes(NAME_BYTES).toString('hex')}.jpg`
  );
  const absolutePath = path.join(UPLOAD_ROOT, relativePath);

  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, buffer);

  return relativePath;
}

/**
 * Delete a stored image. Never throws — a missing file must not block the row
 * update that referenced it.
 * @param {string|null} relativePath
 */
async function remove(relativePath) {
  if (!relativePath) return;

  // Refuse anything that escapes the upload root, in case a bad path ever
  // reaches here from the database.
  const absolutePath = path.resolve(UPLOAD_ROOT, relativePath);
  if (!absolutePath.startsWith(path.resolve(UPLOAD_ROOT))) {
    console.warn('Refusing to delete outside the upload root:', relativePath);
    return;
  }

  try {
    await fs.unlink(absolutePath);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.warn('Failed to delete image:', relativePath, err.message);
    }
  }
}

/** Public URL for a stored path, or null. Mirrors the static mount in app.js. */
function publicUrl(relativePath) {
  return relativePath ? `/uploads/${relativePath}` : null;
}

module.exports = { UPLOAD_ROOT, MAX_BYTES, validateJpeg, save, remove, publicUrl };
