import i18n from '../i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import toast from '../utils/anchoredToast';
import { Folder, FolderInput, Plus, Search, Settings, Upload, X } from 'lucide-react';
import { useBands } from '../context/BandsContext';
import { generateId } from '../lib/uuid';
import { useAuth } from '../context/AuthContext';
import SongList from '../components/SongList';
import OfflineButton from '../components/OfflineButton';
import SearchClearButton from '../components/SearchClearButton';
import SetlistsView from '../components/SetlistsView';
import BandTechRiderPanel from '../components/BandTechRiderPanel';
import TrashView, { type TrashListItem } from '../components/TrashView';
import { isSameSong } from '../lib/sameSong';
import PressKitView from '../components/PressKitView';
import { dataClient } from '../lib/dataClient';
import { attachmentHasFileContents } from '../lib/songAttachments';
import type { Setlist, Song } from '../types';
import { showConfirmToast } from '../utils/toastDialogs';
import { expandSongImportSelection, SONG_IMPORT_ACCEPT } from '../utils/songImport';
import type { SongImportProgress } from '../utils/songImport';
import SongImportModal, { type SongImportReview, type SongImportSummary } from '../components/SongImportModal';
import { planSongImports, type SongImportAction } from '../lib/songImportPlan';
import { parseImportedSongListFile, SONGLIST_JSON_IMPORT_ACCEPT } from '../utils/songListImport';
import { parseImportedSetlistFile, SETLIST_JSON_IMPORT_ACCEPT } from '../utils/setlistImport';
import { useRefreshOnReturn } from '../hooks/useRefreshOnReturn';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useTranslation } from 'react-i18next';
import { buildSetlistEntries } from '../lib/setlistBreaks';

const SONG_IMPORT_WRITE_CONCURRENCY = 4;

async function mapSettledWithConcurrency<Item, Value>(
  items: Item[],
  concurrency: number,
  worker: (item: Item, index: number) => Promise<Value>,
  onProgress?: (done: number, total: number) => void,
): Promise<Array<PromiseSettledResult<Value>>> {
  const results = new Array<PromiseSettledResult<Value>>(items.length);
  let nextIndex = 0;
  let completed = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = { status: 'fulfilled', value: await worker(items[index], index) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
      completed += 1;
      onProgress?.(completed, items.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker()));
  return results;
}

