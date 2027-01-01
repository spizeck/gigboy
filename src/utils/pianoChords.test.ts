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

  it('supports exact unparenthesized alterations rather than guessing', () => {
    expect(rightHandNames('C7b9')).toEqual(['C', 'E', 'G', 'Bb', 'Db']);
    expect(rightHandNames('C7#9')).toEqual(['C', 'E', 'G', 'Bb', 'D#']);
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
