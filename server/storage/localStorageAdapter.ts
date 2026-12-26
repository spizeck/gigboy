import fsp from 'node:fs/promises';
import path from 'node:path';
import type { StorageAdapter } from './StorageAdapter.js';

function attachmentsRoot(): { root: string; rootWithSep: string } {
  const attachmentsDir = process.env.ATTACHMENTS_DIR;
  if (!attachmentsDir) {
    throw new Error('ATTACHMENTS_DIR environment variable is required when STORAGE_PROVIDER=local.');
  }
  const root = path.resolve(attachmentsDir);
  return { root, rootWithSep: root.endsWith(path.sep) ? root : root + path.sep };
}

/** Resolves a storage key to an absolute path, rejecting any attempt to escape ROOT. */
function resolveKeyPath(key: string): string {
  const { root, rootWithSep } = attachmentsRoot();
  const resolved = path.resolve(root, key);
  // A key always names a file below ROOT, never ROOT itself. The key is left out of the error so
  // a crafted one can't write lines into the server log.
  if (!resolved.startsWith(rootWithSep)) {
    throw new Error('Invalid storage key');
  }
  return resolved;
}

/** Guesses a Content-Type from the key's extension (attachments are .pdf, press-kit images vary). */
function guessContentType(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'application/octet-stream';
}

/** Filesystem-backed StorageAdapter, rooted at ATTACHMENTS_DIR (a Docker named volume in prod). */
export const localStorageAdapter: StorageAdapter = {
  async save(key, data) {
    const filePath = resolveKeyPath(key);
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    await fsp.writeFile(filePath, data);
  },

  async stat(key) {
    const filePath = resolveKeyPath(key);
    try {
      const stats = await fsp.stat(filePath);
      if (!stats.isFile()) return null;
      return { contentType: guessContentType(key), sizeBytes: stats.size };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  },

  async read(key, range) {
    const filePath = resolveKeyPath(key);
    // Opened before anything is promised: a file deleted from here on can still be read to the end.
    let file: fsp.FileHandle;
    try {
      file = await fsp.open(filePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
    const { size } = await file.stat();
    return {
      stream: file.createReadStream(range ? { start: range.start, end: range.end } : {}),
      contentType: guessContentType(key),
      sizeBytes: size,
    };
  },

  async delete(key) {
    const filePath = resolveKeyPath(key);
    try {
      await fsp.unlink(filePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
  },
};
