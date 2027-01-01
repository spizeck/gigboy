import { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SongImportAction, PlannedSongImport } from '../lib/songImportPlan';
import type { ExpandedSetlistImport, SongImportProgress } from '../utils/songImport';

export interface SongImportReview {
  bandId: string;
  items: PlannedSongImport[];
  setlistCount: number;
  setlists: ExpandedSetlistImport[];
  errors: Array<{ name: string; message: string }>;
}

export interface SongImportSummary {
  added: number;
  replaced: number;
  skipped: number;
  setlistsImported: number;
  setlistsUpdated?: number;
  attachmentsFailed: number;
  failures: Array<{ name: string; message: string }>;
}

interface Props {
  stage: 'start' | 'review' | 'summary';
  accept: string;
  review: SongImportReview | null;
  summary: SongImportSummary | null;
  busy: boolean;
  progress: SongImportProgress | null;
  onFilesSelected: (files: File[] | FileList | null) => void;
  onImport: (actions: Record<string, SongImportAction>) => void;
  onClose: () => void;
}

const REVIEW_PAGE_SIZE = 100;
const RESOURCE_IDS = ['ozbcoz', 'songbook19', 'chordie', 'dansAwesome', 'ukes4fun', 'zachAttack'] as const;

const RESOURCE_URLS: Record<(typeof RESOURCE_IDS)[number], string> = {
  ozbcoz: 'https://ozbcoz.com/Songs/cp_index.php',
  songbook19: 'https://songbook19.my-free.website/',
  chordie: 'https://www.chordie.com/',
  dansAwesome: 'https://awesomesongbook.com/',
  ukes4fun: 'https://ukes4fun.org.uk/songsheets/',
  zachAttack: 'https://github.com/TheZachAttack01/songbook',
};

function SongResources() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);

  return (
    <section className="song-resources" aria-labelledby="song-resources-heading">
      <button
        type="button"
        className="song-resources-toggle"
        aria-expanded={open}
        aria-controls="song-resources-list"
        onClick={() => setOpen((value) => !value)}
      >
        <span id="song-resources-heading">{t('songResources.title')}</span>
      </button>
      {open && (
        <div id="song-resources-list" className="song-resources-body">
          <p>{t('songResources.intro')}</p>
          <ul>
            {RESOURCE_IDS.map((id) => (
              <li key={id}>
                <a href={RESOURCE_URLS[id]} target="_blank" rel="noreferrer">
                  {t(`songResources.items.${id}.name`)}
                </a>
                <span>{t(`songResources.items.${id}.description`)}</span>
              </li>
            ))}
          </ul>
          <p className="song-resources-note">{t('songResources.rightsNote')}</p>
        </div>
      )}
    </section>
  );
}

