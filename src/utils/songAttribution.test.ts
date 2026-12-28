import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { songAttributionLine } from './songAttribution';
import type { Song } from '../types';

const t = ((key: string, options?: Record<string, string>) => `${key}:${options?.name ?? options?.album ?? options?.copyright ?? options?.ccli ?? ''}`) as unknown as TFunction;

describe('songAttributionLine', () => {
  it('includes writer credits for print when requested', () => {
    const song = {
      title: 'Song',
      language: 'en',
      composer: 'Chris Composer',
      lyricist: 'Lee Lyricist',
      chordpro: '{composer: Chris Composer}\n{lyricist: Lee Lyricist}\n[C]Hello',
    } as Song;

    const attribution = songAttributionLine(song, t, true);
    expect(attribution).toContain('songView.musicBy:Chris Composer');
    expect(attribution).toContain('songView.lyricsBy:Lee Lyricist');
    expect(songAttributionLine(song, t)).not.toContain('songView.musicBy');
  });
});
