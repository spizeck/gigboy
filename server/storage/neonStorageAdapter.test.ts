// @vitest-environment node
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendMock = vi.hoisted(() => vi.fn());
const constructorMock = vi.hoisted(() => vi.fn(function (this: { send: typeof sendMock }) {
  this.send = sendMock;
}));

vi.mock('@aws-sdk/client-s3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@aws-sdk/client-s3')>();
  return {
    ...actual,
    S3Client: constructorMock,
  };
});

const { neonStorageAdapter: storage } = await import('./neonStorageAdapter.js');

function commandOf(call: number): unknown {
  return sendMock.mock.calls[call][0];
}

function inputOf(call: number): Record<string, unknown> {
  return (commandOf(call) as { input: Record<string, unknown> }).input;
}

describe('neon storage adapter', () => {
  beforeEach(() => {
    process.env.NEON_STORAGE_ENDPOINT = 'https://branch.storage.example/';
    process.env.NEON_STORAGE_REGION = 'us-east-1';
    process.env.NEON_STORAGE_ACCESS_KEY_ID = 'access-key';
    process.env.NEON_STORAGE_SECRET_ACCESS_KEY = 'secret-key';
    process.env.NEON_STORAGE_BUCKET = 'gigboy-attachments';
    sendMock.mockReset();
    constructorMock.mockClear();
  });

  afterEach(() => {
    delete process.env.NEON_STORAGE_ENDPOINT;
    delete process.env.NEON_STORAGE_REGION;
    delete process.env.NEON_STORAGE_ACCESS_KEY_ID;
    delete process.env.NEON_STORAGE_SECRET_ACCESS_KEY;
    delete process.env.NEON_STORAGE_BUCKET;
  });

  it('configures a path-style S3 client for the branch endpoint', async () => {
    sendMock.mockResolvedValue({});
    await storage.save('song/one.pdf', Buffer.from('pdf'), 'application/pdf');

    expect(constructorMock).toHaveBeenCalledWith(expect.objectContaining({
      endpoint: 'https://branch.storage.example',
      region: 'us-east-1',
      forcePathStyle: true,
      credentials: { accessKeyId: 'access-key', secretAccessKey: 'secret-key' },
    }));
    expect(commandOf(0)).toBeInstanceOf(PutObjectCommand);
    expect(inputOf(0)).toMatchObject({
      Bucket: 'gigboy-attachments',
      Key: 'song/one.pdf',
      ContentType: 'application/pdf',
    });
    expect((inputOf(0).Body as Buffer).toString()).toBe('pdf');
  });

  it('reads metadata without downloading content', async () => {
    sendMock.mockResolvedValue({ ContentType: 'audio/wav', ContentLength: 10 });
    await expect(storage.stat('song/take.wav')).resolves.toEqual({ contentType: 'audio/wav', sizeBytes: 10 });
    expect(commandOf(0)).toBeInstanceOf(HeadObjectCommand);
    expect(inputOf(0)).toMatchObject({ Bucket: 'gigboy-attachments', Key: 'song/take.wav' });
  });

  it('reads whole files as streams', async () => {
    sendMock.mockResolvedValue({ Body: Readable.from(['0123456789']), ContentType: 'audio/wav', ContentLength: 10 });
    const file = await storage.read('song/take.wav');

    expect(commandOf(0)).toBeInstanceOf(GetObjectCommand);
    expect(inputOf(0)).not.toHaveProperty('Range');
    expect(file).toMatchObject({ contentType: 'audio/wav', sizeBytes: 10 });
    expect(await text(file!.stream)).toBe('0123456789');
  });

  it('passes byte ranges through and preserves the total object size', async () => {
    sendMock.mockResolvedValue({
      Body: Readable.from(['234']),
      ContentType: 'audio/wav',
      ContentLength: 3,
      ContentRange: 'bytes 2-4/10',
    });
    const file = await storage.read('song/take.wav', { start: 2, end: 4 });

    expect(commandOf(0)).toBeInstanceOf(GetObjectCommand);
    expect(inputOf(0)).toMatchObject({ Range: 'bytes=2-4' });
    expect(file).toMatchObject({ sizeBytes: 10 });
    expect(await text(file!.stream)).toBe('234');
  });

  it('returns null for missing files and treats missing deletes as idempotent', async () => {
    const missing = Object.assign(new Error('missing'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
    sendMock.mockRejectedValue(missing);
    expect(await storage.read('missing.pdf')).toBeNull();
    await expect(storage.delete('missing.pdf')).resolves.toBeUndefined();
    expect(commandOf(0)).toBeInstanceOf(GetObjectCommand);
    expect(commandOf(1)).toBeInstanceOf(DeleteObjectCommand);
  });

  it('rejects keys that could reshape the object path', async () => {
    await expect(storage.save('../outside', Buffer.from(''), '')).rejects.toThrow('Invalid storage key');
    await expect(storage.read('song//take.wav')).rejects.toThrow('Invalid storage key');
    await expect(storage.delete('song/../take.wav')).rejects.toThrow('Invalid storage key');
    expect(sendMock).not.toHaveBeenCalled();
  });
});
