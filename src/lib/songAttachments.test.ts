import { describe, expect, it, vi } from 'vitest';
import { attachmentHasFileContents, sameArrayBufferBytes, type SongAttachment } from './songAttachments';

describe('attachment content comparison', () => {
  it('compares bytes rather than relying on size alone', () => {
    expect(sameArrayBufferBytes(new Uint8Array([1, 2]).buffer, new Uint8Array([1, 2]).buffer)).toBe(true);
    expect(sameArrayBufferBytes(new Uint8Array([1, 2]).buffer, new Uint8Array([1, 3]).buffer)).toBe(false);
  });

  it('detects a revised same-size attachment as different', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2]))));
    const attachment = { sizeBytes: 2, downloadUrl: '/attachment.pdf' } as SongAttachment;
    await expect(attachmentHasFileContents(attachment, new File([new Uint8Array([1, 3])], 'attachment.pdf'))).resolves.toBe(false);
    vi.unstubAllGlobals();
  });
});
