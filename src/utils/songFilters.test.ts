import { describe, expect, it } from 'vitest';
import {
  EMPTY_SONG_FILTERS,
  extractSongChords,
  getFilterOptions,
  matchesSongFilters,
  normalizeKey,
  parseArtistUsage,
  parseKnownChordInput,
  parseStoredFilters,
  pickQuickArtists,
  songChordIdentities,
} from './songFilters';
import type { Song } from '../types';

const song = (artist?: string) => ({ id: artist ?? 'x', title: 't', artist }) as Song;

describe('artist filters', () => {
  it('matches case/whitespace-insensitively', () => {
    const f = { ...EMPTY_SONG_FILTERS, artists: ['metallica'] };
    expect(matchesSongFilters(song(' Metallica '), f)).toBe(true);
    expect(matchesSongFilters(song('Slayer'), f)).toBe(false);
    expect(matchesSongFilters(song(undefined), f)).toBe(false);
  });

  it('merges artist spellings and sorts by song count', () => {
    const { artists } = getFilterOptions([song('Slayer'), song('Metallica'), song('metallica ')]);
    expect(artists.map((a) => [a.key, a.count])).toEqual([['metallica', 2], ['slayer', 1]]);
  });

  it('parses legacy stored filters without artists', () => {
    expect(parseStoredFilters('{"keys":["C"]}').artists).toEqual([]);
  });

  it('puts used artists first, then pads by song count', () => {
    const { artists } = getFilterOptions([song('A'), song('A'), song('B'), song('C')]);
    expect(pickQuickArtists(artists, { c: 3 }, 2).map((a) => a.key)).toEqual(['c', 'a']);
    expect(pickQuickArtists(artists, {}, 2).map((a) => a.key)).toEqual(['a', 'b']);
  });

  it('ignores malformed usage', () => {
    expect(parseArtistUsage('[1]')).toEqual({});
    expect(parseArtistUsage('{"a":2,"b":"x"}')).toEqual({ a: 2 });
  });
});

describe('has filters', () => {
  const withTab = { id: 'a', title: 't', chordpro: '{start_of_tab}\ne|--0--|\n{end_of_tab}' } as Song;
  const plain = { id: 'b', title: 't', chordpro: '[C]hi' } as Song;
  const counts = { b: { notes: 0, attachments: 2, recordings: 1 } };

  it('detects tabs from the song and the rest from badge counts', () => {
    expect(matchesSongFilters(withTab, { ...EMPTY_SONG_FILTERS, has: ['tabs'] })).toBe(true);
    expect(matchesSongFilters(plain, { ...EMPTY_SONG_FILTERS, has: ['tabs'] })).toBe(false);
    expect(matchesSongFilters(plain, { ...EMPTY_SONG_FILTERS, has: ['recordings', 'attachments'] }, counts)).toBe(true);
    expect(matchesSongFilters(plain, { ...EMPTY_SONG_FILTERS, has: ['notes'] }, counts)).toBe(false);
    expect(matchesSongFilters(plain, { ...EMPTY_SONG_FILTERS, has: ['notes'] })).toBe(false);
  });

  it('drops unknown stored has values', () => {
    expect(parseStoredFilters('{"has":["tabs","bogus"]}').has).toEqual(['tabs']);
  });
});

describe('duration filters', () => {
  const d = (durationSeconds?: number) => ({ id: 'x', title: 't', durationSeconds }) as Song;
  const f = { ...EMPTY_SONG_FILTERS, duration: ['medium'] };
  it('buckets by length and hides songs without one', () => {
    expect(matchesSongFilters(d(240), f)).toBe(true);
    expect(matchesSongFilters(d(300), f)).toBe(false);
    expect(matchesSongFilters(d(undefined), f)).toBe(false);
  });
});

