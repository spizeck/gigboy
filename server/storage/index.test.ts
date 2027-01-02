// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

async function importStorageIndex(provider: string) {
  vi.resetModules();
  vi.stubEnv('STORAGE_PROVIDER', provider);
  return import('./index.js');
}

describe('storage provider selection', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('rejects inherited object property names as providers', async () => {
    const storage = await importStorageIndex('constructor');
    expect(() => storage.validateStorageConfig()).toThrow('STORAGE_PROVIDER must be one of');
  });

  it('keeps the local provider as the portable default path', async () => {
    const storage = await importStorageIndex('local');
    vi.stubEnv('ATTACHMENTS_DIR', '/tmp/gigboy-test-attachments');
    expect(() => storage.validateStorageConfig()).not.toThrow();
    expect(storage.storageAdapter).toHaveProperty('save');
  });
});
