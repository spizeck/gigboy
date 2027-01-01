import i18n from '../i18n';
import JSZip from 'jszip';
import { BlobReader, Writer, ZipReader } from '@zip.js/zip.js';
import type { Entry, FileEntry } from '@zip.js/zip.js';
import type { Song } from '../types';
import { parsePastedSong } from './chordFormatParser';
import { parseSongFile } from './parseSongFile';
import { readSongbookProBackup, SONGBOOK_PRO_DATA_FILE } from './songbookProImport';

const SONG_TEXT_EXTENSIONS = ['.txt', '.md', '.chordpro', '.chopro', '.pro', '.cho', '.crd', '.lyrics', '.onsong'] as const;

/** Text charts are small; these limits keep a mistaken or hostile archive from exhausting the browser. */
export const MAX_SONG_IMPORT_FILE_BYTES = 1024 * 1024;
export const MAX_SONG_IMPORT_ARCHIVE_BYTES = 25 * 1024 * 1024;
export const MAX_SONG_IMPORT_ARCHIVE_ENTRIES = 5000;
export const MAX_SONG_IMPORT_ARCHIVE_TOTAL_ENTRIES = 10_000;
export const MAX_SONG_IMPORT_ARCHIVE_TEXT_BYTES = 32 * 1024 * 1024;

const MEBIBYTE = 1024 * 1024;

function formatMebibytes(bytes: number): string {
  return `${Math.round(bytes / MEBIBYTE)} MB`;
}

export interface SongImportProgress {
  stage: 'reading' | 'importing';
  done: number;
  total: number;
}

export type SongImportProgressCallback = (progress: SongImportProgress) => void;

export type ImportedSongDraft = {
  title: string;
  artist?: string;
  composer?: string;
  lyricist?: string;
  language?: Song['language'];
  secondaryLanguages?: Song['secondaryLanguages'];
  tags?: Song['tags'];
  key?: string;
  capo?: number;
  tempo?: number;
  timeSignature?: string;
  durationSeconds?: number;
  preferredTranspose?: number;
  playbackUrl?: string;
  chordpro: string;
  warnings: string[];
  detectedSource?: string;
};

function getFileExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.');
  if (dotIndex < 0) return '';
  return fileName.slice(dotIndex).toLowerCase();
}

function fileNameToTitle(fileName: string): string {
  // Drop any directory prefix a zip entry carries, then the extension.
  const base = fileName.split('/').pop() ?? fileName;
  const nameWithoutExtension = base.replace(/\.[^/.]+$/, '');
  const normalized = nameWithoutExtension
    .replace(/[\s_-]+/g, ' ')
    .trim();
  return normalized || 'Imported song';
}

function hasTextSongExtension(fileName: string): boolean {
  return SONG_TEXT_EXTENSIONS.includes(getFileExtension(fileName) as typeof SONG_TEXT_EXTENSIONS[number]);
}

function supportsTextImport(file: File): boolean {
  if (file.type.startsWith('text/')) return true;
  return hasTextSongExtension(file.name);
}

function isZipFile(file: File): boolean {
  const extension = getFileExtension(file.name);
  return extension === '.zip'
    || extension === '.sbpbackup'
    || file.type === 'application/zip'
    || file.type === 'application/x-zip-compressed';
}

export const SONG_TEXT_IMPORT_ACCEPT = [
  'text/plain',
  '.txt',
  '.md',
  '.chordpro',
  '.chopro',
  '.pro',
  '.cho',
  '.crd',
  '.lyrics',
  '.onsong',
].join(',');

/** Like `SONG_TEXT_IMPORT_ACCEPT`, plus `.zip` archives and Songbook Pro `.sbpbackup` backups. */
export const SONG_IMPORT_ACCEPT = `${SONG_TEXT_IMPORT_ACCEPT},.zip,application/zip,.sbpbackup`;

