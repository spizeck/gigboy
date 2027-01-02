import type { StorageAdapter } from './StorageAdapter.js';
import { localStorageAdapter } from './localStorageAdapter.js';
import { neonStorageAdapter } from './neonStorageAdapter.js';
import { supabaseStorageAdapter } from './supabaseStorageAdapter.js';

const provider = process.env.STORAGE_PROVIDER ?? 'local';

const adapters = {
  local: localStorageAdapter,
  supabase: supabaseStorageAdapter,
  neon: neonStorageAdapter,
} satisfies Record<string, StorageAdapter>;

type StorageProvider = keyof typeof adapters;

function isStorageProvider(value: string): value is StorageProvider {
  return Object.hasOwn(adapters, value);
}

/** Validates the storage backend selected by STORAGE_PROVIDER at process startup. */
export function validateStorageConfig(): void {
  if (!isStorageProvider(provider)) {
    throw new Error('STORAGE_PROVIDER must be one of "local", "supabase" or "neon".');
  }
  if (provider === 'local') {
    if (!process.env.ATTACHMENTS_DIR) {
      throw new Error('ATTACHMENTS_DIR environment variable is required when STORAGE_PROVIDER=local.');
    }
    return;
  }
  if (provider === 'supabase') {
    for (const name of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_STORAGE_BUCKET']) {
      if (!process.env[name]) {
        throw new Error(`${name} environment variable is required when STORAGE_PROVIDER=supabase.`);
      }
    }
    return;
  }
  const hasNeonNames = ['NEON_STORAGE_ENDPOINT', 'NEON_STORAGE_REGION', 'NEON_STORAGE_ACCESS_KEY_ID', 'NEON_STORAGE_SECRET_ACCESS_KEY', 'NEON_STORAGE_BUCKET']
    .every((name) => Boolean(process.env[name]));
  const hasAwsNames = ['AWS_ENDPOINT_URL_S3', 'AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'NEON_STORAGE_BUCKET']
    .every((name) => Boolean(process.env[name]));
  if (!hasNeonNames && !hasAwsNames) {
    throw new Error('Neon Object Storage requires NEON_STORAGE_ENDPOINT, NEON_STORAGE_REGION, NEON_STORAGE_ACCESS_KEY_ID, NEON_STORAGE_SECRET_ACCESS_KEY and NEON_STORAGE_BUCKET (AWS_ENDPOINT_URL_S3/AWS_REGION/AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY are accepted for local Neon CLI environments).');
  }
}

export const storageAdapter: StorageAdapter = isStorageProvider(provider) ? adapters[provider] : localStorageAdapter;
