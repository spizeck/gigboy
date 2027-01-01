import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  expandSongImportSelection,
  MAX_SONG_IMPORT_ARCHIVE_BYTES,
  MAX_SONG_IMPORT_ARCHIVE_ENTRIES,
  MAX_SONG_IMPORT_FILE_BYTES,
  parseImportedSongText,
} from './songImport';

// jsdom's File doesn't implement text()/arrayBuffer(), so build minimal stand-ins that
// satisfy the parts of the File interface songImport actually touches.
function textFile(name: string, content: string, type = 'text/plain', size = content.length): File {
  return {
    name,
    type,
    size,
    text: () => Promise.resolve(content),
  } as unknown as File;
}

function zipFile(name: string, buffer: ArrayBuffer): File {
  const bytes = new Uint8Array(buffer);
  const slice = (start = 0, end = bytes.byteLength) => {
    const part = bytes.slice(start, end);
    return {
      size: part.byteLength,
      arrayBuffer: () => Promise.resolve(part.buffer),
    };
  };
  return {
    name,
    type: 'application/zip',
    size: bytes.byteLength,
    arrayBuffer: () => Promise.resolve(buffer),
    slice,
  } as unknown as File;
}

describe('parseImportedSongText', () => {
  it('derives a title from the file name when the content has none', () => {
    const draft = parseImportedSongText('songs/Wagon Wheel.cho', '[G]Rock me [D]mama');
    expect(draft.title).toBe('Wagon Wheel');
    expect(draft.chordpro).toContain('[G]Rock me [D]mama');
  });

  it('reads YAML frontmatter', () => {
    const draft = parseImportedSongText('x.chordpro', '---\ntitle: Test Song\nartist: Someone\n---\n[C]hi');
    expect(draft.title).toBe('Test Song');
    expect(draft.artist).toBe('Someone');
    expect(draft.detectedSource).toBe('Frontmatter');
    expect(draft.language).toBeUndefined();
    expect(parseImportedSongText('x.chordpro', '---\ntitle: Test\nlanguage: nb\n---\n[C]hi').language).toBe('nb');
  });

  it('extracts ChordPro metadata while preserving lyrics, chords, sections and directives', () => {
    const source = '{title: Metadata Song}\n{artist: Example Artist}\n{key: G}\n{start_of_chorus}\n[G]Sing [D]out\n{end_of_chorus}\n{comment: Keep this note}';
    const draft = parseImportedSongText('metadata.chopro', source);

    expect(draft.title).toBe('Metadata Song');
    expect(draft.artist).toBe('Example Artist');
    expect(draft.key).toBe('G');
    expect(draft.chordpro).toContain('{start_of_chorus}');
    expect(draft.chordpro).toContain('[G]Sing [D]out');
    expect(draft.chordpro).toContain('{comment: Keep this note}');
  });
});

