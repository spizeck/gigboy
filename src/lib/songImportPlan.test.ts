import { describe, expect, it } from 'vitest';
import { planSongImports } from './songImportPlan';
import type { Song } from '../types';

const draft = (title: string, artist?: string) => ({
  title,
  artist,
  chordpro: '[C]x',
  warnings: [],
});

describe('planSongImports', () => {
  it('marks library and in-batch duplicates as skipped by default', () => {
    const existing = [{ id: 's1', title: 'One', artist: 'Artist', chordpro: '[G]old' } as Song];
    const planned = planSongImports([
      { name: 'one.cho', draft: draft('One', 'artist') },
      { name: 'two.cho', draft: draft('Two') },
      { name: 'two-copy.cho', draft: draft('Two') },
    ], existing);

    expect(planned.map((item) => item.action)).toEqual(['skip', 'add', 'skip']);
    expect(planned[0].existing?.id).toBe('s1');
    expect(planned[2].duplicateOfImport).toBe('two.cho');
    expect(planned[2].duplicateOfImportKey).toBe(planned[1].key);
  });

  it('keeps replacement targeting stable when the library already has duplicate copies', () => {
    const existing = [
      { id: 'first-copy', title: 'One', artist: 'Artist', chordpro: '[G]first' } as Song,
      { id: 'second-copy', title: 'One', artist: 'Artist', chordpro: '[G]second' } as Song,
    ];

    const planned = planSongImports([{ name: 'one.cho', draft: draft('One', 'artist') }], existing);

    expect(planned[0].existing?.id).toBe('first-copy');
  });

  it('plans a repeated large import as duplicate skips instead of new copies', () => {
    const count = 1200;
    const existing = Array.from({ length: count }, (_, index) => ({
      id: `song-${index}`,
      title: `Song ${index}`,
      artist: `Artist ${index % 20}`,
      chordpro: '[C]existing',
    } as Song));
    const retryItems = existing.map((song, index) => ({
      name: `retry-${index}.cho`,
      draft: draft(song.title, song.artist),
    }));

    const planned = planSongImports(retryItems, existing);

    expect(planned).toHaveLength(count);
    expect(planned.every((item) => item.action === 'skip')).toBe(true);
    expect(planned.every((item, index) => item.existing?.id === `song-${index}`)).toBe(true);
  });
});
