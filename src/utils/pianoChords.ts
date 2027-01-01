import { CHORD_TOKEN_RE, normalizeChordSymbols } from './chordGrammar';
import { parseChordModel, type ChordModel } from './chordIntervals';

const NOTE_PITCH_CLASSES: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, 'E#': 5,
  F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11, 'B#': 0,
};

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const NATURAL_PCS = [0, 2, 4, 5, 7, 9, 11];

export interface ChordNameParts {
  root: string;
  quality: string;
  bass?: string;
}

export interface PianoChordNote {
  midi: number;
  name: string;
  hand: 'left' | 'right';
  finger?: number;
}

export interface PianoChord {
  rootName: string;
  rootPc: number;
  bassPc: number;
  quality: string;
  bassName: string;
  rightHandIntervals: number[];
  rightHandNotes: PianoChordNote[];
  leftHandNotes: PianoChordNote[];
  notes: PianoChordNote[];
}

/** Splits a grammatically valid chord into root, quality and optional slash-bass note. */
export function splitChordName(chord: string): ChordNameParts | null {
  const normalized = normalizeChordSymbols(chord.trim());
  if (!CHORD_TOKEN_RE.test(normalized) || normalized === 'NC' || normalized === 'N.C.') return null;
  const match = normalized.match(/^([A-G][#b]?)(.*?)(?:\/([A-G][#b]?))?$/);
  if (!match) return null;
  return { root: match[1], quality: match[2], bass: match[3] };
}

// Same atoms as the shared chord grammar, with parentheses deliberately unsupported here:
// an uninterpreted alteration must not silently produce the wrong keys.
const QUALITY_TOKEN_RE = /^(maj|min|dim|aug|sus|add|no|m|\+|-|(?:#|b)?\d+|\/\d+)/;

function qualityForParsing(quality: string): string {
  return quality.replace(/M(?![aA])/g, 'maj').toLowerCase();
}

function tokenizeQuality(quality: string): string[] | null {
  if (quality.includes('(') || quality.includes(')')) return null;
  const tokens: string[] = [];
  let rest = qualityForParsing(quality);
  while (rest.length > 0) {
    const match = rest.match(QUALITY_TOKEN_RE);
    if (!match) return null;
    tokens.push(match[1]);
    rest = rest.slice(match[1].length);
  }
  return tokens;
}

function numericMeaningIsSupported(tokens: string[]): boolean {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const slashDegree = token.match(/^\/(\d+)$/);
    if (slashDegree) {
      if (Number(slashDegree[1]) !== 9 || !tokens.some((part) => /^6$/.test(part))) return false;
      continue;
    }

    const numeric = token.match(/^(#|b)?(\d+)$/);
    if (!numeric) continue;
    const [, accidental, degreeText] = numeric;
    const degree = Number(degreeText);
    const previous = tokens[i - 1];

    if (accidental) {
      if (![5, 9, 11, 13].includes(degree)) return false;
      if (previous === 'add') continue;
      // Altered fifths/ninths/elevenths/thirteenths are meaningful after a chord quality.
      continue;
    }

    if ([6, 7, 9, 11, 13].includes(degree)) continue;
    if (degree === 5 && tokens.length === 1) continue; // power chord
    if ([2, 4].includes(degree) && previous === 'sus') continue;
    if ([2, 4, 9, 11, 13].includes(degree) && previous === 'add') continue;
    if ([3, 5].includes(degree) && previous === 'no') continue;
    return false;
  }
  return true;
}

function supportedQuality(quality: string): boolean {
  const tokens = tokenizeQuality(quality);
  if (!tokens) return false;
  if (!numericMeaningIsSupported(tokens)) return false;

  const lower = qualityForParsing(quality);
  const minor = (lower.startsWith('m') && !lower.startsWith('maj')) || lower.startsWith('min') || lower.startsWith('-');
  const diminished = lower.includes('dim');
  const augmented = lower.includes('aug') || lower.startsWith('+');
  // Combining triad families is more often a typo than a chord we can interpret reliably.
  if (diminished && (minor || augmented)) return false;
  if (augmented && minor) return false;
  if (lower.includes('sus2') && lower.includes('sus4')) return false;
  if (lower.includes('sus') && lower.includes('no3')) return false;
  return true;
}

/** True when the piano engine understands every part of the chord name it will render. */
export function isSupportedPianoChord(chord: string): boolean {
  const parts = splitChordName(chord);
  if (!parts || !supportedQuality(parts.quality)) return false;
  const model = parseChordModel(normalizeChordSymbols(chord.trim()));
  const quality = qualityForParsing(parts.quality);
  return Boolean(model && playableRightHandIntervals(pianoRightHandIntervals(model, quality)));
}

function extensionRank(degree: number): number {
  if (degree === 9) return 4;
  if (degree === 11) return 5;
  return 6;
}

function explicitAlteredExtensionDegree(interval: number, quality: string): number | null {
  const pitchClass = ((interval % 12) + 12) % 12;
  const natural: Record<number, number> = { 9: 2, 11: 5, 13: 9 };
  for (const [, accidental, degreeText] of quality.matchAll(/([b#])(9|11|13)/g)) {
    const degree = Number(degreeText);
    const expected = natural[degree] + (accidental === 'b' ? -1 : 1);
    if (expected === pitchClass) return degree;
  }
  return null;
}

function inversionRank(interval: number, quality: string, model: ChordModel): number {
  const pitchClass = ((interval % 12) + 12) % 12;
  if (model.triadIntervals.includes(interval)) {
    if (pitchClass === 0) return 0;
    if ([2, 3, 4, 5].includes(pitchClass)) return 1;
    return 2;
  }
  // Stack extensions in chord-construction order rather than keyboard pitch order:
  // seventh, ninth, eleventh, then thirteenth after the triad.
  const alteredDegree = explicitAlteredExtensionDegree(interval, quality);
  if (alteredDegree !== null) return extensionRank(alteredDegree);
  const degree = degreeOffset(interval, quality) % 7;
  if (degree === 5) return quality.includes('13') ? 6 : 3;
  switch (degree) {
    case 2: return 1;
    case 4: return 2;
    case 6: return 3;
    case 1: return 4;
    case 3: return 5;
    default: return 6;
  }
}

/**
 * Root-position pitch classes in chord-construction order. The keys themselves stay compact
 * (Cadd9 is played C D E G), while the order preserves inversion semantics (C E G D).
 */
export function pianoRightHandIntervals(model: ChordModel, quality = ''): number[] {
  const seen = new Set<number>();
  return model.fullIntervals
    .map((interval, index) => ({
      pitchClass: ((interval % 12) + 12) % 12,
      rank: inversionRank(interval, quality, model),
      index,
    }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .filter(({ pitchClass }) => {
      if (seen.has(pitchClass)) return false;
      seen.add(pitchClass);
      return true;
    })
    .map(({ pitchClass }) => pitchClass);
}

const MAX_RIGHT_HAND_NOTES = 4;

/**
 * Omit the expendable perfect fifth when an extended chord needs it, but fail closed rather
 * than presenting a five/six-finger shape as a beginner voicing.
 */
function playableRightHandIntervals(intervals: number[]): number[] | null {
  if (intervals.length === 0) return null;
  const simplified = intervals.length > MAX_RIGHT_HAND_NOTES && intervals.includes(7)
    ? intervals.filter((interval) => interval !== 7)
    : intervals;
  if (simplified.length > MAX_RIGHT_HAND_NOTES) return null;
  // Chromatic crunches such as C–Db–E are not practical one-hand beginner shapes.
  const pitchOrder = [...simplified].sort((a, b) => a - b);
  if (pitchOrder.some((interval, index) => index > 0 && interval - pitchOrder[index - 1] === 1)) return null;
  return simplified;
}

function degreeOffset(interval: number, quality: string): number {
  const simple = ((interval % 12) + 12) % 12;
  const octave = Math.floor(interval / 12);
  let degree: number;
  switch (simple) {
    case 0: degree = 0; break;
    case 1: degree = 1; break; // flat ninth
    case 2: degree = 1; break; // second/ninth
    case 3: degree = quality.includes('#9') && !/(^m(?!aj)|^min|^-|dim)/.test(quality) ? 1 : 2; break;
    case 4: degree = 2; break; // third
    case 5: degree = 3; break; // fourth/eleventh
    case 6: degree = quality.includes('#11') ? 3 : 4; break;
    case 7: degree = 4; break; // fifth
    case 8: degree = quality.includes('#5') || quality.includes('aug') || quality.startsWith('+') ? 4 : 5; break;
    // A diminished seventh is nine semitones but spelled on the seventh letter (Cdim7: Bbb),
    // while a sixth/thirteenth uses the sixth letter (C6: A).
    case 9: degree = quality.includes('dim7') ? 6 : 5; break;
    case 10: degree = 6; break; // minor seventh
    default: degree = 6; break; // major seventh
  }
  return degree + octave * 7;
}

function accidentalFor(diff: number): string {
  if (diff === 0) return '';
  if (diff === 1) return '#';
  if (diff === 2) return '##';
  if (diff === 11) return 'b';
  if (diff === 10) return 'bb';
  return '';
}

/** Spell a chord tone with the correct letter for its scale degree (C# major has E#, not F). */
export function spellChordTone(root: string, pc: number, interval: number, quality: string): string {
  if (interval === 0) return root;
  const rootLetterIndex = LETTERS.indexOf(root[0]);
  if (rootLetterIndex === -1) return root;
  const degree = degreeOffset(interval, quality);
  const letterIndex = (rootLetterIndex + degree) % 7;
  const letter = LETTERS[letterIndex];
  const naturalPc = NATURAL_PCS[letterIndex];
  const diff = ((pc - naturalPc) % 12 + 12) % 12;
  return `${letter}${accidentalFor(diff)}`;
}

function fingeringFor(intervals: number[]): number[] | null {
  const signature = intervals.join(',');
  if (signature === '0,4,7' || signature === '0,3,7') return [1, 3, 5];
  if (signature === '0,4,7,10' || signature === '0,3,7,10' || signature === '0,4,7,11') return [1, 2, 3, 5];
  return null;
}

/**
 * Derives a simple two-hand keyboard voicing from the chord symbol. The left hand plays the
 * root or slash-bass note; the right hand plays the chord in root position. Returns null when
 * the symbol contains anything this engine cannot interpret exactly.
 */
export function parsePianoChord(chord: string): PianoChord | null {
  const normalized = normalizeChordSymbols(chord.trim());
  const parts = splitChordName(normalized);
  if (!parts || !supportedQuality(parts.quality)) return null;
  const model = parseChordModel(normalized);
  if (!model) return null;

  const quality = qualityForParsing(parts.quality);
  const bassName = parts.bass ?? parts.root;
  const bassPc = NOTE_PITCH_CLASSES[bassName];
  if (bassPc === undefined) return null;

  const intervals = playableRightHandIntervals(pianoRightHandIntervals(model, quality));
  if (!intervals) return null;

  // Display the compact voicing low-to-high even though rightHandIntervals keeps chord
  // construction order for correct inversion rotations.
  const pitchIntervals = [...intervals].sort((a, b) => a - b);

  // Keep root positions clustered around middle C instead of letting F#–B drift high.
  const rightBase = 60 + model.rootPc - (model.rootPc >= 6 ? 12 : 0);
  let rightMidi = pitchIntervals.map((interval) => rightBase + interval);
  while (Math.max(...rightMidi) > 83 && Math.min(...rightMidi) - 12 >= 48) {
    rightMidi = rightMidi.map((midi) => midi - 12);
  }

  const lowestRight = Math.min(...rightMidi);
  let bassMidi = 48 + bassPc;
  // Keep a visible hand separation even for slash basses a semitone below the chord root.
  while (bassMidi >= lowestRight - 5) bassMidi -= 12;
  while (bassMidi < 36) bassMidi += 12;

  const fingers = fingeringFor(pitchIntervals);
  const rightHandNotes = rightMidi.map((midi, index) => {
    const interval = pitchIntervals[index];
    const pc = (model.rootPc + interval) % 12;
    return {
      midi,
      name: spellChordTone(parts.root, pc, interval, quality),
      hand: 'right' as const,
      finger: fingers?.[index],
    };
  });
  const leftHandNotes = [{ midi: bassMidi, name: bassName, hand: 'left' as const, finger: 5 }];
  return {
    rootName: parts.root,
    rootPc: model.rootPc,
    bassPc,
    quality,
    bassName,
    rightHandIntervals: intervals,
    rightHandNotes,
    leftHandNotes,
    notes: [...leftHandNotes, ...rightHandNotes].sort((a, b) => a.midi - b.midi),
  };
}

/** Normalizes a chord spelling enough for filter comparisons without changing the displayed chord. */
export function chordFilterIdentity(chord: string): string {
  return normalizeChordSymbols(chord.trim()).replace(/\s+/g, '');
}

/** Normalizes user-entered chord text; returns null when it is not a grammatically valid chord. */
export function normalizeChordSymbolInput(input: string): string | null {
  const normalized = chordFilterIdentity(input)
    .replace(/^[a-g]/, (letter) => letter.toUpperCase())
    .replace(/\/[a-g]/g, (slashLetter) => slashLetter.toUpperCase());
  return CHORD_TOKEN_RE.test(normalized) ? normalized : null;
}

/** Canonical identity for learning filters: enharmonic roots/basses and common quality spellings compare equal. */
export function chordLearningIdentity(chord: string): string | null {
  const parts = splitChordName(normalizeChordSymbolInput(chord) ?? chord);
  if (!parts) return null;
  const rootPc = NOTE_PITCH_CLASSES[parts.root];
  const bassPc = NOTE_PITCH_CLASSES[parts.bass ?? parts.root];
  if (rootPc === undefined || bassPc === undefined) return null;
  let quality = qualityForParsing(parts.quality)
    .replace(/^min/, 'm')
    .replace(/^-/, 'm')
    .replace(/^\+/, 'aug');
  if (quality === 'maj') quality = '';
  quality = quality.replace(/sus(?!\d)/g, 'sus4');
  return `${rootPc}:${quality}:${bassPc}`;
}

/**
 * Distinct grammatically valid chord symbols in a ChordPro text, in first-appearance order.
 * This intentionally uses the shared chord grammar, not the guitar chord table, so piano-only
 * chords and unsupported advanced symbols still count as song chords.
 */
export function uniqueChordSymbols(chordpro: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const match of chordpro.matchAll(/\[([^\]]+)\]/g)) {
    const normalized = chordFilterIdentity(match[1]);
    if (!normalized || normalized === 'NC' || normalized === 'N.C.' || !CHORD_TOKEN_RE.test(normalized)) continue;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}
