import { describe, expect, it } from 'vitest';
import { transposeChord } from './chordParser';
import {
  chordLearningIdentity,
  isSupportedPianoChord,
  normalizeChordSymbolInput,
  parsePianoChord,
  uniqueChordSymbols,
} from './pianoChords';

const rightHandNames = (chord: string) => parsePianoChord(chord)?.rightHandNotes.map((note) => note.name);
const leftHandNames = (chord: string) => parsePianoChord(chord)?.leftHandNotes.map((note) => note.name);

describe('parsePianoChord', () => {
  it.each([
    ['C', ['C', 'E', 'G']],
    ['Cm', ['C', 'Eb', 'G']],
    ['C7', ['C', 'E', 'G', 'Bb']],
    ['Cmaj7', ['C', 'E', 'G', 'B']],
    ['Cm7', ['C', 'Eb', 'G', 'Bb']],
    ['Csus2', ['C', 'D', 'G']],
    ['Csus4', ['C', 'F', 'G']],
    ['Cdim', ['C', 'Eb', 'Gb']],
    ['Cdim7', ['C', 'Eb', 'Gb', 'Bbb']],
    ['Cm7b5', ['C', 'Eb', 'Gb', 'Bb']],
    ['Caug', ['C', 'E', 'G#']],
  ])('voices %s as %s', (chord, expected) => {
    expect(rightHandNames(chord)).toEqual(expected);
  });

  it('spells sharps and flats with the correct letters', () => {
    expect(rightHandNames('C#maj7')).toEqual(['C#', 'E#', 'G#', 'B#']);
    expect(rightHandNames('Bbm')).toEqual(['Bb', 'Db', 'F']);
    expect(rightHandNames('Dbmaj7')).toEqual(['Db', 'F', 'Ab', 'C']);
    expect(rightHandNames('Absus4')).toEqual(['Ab', 'Db', 'Eb']);
  });

  it('puts the slash-bass note in the left hand without changing the chord', () => {
    expect(rightHandNames('D/F#')).toEqual(['D', 'F#', 'A']);
    expect(leftHandNames('D/F#')).toEqual(['F#']);
    expect(leftHandNames('D')).toEqual(['D']);
  });

  it('keeps left-hand bass below the right hand and marks beginner fingers for common shapes', () => {
    const c = parsePianoChord('C')!;
    expect(Math.max(...c.leftHandNotes.map((note) => note.midi))).toBeLessThan(Math.min(...c.rightHandNotes.map((note) => note.midi)));
    expect(c.leftHandNotes[0].finger).toBe(5);
    expect(c.rightHandNotes.map((note) => note.finger)).toEqual([1, 3, 5]);

    const c7 = parsePianoChord('C7')!;
    expect(c7.rightHandNotes.map((note) => note.finger)).toEqual([1, 2, 3, 5]);
  });

  it('updates correctly after transposition', () => {
    const transposed = transposeChord('C/G', 2, true);
    expect(transposed).toBe('D/A');
    expect(rightHandNames(transposed)).toEqual(['D', 'F#', 'A']);
    expect(leftHandNames(transposed)).toEqual(['A']);
  });

  it('reads unicode and alternate chord spellings through the shared grammar', () => {
    expect(rightHandNames('C°')).toEqual(['C', 'Eb', 'Gb']);
    expect(rightHandNames('Cø7')).toEqual(['C', 'Eb', 'Gb', 'Bb']);
    expect(rightHandNames('CM7')).toEqual(['C', 'E', 'G', 'B']);
    expect(rightHandNames('B♭m')).toEqual(['Bb', 'Db', 'F']);
  });

  it.each([
    'C7(b9)',
    'C7(#9)',
    'Cfoo',
    'H',
    'Verse',
    '',
  ])('fails closed for unsupported or invalid symbol %s', (chord) => {
    expect(isSupportedPianoChord(chord)).toBe(false);
    expect(parsePianoChord(chord)).toBeNull();
  });

  it('keeps added and extended chords within a playable four-note hand shape', () => {
    expect(rightHandNames('Cadd9')).toEqual(['C', 'D', 'E', 'G']);
    expect(rightHandNames('C9')).toEqual(['C', 'D', 'E', 'Bb']);
    expect(rightHandNames('C7#11')).toEqual(['C', 'E', 'F#', 'Bb']);
    expect(rightHandNames('C7b13')).toEqual(['C', 'E', 'Ab', 'Bb']);
  });

  it('keeps extensions in construction order for inversions', () => {
    expect(parsePianoChord('Cadd9')?.rightHandIntervals).toEqual([0, 4, 7, 2]);
    expect(parsePianoChord('Cadd#11add13')?.rightHandIntervals).toEqual([0, 4, 6, 9]);
    expect(parsePianoChord('C7no3addb11')?.rightHandIntervals).toEqual([0, 7, 10, 4]);
    expect(parsePianoChord('Cm7no3#9')?.rightHandIntervals).toEqual([0, 7, 10, 3]);
  });

  it.each([
    'C11',
    'C13',
    'Cmaj11',
    'C7b9',
    'C7#9',
  ])('fails closed for advanced or impractical chord %s', (chord) => {
    expect(isSupportedPianoChord(chord)).toBe(false);
    expect(parsePianoChord(chord)).toBeNull();
  });

  it('never presents more than four right-hand notes or a stretch beyond a major seventh', () => {
    for (const chord of ['C', 'Cm7', 'Cmaj7', 'Cadd9', 'C9', 'C7#11', 'C7b13', 'F#maj7', 'Bb7']) {
      const parsed = parsePianoChord(chord);
      expect(parsed, chord).not.toBeNull();
      const midi = parsed!.rightHandNotes.map((note) => note.midi);
      expect(midi.length, chord).toBeLessThanOrEqual(4);
      expect(Math.max(...midi) - Math.min(...midi), chord).toBeLessThanOrEqual(11);
    }
  });
});

describe('song chord extraction and learning identities', () => {
  it('extracts unique grammatical chord symbols, not directives or repeated chords', () => {
    expect(uniqueChordSymbols('{title: Song}\n[C]hi [Am]there [C]again [N.C.] [Bridge] [C/G]'))
      .toEqual(['C', 'Am', 'C/G']);
  });

  it('compares enharmonic and synonym spellings as the same learned chord', () => {
    expect(chordLearningIdentity('C#m')).toBe(chordLearningIdentity('Dbmin'));
    expect(chordLearningIdentity('Cmaj')).toBe(chordLearningIdentity('C'));
    expect(chordLearningIdentity('Csus')).toBe(chordLearningIdentity('Csus4'));
    expect(chordLearningIdentity('C/G')).not.toBe(chordLearningIdentity('C'));
  });

  it('normalizes beginner-entered chords and rejects non-chords', () => {
    expect(normalizeChordSymbolInput(' dbm ')).toBe('Dbm');
    expect(normalizeChordSymbolInput('c/g')).toBe('C/G');
    expect(normalizeChordSymbolInput('chorus')).toBeNull();
  });
});
