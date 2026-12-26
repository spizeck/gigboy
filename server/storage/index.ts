import type { StorageAdapter } from './StorageAdapter.js';
import { localStorageAdapter } from './localStorageAdapter.js';
import { supabaseStorageAdapter } from './supabaseStorageAdapter.js';

const provider = process.env.STORAGE_PROVIDER ?? 'local';

/** Validates the storage backend selected by STORAGE_PROVIDER at process startup. */
export function validateStorageConfig(): void {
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
  throw new Error('STORAGE_PROVIDER must be either "local" or "supabase".');
}

export const storageAdapter: StorageAdapter = provider === 'supabase' ? supabaseStorageAdapter : localStorageAdapter;
