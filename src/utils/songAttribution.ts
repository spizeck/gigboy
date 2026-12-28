import type { TFunction } from 'i18next';
import type { Song } from '../types';
import { extractChordProMetadata } from './chordProMetadata';

/** Attribution kept in the ChordPro source and shown outside the performance chart. */
export function songAttributionLine(song: Song, t: TFunction, includeWriters = false): string {
  const metadata = extractChordProMetadata(song.chordpro);
  const parts: string[] = [];

  if (includeWriters) {
    // Writer aliases are a combined credit, not evidence for either separate role when that
    // role is blank. Fall back only to distinct canonical composer/lyricist metadata here.
    const composer = song.composer ?? (metadata.composer === metadata.writer ? undefined : metadata.composer);
    const lyricist = song.lyricist ?? (metadata.lyricist === metadata.writer ? undefined : metadata.lyricist);
    if (composer) parts.push(t('songView.musicBy', { name: composer }));
    if (lyricist) parts.push(t('songView.lyricsBy', { name: lyricist }));
  }

  const writerMatchesBothFields = Boolean(
    metadata.writer
    && metadata.writer === song.composer
    && metadata.writer === song.lyricist,
  );
  if (metadata.writer && !writerMatchesBothFields) {
    parts.push(metadata.writer);
  }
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
