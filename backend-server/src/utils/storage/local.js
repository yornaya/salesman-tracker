const fs = require('fs/promises');
const { createReadStream } = require('fs');
const path = require('path');

/**
 * Filesystem storage driver.
 *
 * The default, and correct for a single backend host — the files live on a
 * named Docker volume that outlives the container. It stops being correct the
 * moment a second replica exists, because each one would hold a different
 * subset of the photos and serve 404s for the rest. That is what the s3 driver
 * is for.
 */

const UPLOAD_ROOT = process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', '..', 'uploads');

/**
 * Resolve a stored path inside the upload root, or null if it escapes.
 *
 * Guards every operation rather than just deletes: a path arriving from the
 * database is still a path, and `../` in one of them should fail closed
 * wherever it turns up.
 */
function resolveInsideRoot(relativePath) {
  const root = path.resolve(UPLOAD_ROOT);
  const absolute = path.resolve(root, relativePath);
  // The separator check stops "/uploads-evil" passing a prefix test on
  // "/uploads".
  if (absolute !== root && !absolute.startsWith(root + path.sep)) return null;
  return absolute;
}

module.exports = {
  name: 'local',
  UPLOAD_ROOT,

  async save(relativePath, buffer) {
    const absolute = resolveInsideRoot(relativePath);
    if (!absolute) throw new Error(`Refusing to write outside the upload root: ${relativePath}`);

    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, buffer);
  },

  /**
   * @returns {Promise<{stream: ReadableStream, length: number}|null>} null when absent
   */
  async read(relativePath) {
    const absolute = resolveInsideRoot(relativePath);
    if (!absolute) return null;

    try {
      const { size } = await fs.stat(absolute);
      return { stream: createReadStream(absolute), length: size };
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  },

  /** Never throws: a missing file must not block the row update above it. */
  async remove(relativePath) {
    const absolute = resolveInsideRoot(relativePath);
    if (!absolute) {
      console.warn('Refusing to delete outside the upload root:', relativePath);
      return;
    }

    try {
      await fs.unlink(absolute);
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.warn('Failed to delete image:', relativePath, err.message);
      }
    }
  },
};
