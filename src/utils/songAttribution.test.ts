import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { songAttributionLine } from './songAttribution';
import { reconcileWriterMetadata } from './chordProMetadata';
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

  it('does not print writer credits after an edit removes them from the source', () => {
    const chordpro = reconcileWriterMetadata('{composer: Removed Composer}\n[C]Hello', {}, { composer: 'Removed Composer' });
    const song = {
      title: 'Song',
      language: 'en',
      chordpro,
    } as Song;

    expect(chordpro).not.toContain('Removed Composer');
    expect(songAttributionLine(song, t, true)).not.toContain('Removed Composer');
  });

  it('shows a source-only combined writer credit without requiring song fields', () => {
    const song = {
      title: 'Song',
      language: 'en',
      chordpro: '{writer: Source Writer}\n[C]Hello',
    } as Song;

    expect(songAttributionLine(song, t)).toContain('Source Writer');
    expect(songAttributionLine(song, t, true)).toContain('Source Writer');
  });

  it('does not use a combined writer credit as a blank separate role in print', () => {
    const song = {
      title: 'Song',
      language: 'en',
      lyricist: 'Existing Lyricist',
      chordpro: '{writer: Combined Writer}\n[C]Hello',
    } as Song;

    const attribution = songAttributionLine(song, t, true);
    expect(attribution).toContain('Combined Writer');
    expect(attribution).not.toContain('songView.musicBy:Combined Writer');
    expect(attribution).toContain('songView.lyricsBy:Existing Lyricist');
  });

});
