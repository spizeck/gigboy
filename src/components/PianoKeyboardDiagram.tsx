import type { PianoChordNote } from '../utils/pianoChords';

const WHITE_PCS = [0, 2, 4, 5, 7, 9, 11];
const BLACK_PCS: { pc: number; wOff: number }[] = [
  { pc: 1, wOff: 1 },
  { pc: 3, wOff: 2 },
  { pc: 6, wOff: 4 },
  { pc: 8, wOff: 5 },
  { pc: 10, wOff: 6 },
];
const WHITE_NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const BLACK_NAMES = ['C#', 'D#', 'F#', 'G#', 'A#'];

const LOWEST_C = 36; // C2: low enough for beginner bass notes without wasting the keyboard.

function octaveIndex(midi: number): number {
  return Math.floor((midi - LOWEST_C) / 12);
}

function keyboardRange(notes: PianoChordNote[]): { firstC: number; octaves: number } {
  if (notes.length === 0) return { firstC: LOWEST_C + 12, octaves: 2 };
  const indexes = notes.map((note) => octaveIndex(note.midi));
  const low = Math.max(0, Math.min(...indexes));
  const high = Math.max(...indexes);
  const span = high - low + 1;
  if (span >= 2) return { firstC: LOWEST_C + low * 12, octaves: span };
  // Keep the width stable for simple triads by adding the nearest neighbouring octave.
  const first = low + 1 <= 3 ? low : low - 1;
  return { firstC: LOWEST_C + first * 12, octaves: 2 };
}

interface Props {
  notes: PianoChordNote[];
  /** Accessible description, e.g. "C major piano chord". */
  ariaLabel: string;
  compact?: boolean;
  className?: string;
}

/** Static beginner keyboard diagram: left hand blue, right hand purple, active notes named. */
export default function PianoKeyboardDiagram({ notes, ariaLabel, compact = false, className }: Props) {
  const { firstC, octaves } = keyboardRange(notes);
  const whiteW = compact ? 25 : 31;
  const whiteH = compact ? 72 : 92;
  const blackW = Math.round(whiteW * 0.62);
  const blackH = Math.round(whiteH * 0.58);
  const width = octaves * 7 * whiteW;
  const height = whiteH + 2;
  const active = new Map(notes.map((note) => [note.midi, note]));
  const octavesList = Array.from({ length: octaves }, (_, octave) => octave);

  const keyClass = (note: PianoChordNote | undefined, base: string) => [
    base,
    note ? `piano-key--active piano-key--${note.hand}` : '',
  ].filter(Boolean).join(' ');

  return (
    <svg
      className={["piano-keyboard", compact ? 'piano-keyboard--compact' : '', className ?? ''].filter(Boolean).join(' ')}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={ariaLabel}
    >
      {octavesList.flatMap((octave) => WHITE_PCS.map((pc, whiteOffset) => {
        const midi = firstC + octave * 12 + pc;
        const note = active.get(midi);
        const x = (octave * 7 + whiteOffset) * whiteW;
        return (
          <g key={`w-${midi}`}>
            <rect
              className={keyClass(note, 'piano-key piano-key--white')}
              x={x + 0.5}
              y={0.5}
              width={whiteW - 1}
              height={whiteH}
              rx={compact ? 2 : 3}
            />
            <text
              className={note ? 'piano-key-label piano-key-label--active' : 'piano-key-label'}
              x={x + whiteW / 2}
              y={whiteH - (compact ? 5 : 7)}
              textAnchor="middle"
            >
              {note?.name ?? WHITE_NAMES[whiteOffset]}
            </text>
            {note?.finger && (
              <g className={`piano-finger piano-finger--${note.hand}`}>
                <circle cx={x + whiteW / 2} cy={whiteH - (compact ? 20 : 25)} r={compact ? 6 : 7} />
                <text x={x + whiteW / 2} y={whiteH - (compact ? 20 : 25)} textAnchor="middle" dominantBaseline="central">
                  {note.finger}
                </text>
              </g>
            )}
          </g>
        );
      }))}
      {octavesList.flatMap((octave) => BLACK_PCS.map(({ pc, wOff }, blackIndex) => {
        const midi = firstC + octave * 12 + pc;
        const note = active.get(midi);
        const x = (octave * 7 + wOff) * whiteW - blackW / 2;
        return (
          <g key={`b-${midi}`}>
            <rect
              className={keyClass(note, 'piano-key piano-key--black')}
              x={x}
              y={0.5}
              width={blackW}
              height={blackH}
              rx={compact ? 2 : 3}
            />
            {note && (
              <>
                <text
                  className="piano-key-label piano-key-label--black"
                  x={x + blackW / 2}
                  y={blackH - 4}
                  textAnchor="middle"
                >
                  {note.name}
                </text>
                {note.finger && (
                  <g className={`piano-finger piano-finger--${note.hand}`}>
                    <circle cx={x + blackW / 2} cy={blackH - (compact ? 15 : 18)} r={compact ? 5.5 : 6.5} />
                    <text x={x + blackW / 2} y={blackH - (compact ? 15 : 18)} textAnchor="middle" dominantBaseline="central">
                      {note.finger}
                    </text>
                  </g>
                )}
              </>
            )}
            {!note && compact && (
              <text className="piano-key-label piano-key-label--black piano-key-label--idle" x={x + blackW / 2} y={blackH - 4} textAnchor="middle">
                {BLACK_NAMES[blackIndex]}
              </text>
            )}
          </g>
        );
      }))}
    </svg>
  );
}
