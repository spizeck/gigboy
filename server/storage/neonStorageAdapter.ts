import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import type { StorageAdapter } from './StorageAdapter.js';

interface NeonStorageConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

function firstEnv(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name];
    if (value) return value;
  }
  return undefined;
}

function config(): NeonStorageConfig {
  const endpoint = firstEnv('NEON_STORAGE_ENDPOINT', 'AWS_ENDPOINT_URL_S3')?.replace(/\/+$/, '');
  const region = firstEnv('NEON_STORAGE_REGION', 'AWS_REGION');
  const accessKeyId = firstEnv('NEON_STORAGE_ACCESS_KEY_ID', 'AWS_ACCESS_KEY_ID');
  const secretAccessKey = firstEnv('NEON_STORAGE_SECRET_ACCESS_KEY', 'AWS_SECRET_ACCESS_KEY');
  const bucket = firstEnv('NEON_STORAGE_BUCKET');
  if (!endpoint || !region || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error('NEON_STORAGE_ENDPOINT, NEON_STORAGE_REGION, NEON_STORAGE_ACCESS_KEY_ID, NEON_STORAGE_SECRET_ACCESS_KEY and NEON_STORAGE_BUCKET are required.');
  }
  return { endpoint, region, accessKeyId, secretAccessKey, bucket };
}

/** Storage keys are generated server-side, but reject anything that could change object-path meaning. */
function validateKey(key: string): void {
  const parts = key.split('/');
  if (!key || key.includes('\\') || parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error('Invalid storage key');
  }
}

let cachedClient: { cacheKey: string; client: S3Client } | undefined;

function client(cfg: NeonStorageConfig): S3Client {
  const cacheKey = [cfg.endpoint, cfg.region, cfg.accessKeyId, cfg.secretAccessKey, cfg.bucket].join('\n');
  if (cachedClient?.cacheKey !== cacheKey) {
    cachedClient = {
      cacheKey,
      client: new S3Client({
        endpoint: cfg.endpoint,
        region: cfg.region,
        forcePathStyle: true,
        credentials: {
          accessKeyId: cfg.accessKeyId,
          secretAccessKey: cfg.secretAccessKey,
        },
      }),
    };
  }
  return cachedClient.client;
}

function isNotFound(err: unknown): boolean {
  const error = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return error.$metadata?.httpStatusCode === 404 || error.name === 'NotFound' || error.name === 'NoSuchKey';
}

function totalSize(contentLength: number | undefined, contentRange: string | undefined, range?: { start: number; end: number }): number {
  if (range && contentRange) {
    const total = Number(/^bytes \d+-\d+\/(\d+)$/.exec(contentRange)?.[1]);
    if (Number.isFinite(total)) return total;
  }
  return typeof contentLength === 'number' && contentLength >= 0 ? contentLength : 0;
}

function nodeStream(body: unknown): NodeJS.ReadableStream {
  if (!body) throw new Error('Neon Object Storage returned no object body.');
  if (body instanceof Readable) return body;
  const maybeWebStream = body as { transformToWebStream?: () => WebReadableStream };
  if (typeof maybeWebStream.transformToWebStream === 'function') {
    return Readable.fromWeb(maybeWebStream.transformToWebStream());
  }
  throw new Error('Neon Object Storage returned an unsupported object body.');
}

/**
 * Neon Object Storage-backed adapter. Credentials stay server-side; every browser request is still
 * authorized by Gigboy's Express routes before this adapter is touched.
 */
export const neonStorageAdapter: StorageAdapter = {
  async save(key, data, contentType) {
    validateKey(key);
    const cfg = config();
    await client(cfg).send(new PutObjectCommand({
      Bucket: cfg.bucket,
      Key: key,
      Body: data,
      ContentType: contentType || 'application/octet-stream',
    }));
  },

  async stat(key) {
    validateKey(key);
    const cfg = config();
    try {
      const object = await client(cfg).send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: key }));
      return {
        contentType: object.ContentType ?? 'application/octet-stream',
        sizeBytes: object.ContentLength ?? 0,
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  },

  async read(key, range) {
    validateKey(key);
    const cfg = config();
    try {
      const object = await client(cfg).send(new GetObjectCommand({
        Bucket: cfg.bucket,
        Key: key,
        ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
      }));
      return {
        stream: nodeStream(object.Body),
        contentType: object.ContentType ?? 'application/octet-stream',
        sizeBytes: totalSize(object.ContentLength, object.ContentRange, range),
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  },

  async delete(key) {
    validateKey(key);
    const cfg = config();
    try {
      await client(cfg).send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key }));
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  },
};