/** Parse a single song's raw text (already read from a file or zip entry) into a draft. */
export function parseImportedSongText(fileName: string, raw: string): ImportedSongDraft {
  if (!raw.trim()) {
    throw new Error(i18n.t('importErrors.emptyFile'));
  }

  const fallbackTitle = fileNameToTitle(fileName);
  const hasFrontmatter = raw.trimStart().startsWith('---');

  if (hasFrontmatter) {
    const parsed = parseSongFile(raw, fallbackTitle);
    // parseSongFile supplies 'en' for a complete Song object. An omitted frontmatter field is
    // not the same fact, so keep it absent here and let replacement imports preserve the old language.
    const frontmatter = raw.trimStart().split(/^---\s*$/m)[1] ?? '';
    const hasLanguageDirective = /^\s*language\s*:/im.test(frontmatter);
    return {
      title: parsed.title || fallbackTitle,
      artist: parsed.artist,
      language: hasLanguageDirective ? parsed.language : undefined,
      secondaryLanguages: parsed.secondaryLanguages,
      tags: parsed.tags,
      key: parsed.key,
      capo: parsed.capo,
      tempo: parsed.tempo,
      timeSignature: parsed.timeSignature,
      chordpro: parsed.chordpro,
      warnings: [],
      detectedSource: 'Frontmatter',
    };
  }

  const parsed = parsePastedSong(raw);
  return {
    title: parsed.title || fallbackTitle,
    artist: parsed.artist,
    composer: parsed.composer,
    lyricist: parsed.lyricist,
    key: parsed.key,
    capo: parsed.capo,
    tempo: parsed.tempo,
    chordpro: parsed.chordpro,
    warnings: parsed.warnings,
    detectedSource: parsed.detectedSource,
  };
}

export async function parseImportedSongFile(file: File): Promise<ImportedSongDraft> {
  if (!supportsTextImport(file)) {
    throw new Error(i18n.t('importErrors.onlyTextSongFilesAreSupported'));
  }
  if (typeof file.size === 'number' && file.size > MAX_SONG_IMPORT_FILE_BYTES) {
    throw new Error(i18n.t('importErrors.fileTooLarge', { limit: '1 MB' }));
  }
  const raw = await file.text();
  if (raw.length > MAX_SONG_IMPORT_FILE_BYTES) {
    throw new Error(i18n.t('importErrors.fileTooLarge', { limit: '1 MB' }));
  }
  return parseImportedSongText(file.name, raw);
}

export interface ExpandedSongImport {
  /** Display name for this entry (file name, or `archive.zip › entry.cho`). */
  name: string;
  draft: ImportedSongDraft;
  /** Files (PDFs) to attach to the song once it's created. */
  attachments?: File[];
  /** Key that `setlists` entries use to refer to this item. */
  ref?: string;
}

/** A setlist carried by a backup, referring to songs in the same result by `ExpandedSongImport.ref`. */
export interface ExpandedSetlistImport {
  name: string;
  songs: Array<{ ref: string; note?: string }>;
}

export interface ExpandSongImportResult {
  items: ExpandedSongImport[];
  setlists: ExpandedSetlistImport[];
  errors: Array<{ name: string; message: string }>;
}

class ArchiveRejectionError extends Error {}

type ExtractionBudget = {
  remaining: number;
  exceeded: boolean;
};

/**
 * Incremental text writer used instead of materialising an archive, or even a whole
 * entry batch, before validation. The byte cap is enforced while decompressing so a
 * forged central-directory size cannot turn a small archive into an unbounded string.
 */
class LimitedTextWriter extends Writer<string> {
  private readonly decoder = new TextDecoder();
  private text = '';
  private fileBytes = 0;

  constructor(
    private readonly budget: ExtractionBudget,
    private readonly fileTooLargeMessage: string,
    private readonly archiveTooLargeMessage: string,
  ) {
    super();
  }

  override writeUint8Array(array: Uint8Array): Promise<void> {
    if (array.byteLength > this.budget.remaining) {
      this.budget.exceeded = true;
      this.budget.remaining = 0;
      throw new Error(this.archiveTooLargeMessage);
    }
    // Count decompression work even when the entry then fails its own size check;
    // otherwise thousands of oversized entries could still force excessive decompression.
    this.budget.remaining -= array.byteLength;
    this.fileBytes += array.byteLength;
    if (this.fileBytes > MAX_SONG_IMPORT_FILE_BYTES) {
      throw new Error(this.fileTooLargeMessage);
    }
    this.text += this.decoder.decode(array, { stream: true });
    return Promise.resolve();
  }

  override getData(): Promise<string> {
    this.text += this.decoder.decode();
    return Promise.resolve(this.text);
  }
}

function zipEntryPathIsSafe(fileName: string): boolean {
  if (!fileName || fileName.includes('\0') || fileName.includes('\\') || fileName.startsWith('/')) return false;
  if (/^[a-zA-Z]:/.test(fileName)) return false;
  return !fileName.split('/').some((segment) => segment === '..');
}

