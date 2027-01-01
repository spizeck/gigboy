// Self-host attachment storage/metadata live entirely server-side (server/routes/attachments.ts,
// server/routes/bandAttachments.ts), fronted by src/lib/dataClient — see useSongAttachments.ts.
// This file now only holds the shared type/constant surface those call sites import.

export const ATTACHMENT_MAX_SIZE_BYTES = 20 * 1024 * 1024;
export const ATTACHMENT_ACCEPTED_MIME_TYPE = 'application/pdf';

export interface UploaderIdentity {
  userId: string;
  displayName: string;
  avatar: string | null;
}

export interface SongAttachment {
  id: string;
  name: string;
  storagePath: string;
  downloadUrl: string;
  sizeBytes: number;
  mimeType: string;
  createdAt: string;
  uploader?: UploaderIdentity;
}

export function sameArrayBufferBytes(left: ArrayBuffer, right: ArrayBuffer): boolean {
  if (left.byteLength !== right.byteLength) return false;
  const leftBytes = new Uint8Array(left);
  const rightBytes = new Uint8Array(right);
  for (let index = 0; index < leftBytes.length; index += 1) {
    if (leftBytes[index] !== rightBytes[index]) return false;
  }
  return true;
}

/** Best-effort content comparison used to avoid duplicate reimport uploads without deleting user files. */
export async function attachmentHasFileContents(attachment: SongAttachment, file: File): Promise<boolean> {
  if (attachment.sizeBytes !== file.size) return false;
  try {
    const response = await fetch(attachment.downloadUrl);
    if (!response.ok) return false;
    return sameArrayBufferBytes(await response.arrayBuffer(), await file.arrayBuffer());
  } catch {
    return false;
  }
}