export default function BandDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    bands,
    bandSongsByBandId,
    bandSongListsByBandId,
    bandSetlistsByBandId,
    bandInputListsByBandId,
    loading,
    renameBand,
    refreshBandSongs,
    refreshBandSongLists,
    refreshBandSetlists,
    refreshBandInputLists,
    addSongToBandLibrary,
    copySongToBandLibrary,
    updateBandSong,
    removeSongFromBandLibrary,
    renameBandSongList,
    deleteBandSongList,
    addSongToBandSongList,
    removeSongFromBandSongList,
    addBandSetlist,
    renameBandSetlist,
    deleteBandSetlist,
    addSongToBandSetlist,
    addSongsToBandSetlist,
    moveSongInBandSetlist,
    removeSongFromBandSetlist,
    updateSongNoteInBandSetlist,
    addBreakToBandSetlist,
    updateBreakInBandSetlist,
    restoreBandTrashItem,
    deleteBandTrashItemPermanently,
    bandPressKitsByBandId,
    refreshBandPressKits,
    renameBandPressKit,
    updateBandPressKitIcon,
    addBandPressKit,
    addBandInputList,
  } = useBands();

  const band = bands.find((entry) => entry.id === id) ?? null;

  useDocumentTitle(band ? band.name : t('bandDetail.band'));

  const bandSongs = useMemo(() => (id ? (bandSongsByBandId[id] ?? []) : []), [bandSongsByBandId, id]);
  const bandSongLists = id ? (bandSongListsByBandId[id] ?? []) : [];
  const bandSetlists = id ? (bandSetlistsByBandId[id] ?? []) : [];
  const bandInputLists = id ? (bandInputListsByBandId[id] ?? []) : [];
  const bandPressKits = id ? (bandPressKitsByBandId[id] ?? []) : [];

  const [bandTrashItems, setBandTrashItems] = useState<TrashListItem[]>([]);
  const loadBandTrash = useCallback(async () => {
    if (!id) return;
    try {
      const items = await dataClient.bandTrash.list(id);
      setBandTrashItems(items);
    } catch (error) {
      console.error('Failed to load band trash.', error);
    }
  }, [id]);

  const allBandsSongs = useMemo(() => {
    return Object.entries(bandSongsByBandId)
      .filter(([bandId]) => bandId !== id)
      .flatMap(([, bandSongList]) => bandSongList);
  }, [bandSongsByBandId, id]);

  const routeSegments = pathname.split('/').filter(Boolean);
  const routeBandId = routeSegments[0] === 'bands' ? routeSegments[1] : null;
  const bandSection = routeBandId === id ? (routeSegments[2] ?? 'library') : 'library';
  const bandResourceId = routeBandId === id ? (routeSegments[3] ?? null) : null;
  const autoRenameState = (() => {
    if (!state || typeof state !== 'object') return null;
    const autoRename = (state as {
      autoRename?: {
        kind?: unknown;
        resourceId?: unknown;
        token?: unknown;
      };
    }).autoRename;
    if (!autoRename || typeof autoRename !== 'object') return null;
    const kind = autoRename.kind;
    const resourceId = autoRename.resourceId;
    const token = autoRename.token;
    if (kind !== 'songlist' && kind !== 'setlist' && kind !== 'rider') return null;
    if (typeof resourceId !== 'string' || !resourceId.trim()) return null;
    if (typeof token !== 'number' && typeof token !== 'string') return null;
    return { kind, resourceId, token };
  })();

  const activeBandSongList = bandSection === 'songlists'
    ? bandSongLists.find((entry) => entry.id === bandResourceId) ?? null
    : null;
  const activeBandSetlist = bandSection === 'setlists'
    ? bandSetlists.find((entry) => entry.id === bandResourceId) ?? null
    : null;
  const activeBandPressKit = bandSection === 'press-kit'
    ? bandPressKits.find((entry) => entry.id === bandResourceId) ?? null
    : null;
  const [isImportingSongs, setIsImportingSongs] = useState(false);
  const [songImportStage, setSongImportStage] = useState<'start' | 'review' | 'summary' | null>(null);
  const [songImportReview, setSongImportReview] = useState<SongImportReview | null>(null);
  const [songImportSummary, setSongImportSummary] = useState<SongImportSummary | null>(null);
  const [songImportProgress, setSongImportProgress] = useState<SongImportProgress | null>(null);
  const songListImportInputRef = useRef<HTMLInputElement>(null);
  const [isImportingSongList, setIsImportingSongList] = useState(false);
  const setlistImportInputRef = useRef<HTMLInputElement>(null);
  const [isImportingSetlist, setIsImportingSetlist] = useState(false);
  const [showBandPicker, setShowBandPicker] = useState(false);
  const [bandPickerQuery, setBandPickerQuery] = useState('');
  const songsById = useMemo(() => new Map(bandSongs.map((song) => [song.id, song])), [bandSongs]);
  const availableForImport = useMemo(() => {
    const base = allBandsSongs
      .filter((s) => !bandSongs.some((own) => isSameSong(own, s)))
      .sort((a, b) => a.title.localeCompare(b.title));
    const q = bandPickerQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        (s.artist ?? '').toLowerCase().includes(q) ||
        (s.tags ?? []).some((t) => t.toLowerCase().includes(q))
    );
  }, [allBandsSongs, bandSongs, bandPickerQuery]);

  useEffect(() => {
    if (!id || !band) return;
    void refreshBandSongs(id).catch((error) => {
      console.error('Failed to load band songs.', error);
      toast.error(i18n.t('bandDetail.loadLibraryFailed'));
    });
  }, [band, id, refreshBandSongs]);

  useEffect(() => {
    if (!id || !band) return;
    void refreshBandSongLists(id).catch((error) => {
      console.error('Failed to load band songlists.', error);
    });
  }, [band, id, refreshBandSongLists]);

  useEffect(() => {
    if (!id || !band) return;
    void refreshBandSetlists(id).catch((error) => {
      console.error('Failed to load band setlists.', error);
    });
  }, [band, id, refreshBandSetlists]);

  useEffect(() => {
    if (!id || !band) return;
    void refreshBandInputLists(id).catch((error: unknown) => {
      console.error('Failed to load band technical riders.', error);
    });
  }, [band, id, refreshBandInputLists]);

  useEffect(() => {
    if (!id || !band) return;
    void loadBandTrash();
  }, [band, id, loadBandTrash]);

  useEffect(() => {
    if (!id || !band) return;
    void refreshBandPressKits(id).catch((error) => {
      console.error('Failed to load band press kits.', error);
    });
  }, [band, id, refreshBandPressKits]);

  useRefreshOnReturn(() => {
    if (!id || !band) return;
    void Promise.all([
      refreshBandSongs(id), refreshBandSongLists(id), refreshBandSetlists(id), refreshBandInputLists(id), refreshBandPressKits(id),
    ]).catch(() => {}); // What is on screen stays as it was.
  });

  if (loading && !band) {
    return <p className="bands-status">{t('bandDetail.loading')}</p>;
  }

  if (!band || !id) {
    return (
      <section className="bands-page">
        <p className="bands-status">{t('serverErrors.bandNotFound')}</p>
        <Link to="/profile" className="btn btn--secondary">{t('bandDetail.backToBands')}</Link>
      </section>
    );
  }

  const isOwner = band.ownerId === user?.id;
  const canEditBand = isOwner || band.memberRoles[user?.id ?? ''] === 'editor';

  const handleAddSong = async (songId: string) => {
    const selectedSong = allBandsSongs.find((song) => song.id === songId);
    if (!selectedSong) {
      toast.error(t('bandDetail.selectSong'));
      return;
    }

    const { error } = await copySongToBandLibrary(band.id, selectedSong);

    if (error) {
      toast.error(error);
      return;
    }
  };

  const handleDeleteSong = async (song: Song) => {
    if (!canEditBand) {
      toast.error(t('bandErrors.noPermissionLibrary'));
      return;
    }

    const confirmed = await showConfirmToast(t('bandDetail.removeSongConfirm', { title: song.title }), {
      confirmLabel: t('common.moveToTrash'),
    });
    if (!confirmed) return;

    const error = await removeSongFromBandLibrary(band.id, song.id);
    if (error) {
      toast.error(error);
      return;
    }

    toast.success(t('songView.movedToTrash'));
  };

  const closeSongImport = () => {
    if (isImportingSongs) return;
    setSongImportStage(null);
    setSongImportReview(null);
    setSongImportSummary(null);
    setSongImportProgress(null);
  };

  const reportSongImportProgress = (progress: SongImportProgress) => {
    if (progress.done !== progress.total && progress.done !== 1 && progress.done % 25 !== 0) return;
    setSongImportProgress(progress);
  };

  const handleImportSongs = async (files: File[] | FileList | null) => {
    if (!files || files.length === 0) return;
    if (!canEditBand) {
      toast.error(t('bandErrors.noPermissionLibrary'));
      return;
    }

    setIsImportingSongs(true);
    setSongImportStage('start');
    setSongImportReview(null);
    setSongImportSummary(null);
    setSongImportProgress(null);
    try {
      // Loose song files, .zip archives and SongbookPro backups all flatten to a list of
      // parsed drafts; per-entry parse failures are collected, not fatal.
      const { items, setlists, errors } = await expandSongImportSelection(files, reportSongImportProgress);
      setSongImportReview({
        bandId: band.id,
        items: planSongImports(items, bandSongs),
        setlistCount: setlists.length,
        setlists,
        errors,
      });
      setSongImportSummary(null);
      setSongImportStage('review');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('importErrors.failedToParse'), { duration: 8000 });
    } finally {
      setSongImportProgress(null);
      setIsImportingSongs(false);
    }
  };

  const runSongImport = async (actions: Record<string, SongImportAction>) => {
    if (!songImportReview) return;
    if (songImportReview.bandId !== band.id) {
      toast.error(t('songImport.reviewWrongBand'));
      closeSongImport();
      return;
    }

    setIsImportingSongs(true);
    setSongImportProgress({ stage: 'importing', done: 0, total: songImportReview.items.length });
    const songIdByRef = new Map<string, string>();
    const successfulSongIdByKey = new Map<string, string>();
    const replacementTargetIds = new Set<string>();
    const failures = [...songImportReview.errors];
    let attachmentsFailed = 0;
    let nextImportSortOrder = bandSongs.reduce((max, song) => Math.max(max, song.sortOrder ?? -1), -1) + 1;

    const importSong = async (planned: (typeof songImportReview.items)[number]) => {
      const action = actions[planned.key] ?? planned.action;
      if (action === 'skip') {
        // A skipped library duplicate can still satisfy a setlist reference from the same backup.
        if (planned.existing) {
          successfulSongIdByKey.set(planned.key, planned.existing.id);
          if (planned.ref) songIdByRef.set(planned.ref, planned.existing.id);
        }
        return 'skip' as const;
      }

      const now = new Date().toISOString();
      const replacing = action === 'replace' && planned.existing;
      const existing = replacing ? planned.existing! : undefined;
      if (existing) {
        if (replacementTargetIds.has(existing.id)) {
          throw new Error(t('importErrors.anotherReplacementTargetsSong'));
        }
        replacementTargetIds.add(existing.id);
      }
      const song: Song = {
        id: existing?.id ?? generateId(),
        title: planned.draft.title,
        // ChordPro files often omit fields GigBoy users added by hand. On replace, an absent
        // import field means unknown, not an instruction to erase the existing metadata.
        artist: planned.draft.artist ?? existing?.artist,
        composer: planned.draft.composer ?? existing?.composer,
        lyricist: planned.draft.lyricist ?? existing?.lyricist,
        language: planned.draft.language ?? existing?.language ?? 'en',
        secondaryLanguages: planned.draft.secondaryLanguages ?? existing?.secondaryLanguages,
        tags: planned.draft.tags ?? existing?.tags,
        key: planned.draft.key ?? existing?.key,
        capo: planned.draft.capo ?? existing?.capo,
        tempo: planned.draft.tempo ?? existing?.tempo,
        timeSignature: planned.draft.timeSignature ?? existing?.timeSignature,
        durationSeconds: planned.draft.durationSeconds ?? existing?.durationSeconds,
        preferredTranspose: planned.draft.preferredTranspose ?? existing?.preferredTranspose,
        playbackUrl: planned.draft.playbackUrl ?? existing?.playbackUrl,
        // PDF-only backup entries have no chart; that means no replacement chart was supplied,
        // not that the existing chart should be erased before/independently of the PDF upload.
        chordpro: planned.draft.chordpro || existing?.chordpro || '',
        date: existing?.date,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        sortOrder: existing?.sortOrder ?? nextImportSortOrder++,
        scrollSeconds: existing?.scrollSeconds,
      };

      const error = replacing
        ? await updateBandSong(band.id, song, planned.existing)
        : await addSongToBandLibrary(band.id, song, { preserveSortOrder: true, deferCache: true });
      if (error) throw new Error(error);

      successfulSongIdByKey.set(planned.key, song.id);
      if (planned.ref) songIdByRef.set(planned.ref, song.id);
      const importedAttachments = planned.attachments ?? [];
      let existingAttachments: Awaited<ReturnType<typeof dataClient.bandAttachments.list>> = [];
      if (replacing && importedAttachments.length > 0) {
        try {
          existingAttachments = await dataClient.bandAttachments.list(band.id, song.id);
        } catch {
          attachmentsFailed += 1;
        }
      }
      for (const attachment of importedAttachments) {
        // Filename alone cannot prove that an existing PDF came from this backup rather than
        // a manual upload, so replacement never removes attachments. Compare bytes before
        // skipping a reimport copy: same-size revisions must still upload.
        let unchangedCopyExists = false;
        if (replacing) {
          for (const candidate of existingAttachments.filter((entry) => entry.name === attachment.name)) {
            if (await attachmentHasFileContents(candidate, attachment)) {
              unchangedCopyExists = true;
              break;
            }
          }
        }
        if (unchangedCopyExists) continue;
        try {
          await dataClient.bandAttachments.upload(band.id, song.id, attachment);
        } catch {
          attachmentsFailed += 1;
        }
      }
      return replacing ? 'replace' as const : 'add' as const;
    };

    // Thousands of songs must not become thousands of simultaneous requests. A small
    // worker pool keeps mobile browsers and the band API responsive while still making
    // practical progress through large legitimate songbooks.
    const results = await mapSettledWithConcurrency(
      songImportReview.items,
      SONG_IMPORT_WRITE_CONCURRENCY,
      importSong,
      (done, total) => reportSongImportProgress({ stage: 'importing', done, total }),
    );
    let added = 0;
    let replaced = 0;
    let skipped = 0;
    results.forEach((result, index) => {
      const item = songImportReview.items[index];
      if (result.status === 'rejected') {
        failures.push({ name: item.name, message: result.reason instanceof Error ? result.reason.message : t('importErrors.failedToParse') });
        return;
      }
      if (result.value === 'add') added += 1;
      else if (result.value === 'replace') replaced += 1;
      else skipped += 1;
    });

    // A skipped in-batch duplicate should resolve through the first copy of that same song.
    songImportReview.items.forEach((planned) => {
      if (!planned.ref || songIdByRef.has(planned.ref) || !planned.duplicateOfImportKey) return;
      const canonicalSongId = successfulSongIdByKey.get(planned.duplicateOfImportKey);
      if (canonicalSongId) songIdByRef.set(planned.ref, canonicalSongId);
    });

    // SongbookPro backups can carry setlists. Import them after the song pass so refs point
    // at either the new song or the existing library song the duplicate review resolved to.
    // Include setlists created earlier in this same batch: context state does not refresh
    // synchronously, and two selected backups can contain the same setlist.
    const comparableSetlists: Array<Pick<Setlist, 'id' | 'name' | 'songIds' | 'songNotes'>> = bandSetlists.map((setlist) => ({
      id: setlist.id,
      name: setlist.name,
      songIds: setlist.songIds,
      songNotes: setlist.songNotes,
    }));
    let setlistsImported = 0;
    let setlistsUpdated = 0;
    for (const setlist of songImportReview.setlists) {
      const songIds: string[] = [];
      const songNotes: Record<string, string> = {};
      const missingRefs = new Set<string>();
      for (const entry of setlist.songs) {
        const songId = songIdByRef.get(entry.ref);
        if (!songId) {
          missingRefs.add(entry.ref);
          continue;
        }
        if (songIds.includes(songId)) {
          // Duplicate backup rows collapse to one library song. Keep a later note when the
          // first occurrence had none; the model can store only one note per song id.
          if (entry.note && !songNotes[songId]) songNotes[songId] = entry.note;
          continue;
        }
        songIds.push(songId);
        if (entry.note) songNotes[songId] = entry.note;
      }
      if (missingRefs.size > 0) {
        failures.push({ name: setlist.name, message: t('songImport.setlistMissingSongs', { count: missingRefs.size }) });
      }
      const normalizedName = setlist.name.trim().toLowerCase();
      const matchingSetlist = comparableSetlists.find((existingSetlist) =>
        existingSetlist.name.trim().toLowerCase() === normalizedName
        && existingSetlist.songIds.length === songIds.length
        && existingSetlist.songIds.every((songId, index) => songId === songIds[index])
      );
      if (matchingSetlist) {
        // The song sequence is the setlist identity here; notes are content. Refresh changed
        // notes instead of adding a same-named copy or silently keeping stale transpose cues.
        const existingNotes = { ...(matchingSetlist.songNotes ?? {}) };
        const noteSongIds = new Set([...Object.keys(existingNotes), ...Object.keys(songNotes)]);
        let notesChanged = false;
        let noteUpdateError: string | null = null;
        for (const songId of noteSongIds) {
          const nextNote = songNotes[songId] ?? '';
          if ((existingNotes[songId] ?? '') === nextNote) continue;
          notesChanged = true;
          noteUpdateError = await updateSongNoteInBandSetlist(band.id, matchingSetlist.id, songId, nextNote);
          if (noteUpdateError) break;
          if (nextNote) existingNotes[songId] = nextNote;
          else delete existingNotes[songId];
        }
        // Later backups in the same batch must compare against notes already written by
        // earlier backups, not the snapshot from when this setlist was first seen.
        matchingSetlist.songNotes = existingNotes;
        if (noteUpdateError) failures.push({ name: setlist.name, message: noteUpdateError });
        else if (notesChanged) setlistsUpdated += 1;
        continue;
      }

      try {
        const { setlistId, error } = await addBandSetlist(band.id, setlist.name, { songIds, songNotes });
        if (error) {
          failures.push({ name: setlist.name, message: error });
        } else {
          setlistsImported += 1;
          if (setlistId) comparableSetlists.push({ id: setlistId, name: setlist.name, songIds, songNotes });
        }
      } catch (error) {
        failures.push({ name: setlist.name, message: error instanceof Error ? error.message : t('importErrors.failedToParse') });
      }
    }

    // Large imports intentionally defer hundreds/thousands of individual cache writes;
    // refresh once so retry planning and the underlying library see the final server state.
    let refreshFailed = false;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await refreshBandSongs(band.id);
        refreshFailed = false;
        break;
      } catch (error) {
        refreshFailed = true;
        console.error('Failed to refresh songs after import.', error);
      }
    }
    if (refreshFailed) {
      failures.push({ name: t('songImport.libraryRefresh'), message: t('songImport.libraryRefreshFailed') });
    }

    setSongImportSummary({
      added,
      replaced,
      skipped,
      setlistsImported,
      setlistsUpdated,
      attachmentsFailed,
      failures,
    });
    setSongImportStage('summary');
    setSongImportProgress(null);
    setIsImportingSongs(false);
  };

  const handleImportSongListMerge = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !activeBandSongList) return;
    if (!canEditBand) {
      toast.error(t('bandDetail.noPermissionSonglist'));
      return;
    }

    setIsImportingSongList(true);
    try {
      const draft = await parseImportedSongListFile(file);
      const existingIds = new Set(activeBandSongList.songIds);
      let addedCount = 0;
      let alreadyPresentCount = 0;
      let unmatchedCount = 0;

      for (const ref of draft.songs) {
        const match = bandSongs.find((song) => isSameSong(song, ref));
        if (!match) { unmatchedCount += 1; continue; }
        if (existingIds.has(match.id)) { alreadyPresentCount += 1; continue; }
        const error = await addSongToBandSongList(band.id, activeBandSongList.id, match.id);
        if (error) { toast.error(error); continue; }
        existingIds.add(match.id);
        addedCount += 1;
      }

      const parts = [t('bandDetail.songsAdded', { count: addedCount })];
      if (alreadyPresentCount > 0) parts.push(t('bandDetail.alreadyInSonglist', { count: alreadyPresentCount }));
      if (unmatchedCount > 0) parts.push(t('bandDetail.notInLibrary', { count: unmatchedCount }));
      toast.success(t('bandDetail.importedList', { name: draft.name, details: parts.join(', ') }), { duration: 8000 });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('bandDetail.importSonglistFailed'), { duration: 8000 });
    } finally {
      setIsImportingSongList(false);
      if (songListImportInputRef.current) songListImportInputRef.current.value = '';
    }
  };

  const handleImportSetlistMerge = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !activeBandSetlist) return;
    if (!canEditBand) {
      toast.error(t('bandDetail.noPermissionSetlist'));
      return;
    }

    setIsImportingSetlist(true);
    try {
      const draft = await parseImportedSetlistFile(file);
      const existingIds = new Set(activeBandSetlist.songIds);
      let addedCount = 0;
      let alreadyPresentCount = 0;
      let unmatchedCount = 0;

      for (const ref of draft.songs) {
        const match = bandSongs.find((song) => isSameSong(song, ref));
        if (!match) { unmatchedCount += 1; continue; }
        if (existingIds.has(match.id)) { alreadyPresentCount += 1; continue; }
        const error = await addSongToBandSetlist(band.id, activeBandSetlist.id, match.id);
        if (error) { toast.error(error); continue; }
        if (ref.note) {
          await updateSongNoteInBandSetlist(band.id, activeBandSetlist.id, match.id, ref.note);
        }
        existingIds.add(match.id);
        addedCount += 1;
      }

      const parts = [t('bandDetail.songsAdded', { count: addedCount })];
      if (alreadyPresentCount > 0) parts.push(t('bandDetail.alreadyInSetlist', { count: alreadyPresentCount }));
      if (unmatchedCount > 0) parts.push(t('bandDetail.notInLibrary', { count: unmatchedCount }));
      toast.success(t('bandDetail.importedList', { name: draft.name, details: parts.join(', ') }), { duration: 8000 });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('bandDetail.importSetlistFailed'), { duration: 8000 });
    } finally {
      setIsImportingSetlist(false);
      if (setlistImportInputRef.current) setlistImportInputRef.current.value = '';
    }
  };

  const handleRenameBand = async (name: string) => {
    const error = await renameBand(band.id, name);
    if (error) {
      toast.error(error);
      return;
    }

    toast.success(t('bandDetail.renamed'));
  };

  const handleDeleteBandSongList = async () => {
    if (!activeBandSongList) return;

    const confirmed = await showConfirmToast(
      t('bandDetail.trashSonglistConfirm', { name: activeBandSongList.name }),
        { confirmLabel: t('common.moveToTrash') }
    );
    if (!confirmed) return;

    const error = await deleteBandSongList(band.id, activeBandSongList.id);
    if (error) {
      toast.error(error);
      return;
    }

    navigate(`/bands/${band.id}/library`);
  };

  const handleDeleteBandSetlist = async () => {
    if (!activeBandSetlist) return;

    const confirmed = await showConfirmToast(
      t('setlists.moveToTrashConfirm', { name: activeBandSetlist.name }),
        { confirmLabel: t('common.moveToTrash') }
    );
    if (!confirmed) return;

    const error = await deleteBandSetlist(band.id, activeBandSetlist.id);
    if (error) {
      toast.error(error);
      return;
    }

    navigate(`/bands/${band.id}/library`);
  };

  if (bandSection === 'songlists') {
    if (!activeBandSongList) {
      return (
        <section className="bands-page">
          <p className="bands-status">{t('bandDetail.songlistNotFound')}</p>
          <Link to={`/bands/${band.id}/library`} className="btn btn--secondary">{t('bandDetail.backToLibrary')}</Link>
        </section>
      );
    }

    const songListSongs = activeBandSongList.songIds
      .map((songId) => songsById.get(songId))
      .filter((song): song is Song => Boolean(song));

    return (
      <section className="bands-page bands-page--library">
        <input
          ref={songListImportInputRef}
          type="file"
          accept={SONGLIST_JSON_IMPORT_ACCEPT}
          onChange={(event) => { void handleImportSongListMerge(event.target.files); }}
          style={{ display: 'none' }}
        />
        <SongList
          songs={songListSongs}
          listName={activeBandSongList.name}
          listIcon={<Folder size={20} />}
          headerMeta={undefined}
          headerActions={songListSongs.length > 0 && (
            <OfflineButton
              kind="songlist"
              bandId={band.id}
              id={activeBandSongList.id}
              name={activeBandSongList.name}
              version={JSON.stringify([activeBandSongList.name, activeBandSongList.songIds])}
            />
          )}
          headerVariant="bands"
          allSongs={bandSongs}
          pickerSourceNote={t('bandDetail.pickerSourceNote')}
          moreItems={canEditBand ? [{
            label: isImportingSongList ? t('bandDetail.importingSonglist') : t('bandDetail.importSonglist'),
            icon: <Upload size={15} aria-hidden="true" />,
            onSelect: () => songListImportInputRef.current?.click(),
            disabled: isImportingSongList,
          }] : undefined}
          onAddSong={async (songId) => {
            const error = await addSongToBandSongList(band.id, activeBandSongList.id, songId);
            if (error) {
              toast.error(error);
            }
          }}
          onDeleteSong={handleDeleteSong}
          onRenameList={canEditBand ? async (name) => {
            const error = await renameBandSongList(band.id, activeBandSongList.id, name);
            if (error) {
              toast.error(error);
            }
          } : undefined}
          onDeleteList={canEditBand ? () => void handleDeleteBandSongList() : undefined}
          onRemoveSong={canEditBand ? async (song) => {
            const error = await removeSongFromBandSongList(band.id, activeBandSongList.id, song.id);
            if (error) {
              toast.error(error);
            }
          } : undefined}
          bandId={band.id}
          autoStartRenameToken={
            autoRenameState?.kind === 'songlist' && autoRenameState.resourceId === activeBandSongList.id
              ? autoRenameState.token
              : null
          }
        />
      </section>
    );
  }

  if (bandSection === 'setlists') {
    if (!activeBandSetlist) {
      return (
        <section className="bands-page">
          <p className="bands-status">{t('bandDetail.setlistNotFound')}</p>
          <Link to={`/bands/${band.id}/library`} className="btn btn--secondary">{t('bandDetail.backToLibrary')}</Link>
        </section>
      );
    }

    const setlistEntries = buildSetlistEntries(activeBandSetlist.songIds, songsById, activeBandSetlist.breaks);
    const setlistSongs = setlistEntries.flatMap((entry) => (entry.kind === 'song' ? [entry.song] : []));

    return (
      <section className="bands-page bands-page--library">
        <input
          ref={setlistImportInputRef}
          type="file"
          accept={SETLIST_JSON_IMPORT_ACCEPT}
          onChange={(event) => { void handleImportSetlistMerge(event.target.files); }}
          style={{ display: 'none' }}
        />
        <SetlistsView
          headerVariant="bands"
          setlistId={activeBandSetlist.id}
          setlistName={activeBandSetlist.name}
          songs={setlistSongs}
          entries={setlistEntries}
          songNotes={activeBandSetlist.songNotes}
          allSongs={bandSongs}
          availableSongLists={bandSongLists}
          bandId={band.id}
          canDeleteOverride={canEditBand}
          canEdit={canEditBand}
          concertRoute={`/bands/${band.id}/setlists/${activeBandSetlist.id}/concert`}
          moreItems={canEditBand ? [{
            label: isImportingSetlist ? t('bandDetail.importingSetlist') : t('bandDetail.importSetlist'),
            icon: <Upload size={15} aria-hidden="true" />,
            onSelect: () => setlistImportInputRef.current?.click(),
            disabled: isImportingSetlist,
          }] : undefined}
          onRenameOverride={canEditBand ? async (name) => {
            const error = await renameBandSetlist(band.id, activeBandSetlist.id, name);
            if (error) {
              toast.error(error);
            }
          } : undefined}
          onDeleteOverride={canEditBand ? () => void handleDeleteBandSetlist() : undefined}
          onMoveSong={async (songId, beforeSongId) => {
            if (!canEditBand) return;
            const error = await moveSongInBandSetlist(band.id, activeBandSetlist.id, songId, beforeSongId);
            if (error) {
              toast.error(error);
            }
          }}
          onAddSong={async (songId) => {
            const error = await addSongToBandSetlist(band.id, activeBandSetlist.id, songId);
            if (error) {
              toast.error(error);
            }
          }}
          onAddSongs={async (songIds) => {
            const error = await addSongsToBandSetlist(band.id, activeBandSetlist.id, songIds);
            if (error) {
              toast.error(error);
            }
          }}
          onUpdateSongNote={async (songId, note) => {
            if (!canEditBand) return;
            const error = await updateSongNoteInBandSetlist(band.id, activeBandSetlist.id, songId, note);
            if (error) {
              toast.error(error);
            }
          }}
          onAddBreak={canEditBand ? async (afterId) => {
            const error = await addBreakToBandSetlist(band.id, activeBandSetlist.id, afterId, { minutes: 15 });
            if (error) toast.error(error);
          } : undefined}
          onUpdateBreak={canEditBand ? async (breakId, info) => {
            const error = await updateBreakInBandSetlist(band.id, activeBandSetlist.id, breakId, info);
            if (error) toast.error(error);
          } : undefined}
          onRemoveSong={async (songId) => {
            if (!canEditBand) return;
            const error = await removeSongFromBandSetlist(band.id, activeBandSetlist.id, songId);
            if (error) {
              toast.error(error);
            }
          }}
          autoStartRenameToken={
            autoRenameState?.kind === 'setlist' && autoRenameState.resourceId === activeBandSetlist.id
              ? autoRenameState.token
              : null
          }
        />
      </section>
    );
  }

  const createRider = async () => {
    if (!band) return;
    const result = await addBandInputList(band.id, t('layout.newRider'));
    if (result.error) {
      toast.error(result.error, { duration: 8000 });
      return;
    }
    if (result.riderId) {
      navigate(`/bands/${band.id}/riders/${result.riderId}`, {
        state: { autoRename: { kind: 'rider', resourceId: result.riderId, token: Date.now() } },
      });
    }
  };

  const createPressKit = async () => {
    if (!band) return;
    const result = await addBandPressKit(band.id, t('layout.newPressKit'));
    if (result.error) {
      toast.error(result.error, { duration: 8000 });
      return;
    }
    if (result.kitId) navigate(`/bands/${band.id}/press-kit/${result.kitId}`);
  };

  if (bandSection === 'riders') {
    return (
      <BandTechRiderPanel
        bandId={band.id}
        bandName={band.name}
        riders={bandInputLists}
        canEdit={canEditBand}
        onCreateNew={canEditBand ? () => void createRider() : undefined}
        initialRiderId={bandResourceId}
        autoStartRenameToken={
          autoRenameState?.kind === 'rider' && autoRenameState.resourceId === bandResourceId
            ? autoRenameState.token
            : null
        }
      />
    );
  }

  if (bandSection === 'press-kit' && activeBandPressKit) {
    return (
      <PressKitView
        bandId={band.id}
        bandName={band.name}
        kit={activeBandPressKit}
        canEdit={canEditBand}
        userId={user?.id ?? null}
        userEmail={user?.email ?? null}
        onDelete={() => { navigate(`/bands/${band.id}/press-kit`); }}
        onCreateNew={canEditBand ? () => void createPressKit() : undefined}
        onRename={canEditBand ? async (name) => {
          const error = await renameBandPressKit(band.id, activeBandPressKit.id, name);
          if (error) toast.error(error);
        } : undefined}
        onUpdateIcon={canEditBand ? async (icon) => {
          const error = await updateBandPressKitIcon(band.id, activeBandPressKit.id, icon);
          if (error) toast.error(error);
        } : undefined}
      />
    );
  }

  if (bandSection === 'trash') {
    return (
      <TrashView
        headerVariant="bands"
        title={t('bandDetail.trashTitle', { band: band.name })}
        emptyMessage={t('bandDetail.trashEmpty')}
        items={bandTrashItems}
        onRestore={canEditBand ? async (trashId) => {
          const error = await restoreBandTrashItem(band.id, trashId);
          await loadBandTrash();
          return error;
        } : undefined}
        onDeletePermanently={isOwner ? async (trashId) => {
          const error = await deleteBandTrashItemPermanently(band.id, trashId);
          await loadBandTrash();
          return error;
        } : undefined}
        onEmptyTrash={isOwner ? async () => {
          const error = await dataClient.bandTrash.empty(band.id);
          await loadBandTrash();
          return error;
        } : undefined}
      />
    );
  }

  const closeBandPicker = () => {
    setShowBandPicker(false);
    setBandPickerQuery('');
  };

  return (
    <section className="bands-page bands-page--library">
      <SongList
        songs={bandSongs}
        listName={band.name}
        listEntityLabel="band"
        headerMeta={t('bandDetail.memberCount', { count: band.memberIds.length })}
        headerVariant="bands"
        onRenameList={canEditBand ? (name) => void handleRenameBand(name) : undefined}
        primaryAction={(
          <Link
            to="/songs/new"
            state={{ addSongScope: { kind: 'band', bandId: band.id } }}
            className="btn btn--primary"
            title={t('layout.createSong')}
          >
            <Plus size={15} aria-hidden="true" />
            <span className="btn-label">{t('pageHeader.newSong')}</span>
          </Link>
        )}
        headerActions={(
          <>
            {canEditBand && (
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => setSongImportStage('start')}
                title={isImportingSongs ? t('bandDetail.importingSongs') : t('bandDetail.importSongsTitle')}
                aria-label={isImportingSongs ? t('bandDetail.importingSongs') : t('bandDetail.importSongsAria')}
                disabled={isImportingSongs}
              >
                <Upload size={15} aria-hidden="true" />
                <span className="btn-label">{t('pageHeader.import')}</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn--secondary btn--icon"
              onClick={() => navigate(isOwner ? `/bands/${band.id}/settings` : `/bands/${band.id}/members`)}
              title={t('bandDetail.settings')}
              aria-label={t('bandDetail.settings')}
            >
              <Settings size={15} aria-hidden="true" />
            </button>
          </>
        )}
        moreItems={canEditBand && allBandsSongs.length > 0 ? [{
          label: t('bandDetail.addFromOtherBand'),
          icon: <FolderInput size={15} aria-hidden="true" />,
          onSelect: () => setShowBandPicker(true),
        }] : undefined}
        onDeleteSong={handleDeleteSong}
        bandId={band.id}
      />

      {showBandPicker && (
        <div className="song-picker-overlay" role="dialog" aria-modal="true" aria-label={t('bandDetail.addFromOtherBand')}>
          <div className="song-picker-panel">
            <div className="song-picker-header">
              <h2>{t('bandDetail.addFromOtherBandHeading')}</h2>
              <button className="song-picker-close" onClick={closeBandPicker} aria-label={t('common.close')}>
                <X size={16} />
              </button>
            </div>
            <p className="song-picker-source-note">{t('bandDetail.otherBandsNote')}</p>
            <div className="song-picker-search-wrap">
              <Search size={15} className="song-picker-search-icon" />
              <input
                type="text"
                className="song-picker-search"
                value={bandPickerQuery}
                onChange={(e) => setBandPickerQuery(e.target.value)}
                placeholder={t('songList.pickerSearchPlaceholder')}
                autoFocus
              />
              <SearchClearButton value={bandPickerQuery} onClear={() => setBandPickerQuery('')} className="search-clear--picker" />
            </div>
            <div className="song-picker-results" role="list">
              {availableForImport.length === 0 ? (
                <p className="song-picker-empty">{t('songList.noSongsToAdd')}</p>
              ) : (
                availableForImport.map((song) => (
                  <div key={song.id} className="song-picker-item" role="listitem">
                    <div className="song-picker-item-main">
                      <span className="song-picker-song-title">{song.title}</span>
                      {song.artist && <span className="song-picker-song-artist">{song.artist}</span>}
                    </div>
                    <button
                      className="song-picker-add-btn"
                      onClick={() => void handleAddSong(song.id)}
                      title={t('songList.addSong', { title: song.title })}
                    >
                      <Plus size={14} /> {t('common.add')}
                    </button>
                  </div>
                ))
              )}
            </div>
            <div className="song-picker-footer">
              <button className="btn btn--primary" onClick={closeBandPicker}>{t('common.done')}</button>
            </div>
          </div>
        </div>
      )}

      {songImportStage && (
        <SongImportModal
          stage={songImportStage}
          accept={SONG_IMPORT_ACCEPT}
          review={songImportReview}
          summary={songImportSummary}
          busy={isImportingSongs}
          progress={songImportProgress}
          onFilesSelected={(files) => void handleImportSongs(files)}
          onImport={(actions) => void runSongImport(actions)}
          onClose={closeSongImport}
        />
      )}
    </section>
  );
}