function isSkippedZipMetadata(fileName: string): boolean {
  return fileName.startsWith('__MACOSX/') || (fileName.split('/').pop() ?? '').startsWith('.');
}

function isSongZipEntry(entry: Entry): entry is FileEntry {
  return !entry.directory
    && hasTextSongExtension(entry.filename)
    && !isSkippedZipMetadata(entry.filename);
}

interface ZipScanResult {
  hasSongbookProData: boolean;
  songEntryCount: number;
  unsafePaths: string[];
}

async function scanZipEntries(reader: ZipReader<Blob>): Promise<ZipScanResult> {
  let totalEntries = 0;
  let songEntryCount = 0;
  let declaredSize = 0;
  let hasSongbookProData = false;
  const unsafePaths: string[] = [];

  for await (const entry of reader.getEntriesGenerator()) {
    totalEntries += 1;
    if (totalEntries > MAX_SONG_IMPORT_ARCHIVE_TOTAL_ENTRIES) {
      throw new ArchiveRejectionError(i18n.t('importErrors.archiveHasTooManyEntries', { count: MAX_SONG_IMPORT_ARCHIVE_TOTAL_ENTRIES }));
    }
    if (!entry.directory && entry.filename === SONGBOOK_PRO_DATA_FILE) hasSongbookProData = true;
    if (!isSongZipEntry(entry)) continue;
    if (!zipEntryPathIsSafe(entry.filename)) {
      unsafePaths.push(entry.filename);
      continue;
    }
    songEntryCount += 1;
    if (songEntryCount > MAX_SONG_IMPORT_ARCHIVE_ENTRIES) {
      throw new ArchiveRejectionError(i18n.t('importErrors.archiveHasTooManyFiles', { count: MAX_SONG_IMPORT_ARCHIVE_ENTRIES }));
    }
    // Entries over the per-file cap are reported and skipped without decompression, so
    // their declared bytes must not consume the budget for songs that will actually extract.
    if (entry.uncompressedSize <= MAX_SONG_IMPORT_FILE_BYTES) declaredSize += entry.uncompressedSize;
    if (declaredSize > MAX_SONG_IMPORT_ARCHIVE_TEXT_BYTES) {
      throw new ArchiveRejectionError(i18n.t('importErrors.archiveContentsTooLarge', { limit: formatMebibytes(MAX_SONG_IMPORT_ARCHIVE_TEXT_BYTES) }));
    }
  }

  return { hasSongbookProData, songEntryCount, unsafePaths };
}

