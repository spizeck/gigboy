import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { languageName } from '../utils/languages';
import {
  BPM_BUCKETS,
  CHORD_COUNT_BUCKETS,
  DURATION_BUCKETS,
  parseKnownChordInput,
  HAS_OPTIONS,
  EMPTY_SONG_FILTERS,
  countActiveFilters,
  getFilterOptions,
} from '../utils/songFilters';
import type { Song } from '../types';
import type { SongFilters } from '../utils/songFilters';
import { useTranslation } from 'react-i18next';

interface Props {
  /** Songs the chips are derived from (only values present in these songs are offered). */
  songs: Song[];
  filters: SongFilters;
  onChange: (filters: SongFilters) => void;
  /** Number of songs currently matching, shown in the footer while filters are active. */
  resultCount: number;
  /** Offer the "Has" group (tabs/recordings/notes/attachments). Omit where badge counts aren't loaded. */
  showHas?: boolean;
  id?: string;
  className?: string;
}

export default function SongFilterPanel({ songs, filters, onChange, resultCount, showHas, id, className }: Props) {
  const { t } = useTranslation();
  const options = useMemo(() => getFilterOptions(songs, languageName), [songs]);
  const activeCount = countActiveFilters(filters);
  const generatedId = useId();
  const filterId = id ?? generatedId;
  const [knownChordsDraft, setKnownChordsDraft] = useState(filters.knownChords.join(' '));
  const knownChordsDirtyRef = useRef(false);

  useEffect(() => {
    if (!knownChordsDirtyRef.current) setKnownChordsDraft(filters.knownChords.join(' '));
  }, [filters.knownChords]);

  const commitKnownChords = () => {
    knownChordsDirtyRef.current = false;
    const knownChords = parseKnownChordInput(knownChordsDraft);
    setKnownChordsDraft(knownChords.join(' '));
    if (knownChords.join('\n') !== filters.knownChords.join('\n')) onChange({ ...filters, knownChords });
  };
  function toggle(group: keyof SongFilters, value: string) {
    const current = filters[group];
    onChange({
      ...filters,
      [group]: current.includes(value) ? current.filter((v) => v !== value) : [...current, value],
    });
  }

  return (
    <div className={`song-filter-panel${className ? ` ${className}` : ''}`} id={id}>
      {options.languages.length > 1 && (
        <div className="song-filter-group">
          <span className="song-filter-label">{t('songFilters.language')}</span>
          {options.languages.map((code) => (
            <button
              key={code}
              type="button"
              className="song-filter-chip"
              aria-pressed={filters.languages.includes(code)}
              onClick={() => toggle('languages', code)}
            >
              {languageName(code)}
            </button>
          ))}
        </div>
      )}
      {options.keys.length > 0 && (
        <div className="song-filter-group">
          <span className="song-filter-label">{t('songFilters.key')}</span>
          {options.keys.map((key) => (
            <button
              key={key}
              type="button"
              className="song-filter-chip"
              aria-pressed={filters.keys.includes(key)}
              onClick={() => toggle('keys', key)}
            >
              {key}
            </button>
          ))}
        </div>
      )}
      {(options.hasChords || options.chords.length > 0) && (
        <>
          <div className="song-filter-group song-filter-group--known-chords">
            <label className="song-filter-label" htmlFor={`${filterId}-known-chords`}>
              {t('songFilters.knownChords')}
            </label>
            <input
              id={`${filterId}-known-chords`}
              className="song-filter-known-chords-input"
              value={knownChordsDraft}
              onChange={(event) => {
                knownChordsDirtyRef.current = true;
                setKnownChordsDraft(event.target.value);
              }}
              onBlur={commitKnownChords}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
              placeholder={t('songFilters.knownChordsPlaceholder')}
              aria-describedby={`${filterId}-known-chords-hint`}
            />
            <span className="song-filter-hint" id={`${filterId}-known-chords-hint`}>
              {t('songFilters.knownChordsHint')}
            </span>
          </div>
          <div className="song-filter-group">
            <span className="song-filter-label">{t('songFilters.chordCount')}</span>
            {CHORD_COUNT_BUCKETS.map((bucket) => (
              <button
                key={bucket.id}
                type="button"
                className="song-filter-chip"
                aria-pressed={filters.chordCounts.includes(bucket.id)}
                onClick={() => toggle('chordCounts', bucket.id)}
              >
                {t(`songFilters.chordCounts.${bucket.id}`)}
              </button>
            ))}
          </div>
          {options.chords.length > 0 && (
            <div className="song-filter-group">
              <span className="song-filter-label">{t('songFilters.usesChords')}</span>
              {options.chords.map((chord) => (
                <button
                  key={chord}
                  type="button"
                  className="song-filter-chip"
                  aria-pressed={filters.chords.includes(chord)}
                  onClick={() => toggle('chords', chord)}
                >
                  {chord}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {options.hasTempo && (
        <div className="song-filter-group">
          <span className="song-filter-label">{t('songFilters.bpmLabel')}</span>
          {BPM_BUCKETS.map((bucket) => (
            <button
              key={bucket.id}
              type="button"
              className="song-filter-chip"
              aria-pressed={filters.bpm.includes(bucket.id)}
              onClick={() => toggle('bpm', bucket.id)}
            >
              {t(`songFilters.${BPM_BUCKETS.includes(bucket) ? 'bpm' : 'duration'}.${bucket.id}`)}
            </button>
          ))}
        </div>
      )}
      {options.hasDuration && (
        <div className="song-filter-group">
          <span className="song-filter-label">{t('songFilters.length')}</span>
          {DURATION_BUCKETS.map((bucket) => (
            <button
              key={bucket.id}
              type="button"
              className="song-filter-chip"
              aria-pressed={filters.duration.includes(bucket.id)}
              onClick={() => toggle('duration', bucket.id)}
            >
              {t(`songFilters.${BPM_BUCKETS.includes(bucket) ? 'bpm' : 'duration'}.${bucket.id}`)}
            </button>
          ))}
        </div>
      )}
      {showHas && (
        <div className="song-filter-group">
          <span className="song-filter-label">{t('songFilters.has')}</span>
          {HAS_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="song-filter-chip"
              aria-pressed={filters.has.includes(opt.id)}
              onClick={() => toggle('has', opt.id)}
            >
              {t(`songFilters.hasOption.${opt.id}`)}
            </button>
          ))}
        </div>
      )}
      {activeCount > 0 && (
        <div className="song-filter-footer">
          <span>
            {t('songFilters.resultCount', { count: resultCount, total: songs.length })}
            {filters.keys.length > 0 || filters.chordCounts.length > 0 || filters.chords.length > 0 || filters.knownChords.length > 0 || filters.bpm.length > 0 || filters.duration.length > 0 ? t('songFilters.hiddenNote') : ''}
          </span>
          <button type="button" className="song-filter-clear" onClick={() => onChange(EMPTY_SONG_FILTERS)}>
            {t('songFilters.clearAll')}
          </button>
        </div>
      )}
    </div>
  );
}
