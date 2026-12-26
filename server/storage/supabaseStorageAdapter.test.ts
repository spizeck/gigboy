// @vitest-environment node
import { ReadableStream } from 'node:stream/web';
import { text } from 'node:stream/consumers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.hoisted(() => vi.fn());
vi.stubGlobal('fetch', fetchMock);

const { supabaseStorageAdapter: storage } = await import('./supabaseStorageAdapter.js');

function response(body: string, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode(body));
    controller.close();
  } }), { status: init.status ?? 200, headers: init.headers });
}

describe('supabase storage adapter', () => {
  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://project.supabase.co/';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    process.env.SUPABASE_STORAGE_BUCKET = 'family-attachments';
    fetchMock.mockReset();
  });

  afterEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_STORAGE_BUCKET;
  });

  it('uploads through the private object API with server-only credentials', async () => {
    fetchMock.mockResolvedValue(response('{}'));
    await storage.save('song-1/recordings/take one.webm', Buffer.from('audio'), 'audio/webm');

    expect(fetchMock).toHaveBeenCalledWith(
      'https://project.supabase.co/storage/v1/object/family-attachments/song-1/recordings/take%20one.webm',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          apikey: 'service-key',
          Authorization: 'Bearer service-key',
          'Content-Type': 'audio/webm',
          'x-upsert': 'true',
        }),
      }),
    );
  });

  it('reads metadata through the object info endpoint without downloading content', async () => {
    fetchMock.mockResolvedValue(response(JSON.stringify({ size: 10, content_type: 'audio/wav' })));
    await expect(storage.stat('b1/take.wav')).resolves.toEqual({ contentType: 'audio/wav', sizeBytes: 10 });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://project.supabase.co/storage/v1/object/info/family-attachments/b1/take.wav',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer service-key' }) }),
    );
  });

  it('reads whole files through the authenticated object endpoint', async () => {
    fetchMock.mockResolvedValue(response('0123456789', { headers: { 'content-length': '10', 'content-type': 'audio/wav' } }));
    const file = await storage.read('b1/take.wav');

    expect(fetchMock).toHaveBeenCalledWith(
      'https://project.supabase.co/storage/v1/object/authenticated/family-attachments/b1/take.wav',
      expect.objectContaining({ headers: expect.not.objectContaining({ Range: expect.anything() }) }),
    );
    expect(file).toMatchObject({ contentType: 'audio/wav', sizeBytes: 10 });
    expect(await text(file!.stream)).toBe('0123456789');
  });

  it('passes byte ranges through and preserves the total object size', async () => {
    fetchMock.mockResolvedValue(response('234', {
      status: 206,
      headers: { 'content-length': '3', 'content-range': 'bytes 2-4/10', 'content-type': 'audio/wav' },
    }));
    const file = await storage.read('b1/take.wav', { start: 2, end: 4 });

    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ headers: expect.objectContaining({ Range: 'bytes=2-4' }) }),
    );
    expect(file).toMatchObject({ sizeBytes: 10 });
    expect(await text(file!.stream)).toBe('234');
  });

  it('returns null for missing files and treats missing deletes as idempotent', async () => {
    fetchMock.mockResolvedValue(response('not found', { status: 404 }));
    expect(await storage.read('missing.pdf')).toBeNull();
    await expect(storage.delete('missing.pdf')).resolves.toBeUndefined();
  });

  it('rejects keys that could escape or reshape the object path', async () => {
    await expect(storage.save('../outside', Buffer.from(''), '')).rejects.toThrow('Invalid storage key');
    await expect(storage.read('b1//take.wav')).rejects.toThrow('Invalid storage key');
    await expect(storage.delete('b1/../take.wav')).rejects.toThrow('Invalid storage key');
  });
});