describe('expandSongImportSelection', () => {
  it('parses loose song files and collects per-file errors', async () => {
    const result = await expandSongImportSelection([
      textFile('One.cho', '[G]one'),
      textFile('Two.txt', '[C]two'),
      textFile('empty.cho', '   '),
    ]);

    expect(result.items.map((i) => i.draft.title).sort()).toEqual(['One', 'Two']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].name).toBe('empty.cho');
  });

  it('flattens a .zip archive of song files', async () => {
    const zip = new JSZip();
    zip.file('backup/Song A.cho', '[G]a');
    zip.file('backup/Song B.onsong', 'Song B\nArtist Name\n[C]b');
    zip.file('backup/notes.pdf', 'not a song');
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });

    const result = await expandSongImportSelection([zipFile('my-backup.zip', buffer)]);

    expect(result.errors).toHaveLength(0);
    expect(result.items).toHaveLength(2);
    expect(result.items.map((i) => i.draft.title).sort()).toEqual(['Song A', 'Song B']);
    expect(result.items.every((i) => i.name.startsWith('my-backup.zip › '))).toBe(true);
  });

  it('accepts the less common .chopro extension and rejects oversized text files', async () => {
    const result = await expandSongImportSelection([
      textFile('song.chopro', '[G]ok'),
      textFile('too-large.cho', '[C]x', 'text/plain', MAX_SONG_IMPORT_FILE_BYTES + 1),
    ]);

    expect(result.items.map((item) => item.name)).toEqual(['song.chopro']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toMatch(/larger than 1 MB/i);
  });

  it('reports malformed archives without failing the whole import', async () => {
    const badZip = {
      name: 'broken.zip',
      type: 'application/zip',
      arrayBuffer: () => Promise.resolve(new TextEncoder().encode('not a zip').buffer),
    } as unknown as File;
    const result = await expandSongImportSelection([badZip, textFile('good.cho', '[G]good')]);

    expect(result.items.map((item) => item.name)).toEqual(['good.cho']);
    expect(result.errors[0].name).toBe('broken.zip');
    expect(result.errors[0].message).toMatch(/could not read/i);
  });

  it('rejects oversized archives before extraction', async () => {
    const oversized = {
      name: 'huge.zip',
      type: 'application/zip',
      size: MAX_SONG_IMPORT_ARCHIVE_BYTES + 1,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    } as unknown as File;

    const result = await expandSongImportSelection([oversized]);
    expect(result.items).toHaveLength(0);
    expect(result.errors[0].message).toMatch(/larger than 25 MB/i);
  });

  it('rejects archives with an unreasonable number of song entries', async () => {
    const zip = new JSZip();
    for (let index = 0; index <= MAX_SONG_IMPORT_ARCHIVE_ENTRIES; index += 1) {
      zip.file(`song-${index}.cho`, '[C]x');
    }
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });

    const result = await expandSongImportSelection([zipFile('too-many.zip', buffer)]);
    expect(result.items).toHaveLength(0);
    expect(result.errors[0].message).toMatch(/more than 5000/i);
  });

  it('reports a zip with no recognisable song files', async () => {
    const zip = new JSZip();
    zip.file('readme.pdf', 'x');
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });

    const result = await expandSongImportSelection([zipFile('empty.zip', buffer)]);
    expect(result.items).toHaveLength(0);
    expect(result.errors[0].message).toMatch(/no song files/i);
  });

  it('accepts an archive with several thousand small ChordPro files and reports progress', async () => {
    const zip = new JSZip();
    const count = 2500;
    for (let index = 0; index < count; index += 1) {
      const lyrics = Array.from({ length: 12 }, (_, line) => `[C]Line ${line} [G]of song ${index}`).join('\n');
      zip.file(`songs/Song ${index}.cho`, `{title: Song ${index}}\n{artist: Artist ${index % 25}}\n${lyrics}`);
    }
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });
    const progress: Array<{ done: number; total: number }> = [];

    const result = await expandSongImportSelection([zipFile('large.zip', buffer)], (update) => {
      if (update.stage === 'reading') progress.push({ done: update.done, total: update.total });
    });

    expect(result.errors).toHaveLength(0);
    expect(result.items).toHaveLength(count);
    expect(result.items[0].draft.title).toBe('Song 0');
    expect(result.items[count - 1].draft.artist).toBe(`Artist ${(count - 1) % 25}`);
    expect(progress[progress.length - 1]).toEqual({ done: count, total: count });
  }, 20_000);

  it('keeps malformed archive entries isolated from valid songs', async () => {
    const zip = new JSZip();
    zip.file('valid.cho', '{title: Valid}\n[C]good');
    zip.file('empty.cho', '   ');
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });

    const result = await expandSongImportSelection([zipFile('mixed.zip', buffer)]);

    expect(result.items.map((item) => item.draft.title)).toEqual(['Valid']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].name).toContain('empty.cho');
    expect(result.errors[0].message).toMatch(/empty/i);
  });

  it('skips malicious archive paths without discarding safe songs', async () => {
    const zip = new JSZip();
    zip.file('../evil.cho', '[C]evil');
    zip.file('safe/../evil.cho', '[C]evil');
    zip.file('C:/evil.cho', '[C]evil');
    zip.file('dir\\evil.cho', '[C]evil');
    zip.file('valid/safe.cho', '{title: Safe}\n[C]good');
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });

    const result = await expandSongImportSelection([zipFile('paths.zip', buffer)]);

    expect(result.items.map((item) => item.draft.title)).toEqual(['Safe']);
    expect(result.errors).toHaveLength(4);
    expect(result.errors.every((error) => error.message.match(/unsafe file path/i))).toBe(true);
  });

  it('rejects an oversized archive entry while importing other valid songs', async () => {
    const zip = new JSZip();
    zip.file('oversized.cho', 'x'.repeat(MAX_SONG_IMPORT_FILE_BYTES + 1));
    zip.file('valid.cho', '{title: Valid}\n[C]good');
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });

    const result = await expandSongImportSelection([zipFile('oversized.zip', buffer)]);

    expect(result.items.map((item) => item.draft.title)).toEqual(['Valid']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toMatch(/larger than 1 MB/i);
  }, 10_000);

  it('does not charge undecompressed oversized entries against the archive extraction cap', async () => {
    const zip = new JSZip();
    const oversizedText = 'x'.repeat(MAX_SONG_IMPORT_FILE_BYTES + 1);
    for (let index = 0; index < 33; index += 1) {
      zip.file(`oversized-${index}.cho`, oversizedText);
    }
    zip.file('valid.cho', '{title: Valid}\n[C]good');
    const buffer = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });

    const result = await expandSongImportSelection([zipFile('oversized-entries.zip', buffer)]);

    expect(result.items.map((item) => item.draft.title)).toEqual(['Valid']);
    expect(result.errors).toHaveLength(33);
    expect(result.errors.every((error) => error.message.match(/larger than 1 MB/i))).toBe(true);
  }, 20_000);

  it('rejects archives whose expanded song text exceeds the extraction cap', async () => {
    const zip = new JSZip();
    const compressedBombText = 'x'.repeat(MAX_SONG_IMPORT_FILE_BYTES);
    for (let index = 0; index < 33; index += 1) {
      zip.file(`bomb-${index}.cho`, compressedBombText);
    }
    const buffer = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });

    const result = await expandSongImportSelection([zipFile('zip-bomb.zip', buffer)]);

    expect(buffer.byteLength).toBeLessThan(1024 * 1024);
    expect(result.items).toHaveLength(0);
    expect(result.errors.some((error) => error.message.match(/larger than 32 MB/i))).toBe(true);
  }, 20_000);

  it('rejects entries whose central-directory sizes are forged without discarding valid songs', async () => {
    const zip = new JSZip();
    const compressedBombText = 'x'.repeat(128 * 1024);
    const forgedEntryCount = 3;
    for (let index = 0; index < forgedEntryCount; index += 1) {
      zip.file(`forged-${index}.cho`, compressedBombText);
    }
    zip.file('valid.cho', '{title: Valid}\n[C]good');
    const buffer = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    let centralEntries = 0;
    for (let index = 0; index < bytes.length - 4; index += 1) {
      if (view.getUint32(index, true) !== 0x02014b50) continue;
      centralEntries += 1;
      const fileNameLength = view.getUint16(index + 28, true);
      const fileName = new TextDecoder().decode(bytes.slice(index + 46, index + 46 + fileNameLength));
      if (fileName.startsWith('forged-')) view.setUint32(index + 24, 1, true);
    }

    const result = await expandSongImportSelection([zipFile('forged-sizes.zip', buffer)]);

    expect(centralEntries).toBe(forgedEntryCount + 1);
    expect(result.items.map((item) => item.draft.title)).toEqual(['Valid']);
    expect(result.errors).toHaveLength(forgedEntryCount);
    expect(result.errors.every((error) => error.message.match(/invalid uncompressed size/i))).toBe(true);
  }, 20_000);
});

