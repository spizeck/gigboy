import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SongImportModal, { type SongImportReview } from './SongImportModal';
import type { Song } from '../types';

function review(): SongImportReview {
  const draft = { title: 'Duplicate Song', artist: 'Artist', chordpro: '[C]x', warnings: [] };
  return {
    bandId: 'band-1',
    items: [
      {
        key: '0',
        name: 'duplicate.cho',
        draft,
        action: 'skip',
        existing: { id: 'existing', title: 'Duplicate Song', artist: 'Artist', language: 'en', chordpro: '[G]old' } as Song,
      },
    ],
    setlistCount: 0,
    setlists: [],
    errors: [{ name: 'bad.cho', message: 'This file is empty.' }],
  };
}

describe('SongImportModal', () => {
  afterEach(cleanup);

  it('links verified free song resources from the import start step', () => {
    render(
      <SongImportModal
        stage="start"
        accept=".cho"
        review={null}
        summary={null}
        busy={false}
        progress={null}
        onFilesSelected={vi.fn()}
        onImport={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('link', { name: 'OzBcoz ChordPro Library' })).toHaveAttribute('href', 'https://ozbcoz.com/Songs/cp_index.php');
    expect(screen.getByRole('link', { name: 'Ukes4Fun' })).toHaveAttribute('href', 'https://ukes4fun.org.uk/songsheets/');
  });

  it('defaults library duplicates to skip and lets the user choose replace', () => {
    const onImport = vi.fn();
    render(
      <SongImportModal
        stage="review"
        accept=".cho"
        review={review()}
        summary={null}
        busy={false}
        progress={null}
        onFilesSelected={vi.fn()}
        onImport={onImport}
        onClose={vi.fn()}
      />,
    );

    const action = screen.getByLabelText('Import action for Duplicate Song');
    expect(action).toHaveValue('skip');
    expect(screen.getByText('Matches a song already in this band')).toBeTruthy();
    expect(screen.getByText(/bad\.cho/)).toBeTruthy();

    fireEvent.change(action, { target: { value: 'replace' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 song' }));
    expect(onImport).toHaveBeenCalledWith({ 0: 'replace' });
  });

  it('shows archive reading progress while busy', () => {
    render(
      <SongImportModal
        stage="start"
        accept=".cho"
        review={null}
        summary={null}
        busy
        progress={{ stage: 'reading', done: 25, total: 2500 }}
        onFilesSelected={vi.fn()}
        onImport={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('status').textContent).toBe('Reading files 25 of 2500…');
  });

  it('pages large review lists instead of rendering every row at once', () => {
    const largeReview: SongImportReview = {
      bandId: 'band-1',
      items: Array.from({ length: 101 }, (_, index) => ({
        key: String(index),
        name: `song-${index}.cho`,
        draft: { title: `Song ${index}`, chordpro: '[C]x', warnings: [] },
        action: 'add' as const,
      })),
      setlistCount: 0,
      setlists: [],
      errors: [],
    };
    render(
      <SongImportModal
        stage="review"
        accept=".cho"
        review={largeReview}
        summary={null}
        busy={false}
        progress={null}
        onFilesSelected={vi.fn()}
        onImport={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getAllByLabelText(/Import action for/)).toHaveLength(100);
    expect(screen.getByText('Page 1 of 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Page 2 of 2')).toBeTruthy();
    expect(screen.getByLabelText('Import action for Song 100')).toBeTruthy();
  });

  it('shows a structured summary with failures', () => {
    render(
      <SongImportModal
        stage="summary"
        accept=".cho"
        review={null}
        summary={{
          added: 2,
          replaced: 1,
          skipped: 3,
          setlistsImported: 1,
          attachmentsFailed: 1,
          failures: [{ name: 'broken.cho', message: 'No song' }],
        }}
        busy={false}
        progress={null}
        onFilesSelected={vi.fn()}
        onImport={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('2 songs added')).toBeTruthy();
    expect(screen.getByText('1 existing song replaced')).toBeTruthy();
    expect(screen.getByText('3 songs skipped')).toBeTruthy();
    expect(screen.getByText('1 setlist imported')).toBeTruthy();
    expect(screen.getByText(/broken\.cho/)).toBeTruthy();
  });
});
