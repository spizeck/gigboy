import type { Song } from '../types';
import { sameSongKey } from './sameSong';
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
  const existingByKey = new Map<string, Song>();
  for (const song of existingSongs) {
    const key = sameSongKey(song);
    if (!existingByKey.has(key)) existingByKey.set(key, song);
  }
  const plannedByKey = new Map<string, PlannedSongImport>();

  items.forEach((item, index) => {
    const identityKey = sameSongKey(item.draft);
    const existing = existingByKey.get(identityKey);
    const duplicate = plannedByKey.get(identityKey);
    const plannedItem: PlannedSongImport = {
      ...item,
      key: String(index),
      existing,
      duplicateOfImport: duplicate?.name,
      duplicateOfImportKey: duplicate?.key,
      action: existing || duplicate ? 'skip' : 'add',
    };
    planned.push(plannedItem);
    if (!plannedByKey.has(identityKey)) plannedByKey.set(identityKey, plannedItem);
  });

  return planned;
}