describe('Songbook Pro backups', () => {
  async function sbpBackup(): Promise<File> {
    const data = {
      songs: [
        { Id: 1, name: 'Amazing Grace', author: 'John Newton', type: 1, key: 5, KeyShift: 10, Duration: 185, Capo: 0, TempoInt: 0, timeSig: '', Url: '', Deleted: false, content: '{c: Verse 1}\r\nAmazing[D] Grace, how s[G]weet the so[D]und' },
        { Id: 2, name: 'Sheet Music', author: '', type: 2, key: -1, KeyShift: 0, Deleted: false, content: 'abc.pdf' },
        { Id: 3, name: 'Gone', type: 1, Deleted: true, content: '[C]gone' },
        { Id: 4, name: 'Missing PDF', type: 2, Deleted: false, content: 'nope.pdf' },
      ],
      sets: [
        {
          details: { name: 'Friday', Deleted: 0 },
          contents: [
            { Order: 1, SongId: 2, ItemType: 1, keyOfset: 0, Deleted: 0 },
            { Order: 0, SongId: 1, ItemType: 1, keyOfset: 3, Deleted: 0 },
            { Order: 2, SongId: 3, ItemType: 1, keyOfset: 0, Deleted: 0 },
          ],
        },
      ],
      folders: [],
    };
    const zip = new JSZip();
    zip.file('dataFile.txt', `1.0\r\n${JSON.stringify(data)}`);
    zip.file('dataFile.hash', 'x');
    zip.file('pdf/abc.pdf', '%PDF-1.4');
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });
    return zipFile('SongbookPro Backup.sbpbackup', buffer);
  }

  it('imports songs with their metadata, skipping deleted ones', async () => {
    const result = await expandSongImportSelection([await sbpBackup()]);

    expect(result.items.map((i) => i.draft.title)).toEqual(['Amazing Grace', 'Sheet Music']);
    const grace = result.items[0].draft;
    expect(grace.artist).toBe('John Newton');
    expect(grace.key).toBe('D');
    expect(grace.preferredTranspose).toBe(-2);
    expect(grace.durationSeconds).toBe(185);
    expect(grace.capo).toBeUndefined();
    expect(grace.chordpro).toContain('Amazing[D] Grace');
    expect(grace.chordpro).not.toContain('\r');
  });

  it('attaches the PDF of PDF songs and reports missing ones', async () => {
    const result = await expandSongImportSelection([await sbpBackup()]);

    const sheet = result.items[1];
    expect(sheet.draft.chordpro).toBe('');
    expect(sheet.attachments).toHaveLength(1);
    expect(sheet.attachments![0].name).toBe('Sheet Music.pdf');
    expect(sheet.attachments![0].type).toBe('application/pdf');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].name).toMatch(/Missing PDF/);
  });

  it('turns sets into setlists in set order, with transpose notes', async () => {
    const result = await expandSongImportSelection([await sbpBackup()]);

    expect(result.setlists).toHaveLength(1);
    const [friday] = result.setlists;
    expect(friday.name).toBe('Friday');
    const refs = friday.songs.map((song) => result.items.find((item) => item.ref === song.ref)?.draft.title);
    expect(refs).toEqual(['Amazing Grace', 'Sheet Music']);
    expect(friday.songs[0].note).toBe('Transpose +3');
    expect(friday.songs[1].note).toBeUndefined();
  });
});
