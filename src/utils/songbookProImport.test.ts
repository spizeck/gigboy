import { describe, expect, it } from 'vitest';
import type JSZip from 'jszip';
import { readSongbookProBackup } from './songbookProImport';

function zipObject(entries: Record<string, { uncompressedSize?: number; text?: string; blobSize?: number }>): JSZip {
  const files = Object.fromEntries(Object.entries(entries).map(([name, entry]) => [name, {
    dir: false,
    _data: { uncompressedSize: entry.uncompressedSize },
    async: (type: string) => Promise.resolve(type === 'blob' ? { size: entry.blobSize ?? 0 } : entry.text ?? ''),
  }]));
  return {
    files,
    file: (name: string) => files[name] ?? null,
  } as unknown as JSZip;
}

const backupData = (songCount: number) => `1.0\n${JSON.stringify({
  songs: Array.from({ length: songCount }, (_, index) => ({ Id: index + 1, name: `Song ${index + 1}`, type: 1, content: '[C]x' })),
  sets: [],
})}`;

describe('readSongbookProBackup extraction safeguards', () => {
  it('rejects an oversized data file before parsing it', async () => {
    const zip = zipObject({ 'dataFile.txt': { uncompressedSize: 10 * 1024 * 1024 + 1, text: '1.0\n{}' } });
    await expect(readSongbookProBackup(zip, 'huge.sbpbackup')).rejects.toThrow(/larger than 10 MB/i);
  });

  it('rejects backups with an unreasonable number of songs', async () => {
    const zip = zipObject({ 'dataFile.txt': { text: backupData(501) } });
    await expect(readSongbookProBackup(zip, 'many.sbpbackup')).rejects.toThrow(/more than 500/i);
  });

  it('stops when extracted PDF output exceeds the backup cap', async () => {
    const data = `1.0\n${JSON.stringify({
      songs: [{ Id: 1, name: 'PDF song', type: 2, content: 'huge.pdf' }],
      sets: [],
    })}`;
    const zip = zipObject({
      'dataFile.txt': { text: data },
      'pdf/huge.pdf': { blobSize: 50 * 1024 * 1024 + 1 },
    });
    await expect(readSongbookProBackup(zip, 'pdf.sbpbackup')).rejects.toThrow(/larger than 50 MB/i);
  });
});
