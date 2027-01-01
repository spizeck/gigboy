import { useMemo, useState } from 'react';
import { Piano } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PageHeader from '../components/ui/PageHeader';
import PianoKeyboardDiagram from '../components/PianoKeyboardDiagram';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { parsePianoChord } from '../utils/pianoChords';

const ROOTS = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];

const CHORD_TYPES = [
  { suffix: '', labelKey: 'keyboard.types.major' },
  { suffix: 'm', labelKey: 'keyboard.types.minor' },
  { suffix: '7', labelKey: 'keyboard.types.seventh' },
  { suffix: 'maj7', labelKey: 'keyboard.types.majorSeventh' },
  { suffix: 'm7', labelKey: 'keyboard.types.minorSeventh' },
  { suffix: 'sus2', labelKey: 'keyboard.types.sus2' },
  { suffix: 'sus4', labelKey: 'keyboard.types.sus4' },
  { suffix: 'dim', labelKey: 'keyboard.types.diminished' },
  { suffix: 'dim7', labelKey: 'keyboard.types.diminishedSeventh' },
  { suffix: 'm7b5', labelKey: 'keyboard.types.halfDiminished' },
  { suffix: 'aug', labelKey: 'keyboard.types.augmented' },
];

/** Interactive beginner keyboard chord reference, independent of any song. */
export default function ChordReferencePage() {
  const { t } = useTranslation();
  const [root, setRoot] = useState('C');
  const [suffix, setSuffix] = useState('');
  const [bass, setBass] = useState('');
  const chordName = `${root}${suffix}${bass ? `/${bass}` : ''}`;
  const piano = useMemo(() => parsePianoChord(chordName), [chordName]);

  useDocumentTitle(t('keyboard.referenceTitle'));

  return (
    <div className="chord-reference-page">
      <PageHeader
        icon={<Piano size={20} />}
        title={t('keyboard.referenceTitle')}
        subtitle={t('keyboard.referenceSubtitle')}
      />

      <section className="chord-reference-card" aria-labelledby="chord-reference-controls">
        <div className="chord-reference-controls" id="chord-reference-controls">
          <label>
            <span>{t('keyboard.rootNote')}</span>
            <select value={root} onChange={(event) => setRoot(event.target.value)}>
              {ROOTS.map((note) => <option key={note} value={note}>{note}</option>)}
            </select>
          </label>
          <label>
            <span>{t('keyboard.chordType')}</span>
            <select value={suffix} onChange={(event) => setSuffix(event.target.value)}>
              {CHORD_TYPES.map((type) => (
                <option key={type.suffix || 'major'} value={type.suffix}>{t(type.labelKey)}</option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('keyboard.bassNote')}</span>
            <select value={bass} onChange={(event) => setBass(event.target.value)}>
              <option value="">{t('keyboard.rootBass')}</option>
              {ROOTS.map((note) => <option key={note} value={note}>{note}</option>)}
            </select>
          </label>
        </div>

        <div className="chord-reference-result">
          <h2>{chordName}</h2>
          {piano ? (
            <>
              <PianoKeyboardDiagram
                notes={piano.notes}
                ariaLabel={t('keyboard.diagramLabel', { chord: chordName })}
              />
              <div className="chord-reference-notes">
                <p><strong>{t('keyboard.leftHand')}</strong> {piano.leftHandNotes.map((note) => note.name).join(' ')}</p>
                <p><strong>{t('keyboard.rightHand')}</strong> {piano.rightHandNotes.map((note) => note.name).join(' ')}</p>
                <p className="chord-reference-fingering">{t('keyboard.fingeringHint')}</p>
              </div>
            </>
          ) : (
            <p className="keyboard-unsupported" role="status">{t('keyboard.unsupported', { chord: chordName })}</p>
          )}
        </div>
      </section>
    </div>
  );
}
