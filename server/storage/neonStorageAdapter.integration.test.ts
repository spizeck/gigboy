// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { text } from 'node:stream/consumers';
import { afterAll, describe, expect, it } from 'vitest';
import { neonStorageAdapter as storage } from './neonStorageAdapter.js';

const required = [
  'NEON_STORAGE_ENDPOINT',
  'NEON_STORAGE_REGION',
  'NEON_STORAGE_ACCESS_KEY_ID',
  'NEON_STORAGE_SECRET_ACCESS_KEY',
  'NEON_STORAGE_BUCKET',
];
const configured = required.every((name) => Boolean(process.env[name]));
const key = `migration-test/${randomUUID()}.bin`;

function encodedKey(value: string): string {
  return value.split('/').map(encodeURIComponent).join('/');
}

describe.skipIf(!configured)('neon storage adapter against a disposable Neon bucket', () => {
  afterAll(async () => {
    if (configured) await storage.delete(key).catch(() => undefined);
  });

  it('uploads, reads metadata/content/ranges, keeps objects private and deletes', async () => {
    await storage.save(key, Buffer.from('0123456789'), 'application/octet-stream');
    await expect(storage.stat(key)).resolves.toMatchObject({ sizeBytes: 10, contentType: 'application/octet-stream' });

    const whole = await storage.read(key);
    expect(whole).toMatchObject({ sizeBytes: 10, contentType: 'application/octet-stream' });
    expect(await text(whole!.stream)).toBe('0123456789');

    const slice = await storage.read(key, { start: 2, end: 4 });
    expect(slice).toMatchObject({ sizeBytes: 10 });
    expect(await text(slice!.stream)).toBe('234');

    const objectUrl = `${process.env.NEON_STORAGE_ENDPOINT!.replace(/\/+$/, '')}/${encodeURIComponent(process.env.NEON_STORAGE_BUCKET!)}/${encodedKey(key)}`;
    const anonymous = await fetch(objectUrl);
    await anonymous.arrayBuffer().catch(() => undefined);
    expect(anonymous.ok).toBe(false);

    await storage.delete(key);
    await expect(storage.stat(key)).resolves.toBeNull();
    await expect(storage.read(key)).resolves.toBeNull();
    await expect(storage.delete(key)).resolves.toBeUndefined();
  }, 30_000);
});