describe('chord learning filters', () => {
  const chordSong = (id: string, chordpro: string) => ({ id, title: id, chordpro }) as Song;
  const easy = chordSong('easy', '[C]one [G]two [Am]three [C]again');
  const harder = chordSong('harder', '[C]one [G]two [F]three');
  const enharmonic = chordSong('enharmonic', '[C#m]one [Dbm]two');

  it('finds songs playable with only the entered chords', () => {
    const filters = { ...EMPTY_SONG_FILTERS, knownChords: ['C', 'G', 'Am'] };
    expect(matchesSongFilters(easy, filters)).toBe(true);
    expect(matchesSongFilters(harder, filters)).toBe(false);
  });

  it('treats enharmonic spellings as the same known chord', () => {
    const filters = { ...EMPTY_SONG_FILTERS, knownChords: ['Dbm'] };
    expect(matchesSongFilters(enharmonic, filters)).toBe(true);
  });

  it('matches the chords after shared transposition', () => {
    const transposed = { ...chordSong('transposed', '[C]one [G]two'), preferredTranspose: 2 } as Song;
    expect(matchesSongFilters(transposed, { ...EMPTY_SONG_FILTERS, knownChords: ['D', 'A'] })).toBe(true);
    expect(matchesSongFilters(transposed, { ...EMPTY_SONG_FILTERS, knownChords: ['C', 'G'] })).toBe(false);
  });

  it('buckets deduplicated unique-chord counts', () => {
    expect(songChordIdentities(enharmonic)).toHaveLength(1);
    expect(songChordIdentities(easy)).toHaveLength(3);
    expect(matchesSongFilters(easy, { ...EMPTY_SONG_FILTERS, chordCounts: ['oneToThree'] })).toBe(true);
    expect(matchesSongFilters(harder, { ...EMPTY_SONG_FILTERS, chordCounts: ['oneToThree'] })).toBe(true);
    expect(matchesSongFilters(easy, { ...EMPTY_SONG_FILTERS, chordCounts: ['fourToFive'] })).toBe(false);
  });

  it('keeps exact written-chord filtering independent from learning identities', () => {
    expect(matchesSongFilters(enharmonic, { ...EMPTY_SONG_FILTERS, chords: ['C#m', 'Dbm'] })).toBe(true);
    expect(matchesSongFilters(enharmonic, { ...EMPTY_SONG_FILTERS, chords: ['C#m', 'C'] })).toBe(false);
    expect(songChordIdentities(enharmonic)).toHaveLength(1);
  });

  it('parses beginner chord input and legacy stored filters defensively', () => {
    expect(parseKnownChordInput(' c g, am; c/g chorus ')).toEqual(['C', 'G', 'Am', 'C/G']);
    expect(parseStoredFilters('{"keys":["C"]}').knownChords).toEqual([]);
    expect(parseStoredFilters('{"knownChords":["c","bogus"],"chordCounts":["oneToThree","bogus"]}'))
      .toMatchObject({ knownChords: ['C'], chordCounts: ['oneToThree'] });
  });
});

describe('normalizeKey', () => {
  it('reads common spellings and the German H', () => {
    expect(normalizeKey('Bb')).toBe('A#');
    expect(normalizeKey('a minor')).toBe('Am');
    expect(normalizeKey('F#m')).toBe('F#m');
    expect(normalizeKey('H')).toBe('B');
    expect(normalizeKey('Hm')).toBe('Bm');
    expect(normalizeKey('X')).toBeUndefined();
  });
});

describe('chord discovery filters', () => {
  const chart = '{title: Test}\n[C]hi [G7]there [Am]now [G7]again [C/G]bass [N.C.]stop';

  it('extracts distinct playable chords in first-use order', () => {
    expect(extractSongChords(chart)).toEqual(['C', 'G7', 'Am', 'C/G']);
    expect(extractSongChords('[Verse]\n[Bbmaj7]x')).toEqual(['Bbmaj7']);
    expect(extractSongChords('{comment: try [F#] here}\n# [G] note\n[C]hi')).toEqual(['C']);
    expect(extractSongChords('{chorus} [G]oh')).toEqual(['G']);
  });

  it('filters by transparent unique-chord-count buckets', () => {
    const simple = { id: 'a', title: 'simple', chordpro: '[C]one [G]two [F]three' } as Song;
    const complex = { id: 'b', title: 'complex', chordpro: '[C]one [G]two [F]three [Am]four' } as Song;
    const filters = { ...EMPTY_SONG_FILTERS, chordCounts: ['oneToThree'] };
    expect(matchesSongFilters(simple, filters)).toBe(true);
    expect(matchesSongFilters(complex, filters)).toBe(false);
  });

  it('requires every selected chord and derives chord options from library songs', () => {
    const song = { id: 'a', title: 'song', chordpro: '[C]one [G]two [F]three' } as Song;
    expect(matchesSongFilters(song, { ...EMPTY_SONG_FILTERS, chords: ['C', 'F'] })).toBe(true);
    expect(matchesSongFilters(song, { ...EMPTY_SONG_FILTERS, chords: ['C', 'D'] })).toBe(false);
    expect(getFilterOptions([song]).chords).toEqual(['C', 'F', 'G']);
  });

  it('drops unknown stored chord-count buckets', () => {
    expect(parseStoredFilters('{"chordCounts":["oneToThree","bogus"],"chords":["C"]}').chordCounts).toEqual(['oneToThree']);
  });
});
