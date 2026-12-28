import { describe, expect, it } from 'vitest';
import { reconcileWriterMetadata, stripExportedSongFieldMetadata } from './chordProMetadata';

describe('stripExportedSongFieldMetadata', () => {
  it('removes field-backed source metadata while preserving attribution and chart content', () => {
    const stripped = stripExportedSongFieldMetadata([
      '{title: Old title}',
      '{t: Older title}',
      '{meta: key D}',
      '{writer: Old Writer}',
      '{copyright: © 2026 Example}',
      '[C]Lyric',
    ].join('\n'));

    expect(stripped).not.toContain('Old title');
    expect(stripped).not.toContain('Older title');
    expect(stripped).not.toContain('meta: key');
    expect(stripped).toContain('{writer: Old Writer}');
    expect(stripped).toContain('{copyright: © 2026 Example}');
    expect(stripped).toContain('[C]Lyric');
  });

  it('preserves a distinct subtitle but removes one that exactly duplicates artist', () => {
    expect(stripExportedSongFieldMetadata('{subtitle: Original Subtitle}', { artist: 'Artist' }))
      .toBe('{subtitle: Original Subtitle}');
    expect(stripExportedSongFieldMetadata('{subtitle: Artist}\n[C]Lyric', { artist: 'Artist' }))
      .toBe('[C]Lyric');
  });

  it('removes a writer directive only when it duplicates current writer fields', () => {
    expect(stripExportedSongFieldMetadata('{writer: Writer}', { composer: 'Writer', lyricist: 'Writer' })).toBe('');
    expect(stripExportedSongFieldMetadata('{writer: Source Writer}', {})).toBe('{writer: Source Writer}');
    expect(stripExportedSongFieldMetadata('{writer: Writer}', { composer: 'Writer', lyricist: 'Other' })).toBe('{writer: Writer}');
  });

  it('preserves a distinct combined writer credit when separate writer fields change', () => {
    const reconciled = reconcileWriterMetadata(
      '{writer: Combined Writer}\n{composer: Old Composer}\n[C]Hello',
      { composer: 'New Composer', lyricist: 'Existing Lyricist' },
      { composer: 'Old Composer', lyricist: 'Existing Lyricist' },
    );
    expect(reconciled).toContain('{writer: Combined Writer}');
    expect(reconciled).toContain('{composer: New Composer}');
    expect(reconciled).not.toContain('Old Composer');
  });

});


describe('reconcileWriterMetadata', () => {
  it('preserves exact writer source metadata when it already matches the fields', () => {
    const source = '{writer: Shared Writer}\n[C]Hello';
    expect(reconcileWriterMetadata(source, { composer: 'Shared Writer', lyricist: 'Shared Writer' })).toBe(source);
  });

  it('replaces writer metadata when writer fields are edited or cleared', () => {
    expect(reconcileWriterMetadata('{writer: Old Writer}\n[C]Hello', { composer: 'New Composer' }, { composer: 'Old Writer', lyricist: 'Old Writer' }))
      .toBe('{composer: New Composer}\n[C]Hello');
    expect(reconcileWriterMetadata('{writer: Old Writer}\n[C]Hello', {}, { composer: 'Old Writer', lyricist: 'Old Writer' })).toBe('[C]Hello');
  });
});
