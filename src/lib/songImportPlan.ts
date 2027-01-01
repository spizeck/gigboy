import type { Song } from '../types';
import { isSameSong } from './sameSong';
import type { ExpandedSongImport } from '../utils/songImport';

export type SongImportAction = 'add' | 'replace' | 'skip';

export interface PlannedSongImport extends ExpandedSongImport {
  /** Stable position key for the review list and action map. */
  key: string;
  /** The band-library song this draft appears to duplicate. */
  existing?: Song;
  /** Name of an earlier item in the same import with the same title/artist. */
  duplicateOfImport?: string;
  /** Stable key of that earlier item, used to resolve backup setlist references. */
  duplicateOfImportKey?: string;
  action: SongImportAction;
}

/**
 * Matches incoming drafts against the band's own library and against earlier drafts in the
 * same batch. Existing/again-in-batch duplicates default to skip; the review dialog can
 * change that to replace (library duplicates) or add another copy.
 */
export function planSongImports(items: ExpandedSongImport[], existingSongs: Song[]): PlannedSongImport[] {
  const planned: PlannedSongImport[] = [];

  items.forEach((item, index) => {
    const existing = existingSongs.find((song) => isSameSong(song, item.draft));
    const duplicate = planned.find((prior) => isSameSong(prior.draft, item.draft));
    planned.push({
      ...item,
      key: String(index),
      existing,
      duplicateOfImport: duplicate?.name,
      duplicateOfImportKey: duplicate?.key,
      action: existing || duplicate ? 'skip' : 'add',
    });
  });

  return planned;
}
