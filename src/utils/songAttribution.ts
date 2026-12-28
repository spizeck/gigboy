import type { TFunction } from 'i18next';
import type { Song } from '../types';
import { extractChordProMetadata } from './chordProMetadata';

/** Attribution kept in the ChordPro source and shown outside the performance chart. */
export function songAttributionLine(song: Song, t: TFunction, includeWriters = false): string {
  const metadata = extractChordProMetadata(song.chordpro);
  const parts: string[] = [];

  if (includeWriters) {
    // Song fields are authoritative once edited: do not resurrect cleared composer/lyricist
    // credits from the retained source. Combined writer aliases are handled separately below.
    const composer = song.composer;
    const lyricist = song.lyricist;
    if (composer) parts.push(t('songView.musicBy', { name: composer }));
    if (lyricist) parts.push(t('songView.lyricsBy', { name: lyricist }));
  }

  if (metadata.writer && metadata.writer !== song.composer && metadata.writer !== song.lyricist) parts.push(metadata.writer);
  if (metadata.arranger) parts.push(t('songView.arrangerCredit', { name: metadata.arranger }));
  if (metadata.album) parts.push(t('songView.albumCredit', { album: metadata.album }));
  if (metadata.year) parts.push(metadata.year);
  if (metadata.copyright) {
    const copyright = metadata.copyright.replace(/^copyright[:\s]+/i, '').trim();
    parts.push(/^(?:©|\(c\))/i.test(copyright)
      ? copyright
      : t('songView.copyrightCredit', { copyright }));
  }
  if (metadata.ccli) parts.push(t('songView.ccliCredit', { ccli: metadata.ccli }));

  return parts.join(' · ');
}
