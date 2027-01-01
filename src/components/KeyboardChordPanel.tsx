import { useMemo } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { convertChordNotation, transposeChord, transposeKey, type ChordNotation } from '../utils/chordParser';
import { parsePianoChord, uniqueChordSymbols } from '../utils/pianoChords';
import PianoKeyboardDiagram from './PianoKeyboardDiagram';

interface Props {
  chordpro: string;
  transpose?: number;
  /** Band/performance-key shift before capo compensation; used only for enharmonic spelling. */
  keyTranspose?: number;
  songKey?: string;
  notation?: ChordNotation;
  onChordPress?: (chord: string, rect: DOMRect, element: HTMLElement) => void;
  onClose?: () => void;
}

/** Beginner keyboard reference for the song's own chords: left hand bass, right hand chord. */
export default function KeyboardChordPanel({
  chordpro,
  transpose = 0,
  keyTranspose = transpose,
  songKey,
  notation = 'anglo',
  onChordPress,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const preferFlats = Boolean(songKey && /[b♭]/.test(transposeKey(songKey, keyTranspose)));
  const chords = useMemo(
    () => uniqueChordSymbols(chordpro).map((chord) => transposeChord(chord, transpose, preferFlats)),
    [chordpro, transpose, preferFlats],
  );

  if (chords.length === 0) return null;

  return (
    <section className="keyboard-chord-panel" aria-labelledby="keyboard-chord-panel-title">
      <div className="keyboard-chord-panel-header">
        <div>
          <h2 id="keyboard-chord-panel-title">{t('keyboard.panelTitle')}</h2>
          <p>{t('keyboard.panelHint')}</p>
        </div>
        {onClose && (
          <button type="button" className="keyboard-panel-close" onClick={onClose} aria-label={t('keyboard.closePanel')}>
            <X size={14} />
          </button>
        )}
      </div>
      <div className="keyboard-chord-strip">
        {chords.map((chord) => {
          const piano = parsePianoChord(chord);
          const displayed = convertChordNotation(chord, notation);
          return (
            <article className="keyboard-chord-card" key={chord}>
              {onChordPress ? (
                <button
                  type="button"
                  className="keyboard-chord-name keyboard-chord-name--button"
                  onClick={(event) => {
                    const element = event.currentTarget;
                    onChordPress(chord, element.getBoundingClientRect(), element);
                  }}
                  aria-label={t('keyboard.showChord', { chord: displayed })}
                >
                  {displayed}
                </button>
              ) : (
                <h3 className="keyboard-chord-name">{displayed}</h3>
              )}
              {piano ? (
                <>
                  <PianoKeyboardDiagram
                    compact
                    notes={piano.notes}
                    ariaLabel={t('keyboard.diagramLabel', { chord: displayed })}
                  />
                  <p className="keyboard-hand-summary">
                    <span><strong>{t('keyboard.leftHand')}</strong> {piano.leftHandNotes.map((note) => note.name).join(' ')}</span>
                    <span><strong>{t('keyboard.rightHand')}</strong> {piano.rightHandNotes.map((note) => note.name).join(' ')}</span>
                  </p>
                </>
              ) : (
                <p className="keyboard-unsupported">{t('keyboard.unsupported', { chord: displayed })}</p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
