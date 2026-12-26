import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import type { StorageAdapter } from './StorageAdapter.js';

interface SupabaseStorageConfig {
  baseUrl: string;
  serviceRoleKey: string;
  bucket: string;
}

function config(): SupabaseStorageConfig {
  const baseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, '');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET;
  if (!baseUrl || !serviceRoleKey || !bucket) {
    throw new Error('SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_STORAGE_BUCKET are required.');
  }
  return { baseUrl, serviceRoleKey, bucket };
}

/** Storage keys are generated server-side, but reject anything that could change path meaning. */
function encodeKey(key: string): string {
  const parts = key.split('/');
  if (!key || key.includes('\\') || parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error('Invalid storage key');
  }
  return parts.map(encodeURIComponent).join('/');
}

function objectPath({ bucket }: SupabaseStorageConfig, key: string): string {
  return `${encodeURIComponent(bucket)}/${encodeKey(key)}`;
}

function objectUrl(cfg: SupabaseStorageConfig, key: string, authenticated = false): string {
  return `${cfg.baseUrl}/storage/v1/object/${authenticated ? 'authenticated/' : ''}${objectPath(cfg, key)}`;
}

function objectInfoUrl(cfg: SupabaseStorageConfig, key: string): string {
  return `${cfg.baseUrl}/storage/v1/object/info/${objectPath(cfg, key)}`;
}

function authHeaders({ serviceRoleKey }: SupabaseStorageConfig): Record<string, string> {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
  };
}

async function drainResponseBody(response: Response): Promise<void> {
  await response.arrayBuffer().catch(() => undefined);
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown; error?: unknown };
    if (typeof body.message === 'string') return body.message;
    if (typeof body.error === 'string') return body.error;
  } catch {
    // Use the fallback below; response bodies are not always JSON.
  }
  return fallback;
}

function totalSizeFromHeaders(headers: Headers, range?: { start: number; end: number }): number {
  if (range) {
    const contentRange = headers.get('content-range');
    const total = contentRange ? Number(/^bytes \d+-\d+\/(\d+)$/.exec(contentRange)?.[1]) : NaN;
    if (Number.isFinite(total)) return total;
  }
  const length = Number(headers.get('content-length'));
  return Number.isFinite(length) && length >= 0 ? length : 0;
}

/** Supabase Storage-backed adapter. The service-role key never leaves the server. */
export const supabaseStorageAdapter: StorageAdapter = {
  async save(key, data, contentType) {
    const cfg = config();
    const response = await fetch(objectUrl(cfg, key), {
      method: 'POST',
      headers: {
        ...authHeaders(cfg),
        'Content-Type': contentType || 'application/octet-stream',
        'x-upsert': 'true',
      },
      body: data,
    });
    if (!response.ok) {
      throw new Error(`Supabase Storage upload failed (${response.status}): ${await errorMessage(response, response.statusText)}`);
    }
    await drainResponseBody(response);
  },

  async stat(key) {
    const cfg = config();
    const response = await fetch(objectInfoUrl(cfg, key), { headers: authHeaders(cfg) });
    if (response.status === 404) {
      await drainResponseBody(response);
      return null;
    }
    if (!response.ok) {
      throw new Error(`Supabase Storage info failed (${response.status}): ${await errorMessage(response, response.statusText)}`);
    }
    const body = (await response.json()) as { size?: unknown; content_type?: unknown; metadata?: { size?: unknown; mimetype?: unknown } };
    const size = typeof body.size === 'number' ? body.size : typeof body.metadata?.size === 'number' ? body.metadata.size : 0;
    const contentType = typeof body.content_type === 'string'
      ? body.content_type
      : typeof body.metadata?.mimetype === 'string'
        ? body.metadata.mimetype
        : 'application/octet-stream';
    return { contentType, sizeBytes: size };
  },

  async read(key, range) {
    const cfg = config();
    const headers: Record<string, string> = authHeaders(cfg);
    if (range) headers.Range = `bytes=${range.start}-${range.end}`;
    const response = await fetch(objectUrl(cfg, key, true), { headers });
    if (response.status === 404) {
      await drainResponseBody(response);
      return null;
    }
    if (!response.ok || !response.body) {
      throw new Error(`Supabase Storage download failed (${response.status}): ${await errorMessage(response, response.statusText)}`);
    }
    return {
      stream: Readable.fromWeb(response.body as WebReadableStream),
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
      sizeBytes: totalSizeFromHeaders(response.headers, range),
    };
  },

  async delete(key) {
    const cfg = config();
    const response = await fetch(objectUrl(cfg, key), {
      method: 'DELETE',
      headers: authHeaders(cfg),
    });
    if (!response.ok && response.status !== 404) {
      throw new Error(`Supabase Storage delete failed (${response.status}): ${await errorMessage(response, response.statusText)}`);
    }
    await drainResponseBody(response);
  },
};
