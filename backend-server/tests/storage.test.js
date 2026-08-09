/**
 * Storage Driver Tests
 *
 * The filesystem driver is correct for one backend host and wrong the moment
 * there are two, because each replica would hold a different subset of the
 * photos and 404 the rest. The s3 driver exists for that case, and these cover
 * the seam between them: the parts above the driver must behave identically
 * whichever one is loaded, and the local driver must not be talked out of its
 * upload root.
 *
 * The s3 driver's own behaviour is exercised against a real MinIO server
 * rather than a mock — a mock would agree with whatever the driver does, which
 * proves nothing about whether S3 agrees.
 */

process.env.JWT_SECRET = 'storage-test-secret-abcdefghijklmnopqr';

jest.mock('dotenv', () => ({ config: jest.fn() }));

const fs = require('fs/promises');
const os = require('os');
const path = require('path');

/** Load the storage module fresh with a given environment. */
function loadStorage(env = {}) {
  let mod;
  let error = null;
  jest.isolateModules(() => {
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try {
      mod = require('../src/utils/storage');
    } catch (err) {
      error = err;
    } finally {
      process.env = saved;
    }
  });
  return { storage: mod, error };
}

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]);

const collect = async (stream) => {
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  return Buffer.concat(chunks);
};

describe('choosing a driver', () => {
  it('defaults to local disk', () => {
    const { storage } = loadStorage({ STORAGE_DRIVER: undefined });
    expect(storage.DRIVER_NAME).toBe('local');
  });

  it('accepts s3 without needing the bucket until it is used', () => {
    // Deliberately lazy: requiring the module must not demand credentials, or
    // every test and every CLI script would need a bucket configured.
    const { storage, error } = loadStorage({ STORAGE_DRIVER: 's3' });
    expect(error).toBeNull();
    expect(storage.DRIVER_NAME).toBe('s3');
  });

  it('is case-insensitive', () => {
    expect(loadStorage({ STORAGE_DRIVER: 'S3' }).storage.DRIVER_NAME).toBe('s3');
  });

  it('refuses an unknown driver by name', () => {
    const { error } = loadStorage({ STORAGE_DRIVER: 'dropbox' });

    expect(error).toBeTruthy();
    expect(error.message).toMatch(/Unknown STORAGE_DRIVER "dropbox"/);
    expect(error.message).toMatch(/local, s3/);
  });
});

describe('behaviour that must not depend on the driver', () => {
  const local = loadStorage({ STORAGE_DRIVER: 'local' }).storage;
  const s3 = loadStorage({ STORAGE_DRIVER: 's3' }).storage;

  it('validates identically', () => {
    for (const storage of [local, s3]) {
      expect(storage.validateJpeg(JPEG)).toBeNull();
      expect(storage.validateJpeg(Buffer.from('nope'))).toMatch(/Only JPEG/);
      expect(storage.validateJpeg(Buffer.alloc(0))).toMatch(/empty/);
      expect(storage.validateJpeg(Buffer.alloc(storage.MAX_BYTES + 1, 0xff))).toMatch(/5 MB or smaller/);
    }
  });

  it('signs URLs identically', () => {
    // Photos are served through the API under both drivers, so the expiring
    // signature stays the one gate. Serving straight from a bucket would make
    // the URLs permanent again.
    for (const storage of [local, s3]) {
      expect(storage.publicUrl('clients/abc.jpg')).toMatch(/^\/uploads\/clients\/abc\.jpg\?e=\d+&s=[\w-]+$/);
      expect(storage.publicUrl(null)).toBeNull();
    }
  });

  it('agrees on the size limit', () => {
    expect(local.MAX_BYTES).toBe(s3.MAX_BYTES);
  });
});

describe('the local driver', () => {
  let root;
  let storage;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'storage-test-'));
    storage = loadStorage({ STORAGE_DRIVER: 'local', UPLOAD_DIR: root }).storage;
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('round-trips a file', async () => {
    const key = await storage.save(JPEG);

    expect(key).toMatch(/^clients\/[0-9a-f]{32}\.jpg$/);
    const file = await storage.read(key);
    expect(file.length).toBe(JPEG.length);
    expect(await collect(file.stream)).toEqual(JPEG);
  });

  it('never puts a backslash in the key', async () => {
    // The key becomes part of a URL and, under the other driver, an object
    // name. Neither wants a Windows separator.
    expect(await storage.save(JPEG)).not.toContain('\\');
  });

  it('reads a missing file as null rather than throwing', async () => {
    expect(await storage.read('clients/does-not-exist.jpg')).toBeNull();
  });

  it('deletes', async () => {
    const key = await storage.save(JPEG);
    await storage.remove(key);

    expect(await storage.read(key)).toBeNull();
  });

  it('never throws on a delete', async () => {
    await expect(storage.remove('clients/gone.jpg')).resolves.toBeUndefined();
    await expect(storage.remove(null)).resolves.toBeUndefined();
  });

  describe('staying inside the upload root', () => {
    it('refuses to read outside it', async () => {
      expect(await storage.read('../../etc/passwd')).toBeNull();
      expect(await storage.read('clients/../../../secrets.txt')).toBeNull();
    });

    it('refuses to delete outside it', async () => {
      const outside = path.join(os.tmpdir(), `storage-test-bystander-${Date.now()}.txt`);
      await fs.writeFile(outside, 'do not delete me');

      await storage.remove(path.relative(root, outside).split(path.sep).join('/'));

      // Still there: a path escaping the root is refused, not followed.
      await expect(fs.readFile(outside, 'utf8')).resolves.toBe('do not delete me');
      await fs.rm(outside, { force: true });
    });

    it('is not fooled by a sibling directory sharing the prefix', async () => {
      // "/uploads-evil" must not pass a naive startsWith("/uploads") test.
      expect(await storage.read(`../${path.basename(root)}-evil/file.jpg`)).toBeNull();
    });
  });
});