async function expandZipArchive(
  file: File,
  result: ExpandSongImportResult,
  onProgress?: SongImportProgressCallback,
): Promise<void> {
  if (typeof file.size === 'number' && file.size > MAX_SONG_IMPORT_ARCHIVE_BYTES) {
    result.errors.push({ name: file.name, message: i18n.t('importErrors.archiveTooLarge', { limit: formatMebibytes(MAX_SONG_IMPORT_ARCHIVE_BYTES) }) });
    return;
  }

  const reader = new ZipReader(new BlobReader(file));
  let scan: ZipScanResult;
  try {
    scan = await scanZipEntries(reader);
  } catch (err) {
    result.errors.push({
      name: file.name,
      message: err instanceof ArchiveRejectionError ? err.message : i18n.t('importErrors.couldNotReadThisZipArchive'),
    });
    await reader.close().catch(() => {});
    return;
  }

  if (scan.hasSongbookProData) {
    await reader.close().catch(() => {});
    // SongbookPro backups carry PDFs and setlists in a separate format. Keep that parser
    // on the existing JSZip path; its own stricter backup/data/extraction caps still apply.
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(await file.arrayBuffer());
    } catch {
      result.errors.push({ name: file.name, message: i18n.t('importErrors.couldNotReadThisZipArchive') });
      return;
    }
    await expandSongbookProBackup(zip, file.name, result);
    return;
  }

  if (scan.songEntryCount === 0) {
    result.errors.push({ name: file.name, message: i18n.t('importErrors.noSongFilesFoundInsideThis') });
    await reader.close().catch(() => {});
    return;
  }

  for (const unsafePath of scan.unsafePaths) {
    result.errors.push({ name: `${file.name} › ${unsafePath}`, message: i18n.t('importErrors.unsafeArchivePath') });
  }

  const archiveItems: ExpandedSongImport[] = [];
  const archiveErrors: Array<{ name: string; message: string }> = [];
  const budget: ExtractionBudget = { remaining: MAX_SONG_IMPORT_ARCHIVE_TEXT_BYTES, exceeded: false };
  let processed = 0;

  try {
    for await (const entry of reader.getEntriesGenerator()) {
      if (!isSongZipEntry(entry) || !zipEntryPathIsSafe(entry.filename)) continue;
      processed += 1;
      const label = `${file.name} › ${entry.filename}`;
      if (entry.uncompressedSize > MAX_SONG_IMPORT_FILE_BYTES) {
        archiveErrors.push({ name: label, message: i18n.t('importErrors.fileTooLarge', { limit: formatMebibytes(MAX_SONG_IMPORT_FILE_BYTES) }) });
      } else {
        try {
          // Entries are already extracted one at a time; a worker pool would only add memory.
          const raw = await entry.getData(new LimitedTextWriter(
            budget,
            i18n.t('importErrors.fileTooLarge', { limit: formatMebibytes(MAX_SONG_IMPORT_FILE_BYTES) }),
            i18n.t('importErrors.archiveContentsTooLarge', { limit: formatMebibytes(MAX_SONG_IMPORT_ARCHIVE_TEXT_BYTES) }),
          ), { useWebWorkers: false });
          archiveItems.push({ name: label, draft: parseImportedSongText(entry.filename, raw) });
        } catch (err) {
          archiveErrors.push({ name: label, message: err instanceof Error ? err.message : i18n.t('importErrors.failedToParse') });
          if (budget.exceeded) {
            throw new ArchiveRejectionError(i18n.t('importErrors.archiveContentsTooLarge', { limit: formatMebibytes(MAX_SONG_IMPORT_ARCHIVE_TEXT_BYTES) }));
          }
        }
      }
      onProgress?.({ stage: 'reading', done: processed, total: scan.songEntryCount });
    }
  } catch (err) {
    if (!(err instanceof ArchiveRejectionError)) {
      archiveErrors.push({ name: file.name, message: i18n.t('importErrors.couldNotReadThisZipArchive') });
    } else {
      archiveErrors.push({ name: file.name, message: err.message });
    }
    // Extraction-limit failures are archive-wide safety rejections. Do not offer a partial
    // import crafted before the bomb/oversized content was discovered.
    result.errors.push(...archiveErrors);
    return;
  } finally {
    await reader.close().catch(() => {});
  }

  result.items.push(...archiveItems);
  result.errors.push(...archiveErrors);
}

async function expandSongbookProBackup(zip: JSZip, archiveName: string, result: ExpandSongImportResult): Promise<void> {
  let backup;
  try {
    backup = await readSongbookProBackup(zip, archiveName);
  } catch (err) {
    result.errors.push({ name: archiveName, message: err instanceof Error ? err.message : i18n.t('importErrors.failedToParse') });
    return;
  }

  // Refs are scoped by archive so two backups in one selection can't collide.
  const ref = (sourceId: number) => `${archiveName}#${sourceId}`;
  for (const song of backup.songs) {
    result.items.push({
      name: `${archiveName} › ${song.draft.title}`,
      draft: song.draft,
      attachments: song.attachments,
      ref: ref(song.sourceId),
    });
  }
  for (const setlist of backup.setlists) {
    result.setlists.push({
      name: setlist.name,
      songs: setlist.songs.map((song) => ({ ref: ref(song.sourceId), note: song.note })),
    });
  }
  result.errors.push(...backup.errors);
}

/**
 * Turn a user's file selection (loose song files and/or `.zip` archives) into a flat list
 * of parsed song drafts, collecting per-entry errors instead of failing the whole batch.
 */
export async function expandSongImportSelection(
  files: File[] | FileList,
  onProgress?: SongImportProgressCallback,
): Promise<ExpandSongImportResult> {
  const result: ExpandSongImportResult = { items: [], setlists: [], errors: [] };
  const selection = Array.from(files);

  for (const file of selection) {
    if (isZipFile(file)) {
      await expandZipArchive(file, result, onProgress);
    } else {
      try {
        result.items.push({ name: file.name, draft: await parseImportedSongFile(file) });
      } catch (err) {
        result.errors.push({ name: file.name, message: err instanceof Error ? err.message : i18n.t('importErrors.failedToParse') });
      }
    }
  }

  return result;
}
