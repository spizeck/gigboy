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
});
