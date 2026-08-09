const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} = require('@aws-sdk/client-s3');

/**
 * S3-compatible object storage driver.
 *
 * Speaks plain S3, so the same code covers AWS S3, Cloudflare R2, Backblaze B2
 * and MinIO — the differences are all endpoint and credentials, which is why
 * they are configuration rather than code.
 *
 * This is what makes a second backend replica possible. With the local driver
 * each replica holds a different subset of the photos and serves 404s for the
 * rest; here every replica reads the same bucket.
 *
 * Objects are still served through this API, not straight from the bucket, so
 * the expiring signature in utils/signedUpload stays the single gate on who
 * can see a photo. The bucket itself must stay private — a public bucket would
 * hand out permanent URLs again and undo that.
 */

const REQUIRED = ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'];

function config() {
  const missing = REQUIRED.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(
      `STORAGE_DRIVER=s3 needs ${missing.join(', ')}. ` +
      'Set them in the environment, or leave STORAGE_DRIVER unset to keep using local disk.'
    );
  }

  return {
    bucket: process.env.S3_BUCKET,
    // R2 and MinIO ignore the region but the SDK insists on one being present.
    region: process.env.S3_REGION || 'auto',
    endpoint: process.env.S3_ENDPOINT || undefined,
    // Required by MinIO and by R2's S3 endpoint; harmless on AWS, where the
    // SDK prefers virtual-hosted style anyway.
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    },
  };
}

let client = null;
let bucket = null;

/** Built on first use so a local-driver deployment never constructs one. */
function getClient() {
  if (!client) {
    const { bucket: configuredBucket, ...clientConfig } = config();
    bucket = configuredBucket;
    client = new S3Client(clientConfig);
  }
  return client;
}

/** Not found, across the several shapes S3-compatible services report it. */
function isNotFound(err) {
  return (
    err?.name === 'NoSuchKey' ||
    err?.name === 'NotFound' ||
    err?.$metadata?.httpStatusCode === 404
  );
}

module.exports = {
  name: 's3',

  async save(relativePath, buffer) {
    await getClient().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: relativePath,
        Body: buffer,
        ContentType: 'image/jpeg',
        // Belt and braces against a bucket that is accidentally public: even
        // then, a browser is told to download rather than render.
        ContentDisposition: 'inline',
      })
    );
  },

  /**
   * @returns {Promise<{stream: ReadableStream, length: number}|null>} null when absent
   */
  async read(relativePath) {
    try {
      const res = await getClient().send(
        new GetObjectCommand({ Bucket: bucket, Key: relativePath })
      );
      return { stream: res.Body, length: res.ContentLength };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  },

  /** Never throws, matching the local driver: a failed delete must not block
   *  the row update that referenced the object. */
  async remove(relativePath) {
    try {
      await getClient().send(new DeleteObjectCommand({ Bucket: bucket, Key: relativePath }));
    } catch (err) {
      if (!isNotFound(err)) {
        console.warn('Failed to delete object:', relativePath, err.message);
      }
    }
  },
};