export default function SongImportModal({
  stage,
  accept,
  review,
  summary,
  busy,
  progress,
  onFilesSelected,
  onImport,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const [actions, setActions] = useState<Record<string, SongImportAction>>({});
  const [reviewPage, setReviewPage] = useState(0);

  useEffect(() => {
    if (!review) {
      setActions({});
      setReviewPage(0);
      return;
    }
    setActions(Object.fromEntries(review.items.map((item) => [item.key, item.action])));
    setReviewPage(0);
  }, [review]);

  useEffect(() => {
    modalRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
  }, [stage]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || busy) return;
      event.stopPropagation();
      onClose();
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, onClose]);

  const reviewItems = useMemo(() => (review?.items ?? []).map((item) => ({
    ...item,
    action: actions[item.key] ?? item.action,
  })), [actions, review]);
  const selectedCount = reviewItems.filter((item) => item.action !== 'skip').length;
  const duplicateCount = reviewItems.filter((item) => item.existing || item.duplicateOfImport).length;
  const reviewPageCount = Math.max(1, Math.ceil(reviewItems.length / REVIEW_PAGE_SIZE));
  const currentReviewPage = Math.min(reviewPage, reviewPageCount - 1);
  const visibleReviewItems = reviewItems.slice(
    currentReviewPage * REVIEW_PAGE_SIZE,
    (currentReviewPage + 1) * REVIEW_PAGE_SIZE,
  );
  const busyText = progress && progress.total > 0
    ? t(progress.stage === 'reading' ? 'songImport.readingProgress' : 'songImport.importingProgress', {
      done: progress.done,
      total: progress.total,
    })
    : t('songImport.importing');

  const setItemAction = (item: PlannedSongImport, action: SongImportAction) => {
    setActions((current) => {
      const next = { ...current, [item.key]: action };
      if (action === 'replace' && item.existing) {
        // A replacement is a whole-song write. Never let two selected files race to replace
        // the same library song; the earlier choice wins and this one becomes a skip.
        for (const other of review?.items ?? []) {
          if (other.key !== item.key && other.existing?.id === item.existing.id
            && (next[other.key] ?? other.action) === 'replace') {
            next[item.key] = 'skip';
            break;
          }
        }
      }
      return next;
    });
  };

  const chooseFiles = () => inputRef.current?.click();

  return (
    <div className="chord-finder-overlay" onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div ref={modalRef} className="chord-finder-modal song-import-modal" role="dialog" aria-modal="true" aria-label={t('songImport.title')}>
        <div className="chord-finder-modal-header">
          <span className="chord-finder-modal-title">{t('songImport.title')}</span>
          <button type="button" className="chord-finder-modal-close" onClick={onClose} disabled={busy} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </div>
        <div className="chord-finder-modal-body song-import-body">
          <input
            ref={inputRef}
            type="file"
            accept={accept}
            multiple
            onChange={(event) => {
              onFilesSelected(event.target.files ? Array.from(event.target.files) : null);
              event.currentTarget.value = '';
            }}
            className="song-import-file-input"
            aria-label={t('songImport.chooseFilesAria')}
          />

          {stage === 'start' && (
            <>
              <p>{t('songImport.startIntro')}</p>
              <p className="profile-settings-muted">{t('songImport.supportedFiles')}</p>
              <div className="data-import-actions">
                {busy && <span className="profile-settings-muted" role="status">{busyText}</span>}
                <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>{t('common.cancel')}</button>
                <button type="button" className="btn btn--primary" onClick={chooseFiles} disabled={busy} data-autofocus>
                  <FileUp size={15} aria-hidden="true" />
                  {t('songImport.chooseFiles')}
                </button>
              </div>
              <SongResources />
            </>
          )}

          {stage === 'review' && review && (
            <>
              {review.errors.length > 0 && (
                <div className="song-import-problems" role="alert">
                  <strong>{t('songImport.unreadableFiles', { count: review.errors.length })}</strong>
                  <ul>
                    {review.errors.slice(0, 5).map((error) => (
                      <li key={`${error.name}:${error.message}`}><span>{error.name}</span> — {error.message}</li>
                    ))}
                  </ul>
                  {review.errors.length > 5 && <p>{t('songImport.moreFailures', { count: review.errors.length - 5 })}</p>}
                </div>
              )}

              <p role="status">
                {t('songImport.reviewSummary', {
                  count: review.items.length,
                  duplicates: duplicateCount,
                  setlists: review.setlistCount,
                })}
              </p>

              {reviewPageCount > 1 && (
                <div className="song-import-pagination" role="navigation" aria-label={t('songImport.reviewPages')}>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    disabled={busy || currentReviewPage === 0}
                    onClick={() => setReviewPage((page) => Math.max(0, page - 1))}
                  >
                    {t('songImport.previousPage')}
                  </button>
                  <span>{t('songImport.reviewPage', { page: currentReviewPage + 1, pages: reviewPageCount })}</span>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    disabled={busy || currentReviewPage >= reviewPageCount - 1}
                    onClick={() => setReviewPage((page) => Math.min(reviewPageCount - 1, page + 1))}
                  >
                    {t('songImport.nextPage')}
                  </button>
                </div>
              )}

              {review.items.length > 0 ? (
                <ul className="song-import-items">
                  {visibleReviewItems.map((item) => (
                    <li key={item.key} className="song-import-item">
                      <div className="song-import-item-main">
                        <strong>{item.draft.title}</strong>
                        <span>{[item.draft.artist, item.draft.key && t('songImport.keyValue', { key: item.draft.key }), item.name].filter(Boolean).join(' · ')}</span>
                        {item.existing && <em>{t('songImport.matchesExisting')}</em>}
                        {!item.existing && item.duplicateOfImport && <em>{t('songImport.matchesImport', { name: item.duplicateOfImport })}</em>}
                        {item.draft.warnings.map((warning) => <em key={warning}>{warning}</em>)}
                      </div>
                      <label className="song-import-action">
                        <span className="sr-only">{t('songImport.actionFor', { title: item.draft.title })}</span>
                        <select
                          value={item.action}
                          disabled={busy}
                          onChange={(event) => setItemAction(item, event.target.value as SongImportAction)}
                        >
                          <option value="add">{t(item.existing || item.duplicateOfImport ? 'songImport.actions.addCopy' : 'songImport.actions.add')}</option>
                          {item.existing && <option value="replace">{t('songImport.actions.replace')}</option>}
                          <option value="skip">{t('songImport.actions.skip')}</option>
                        </select>
                      </label>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="profile-settings-muted">{t('songImport.noSongsFound')}</p>
              )}

              <div className="data-import-actions">
                {busy && <span className="profile-settings-muted" role="status">{busyText}</span>}
                <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>{t('common.cancel')}</button>
                <button type="button" className="btn btn--secondary" onClick={chooseFiles} disabled={busy}>
                  {t('songImport.chooseDifferentFiles')}
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={busy || (selectedCount === 0 && review.setlistCount === 0)}
                  onClick={() => onImport(actions)}
                  data-autofocus
                >
                  {selectedCount > 0 ? t('songImport.importSelected', { count: selectedCount }) : t('pageHeader.import')}
                </button>
              </div>
              <SongResources />
            </>
          )}

          {stage === 'summary' && summary && (
            <>
              <ul className="song-import-summary" role="status">
                <li>{t('songImport.summary.added', { count: summary.added })}</li>
                <li>{t('songImport.summary.replaced', { count: summary.replaced })}</li>
                <li>{t('songImport.summary.skipped', { count: summary.skipped })}</li>
                {summary.setlistsImported > 0 && <li>{t('songImport.summary.setlists', { count: summary.setlistsImported })}</li>}
                {(summary.setlistsUpdated ?? 0) > 0 && <li>{t('songImport.summary.setlistsUpdated', { count: summary.setlistsUpdated })}</li>}
                {summary.attachmentsFailed > 0 && <li>{t('songImport.summary.attachmentsFailed', { count: summary.attachmentsFailed })}</li>}
              </ul>
              {summary.failures.length > 0 && (
                <div className="song-import-problems" role="alert">
                  <strong>{t('songImport.summary.failed', { count: summary.failures.length })}</strong>
                  <ul>
                    {summary.failures.slice(0, 8).map((failure) => (
                      <li key={`${failure.name}:${failure.message}`}><span>{failure.name}</span> — {failure.message}</li>
                    ))}
                  </ul>
                  {summary.failures.length > 8 && <p>{t('songImport.moreFailures', { count: summary.failures.length - 8 })}</p>}
                </div>
              )}
              <div className="data-import-actions">
                <button type="button" className="btn btn--primary" onClick={onClose} data-autofocus>{t('common.done')}</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
