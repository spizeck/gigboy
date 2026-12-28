import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TabDisplay from './TabDisplay';
import { playTab } from '../lib/midiPlayer';

vi.mock('../lib/midiPlayer', () => ({
  playTab: vi.fn().mockResolvedValue(0),
  preloadSampler: vi.fn().mockResolvedValue(undefined),
  stopPlayback: vi.fn(),
}));

describe('TabDisplay', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('uses the sounding playback shift independently of the written fret shift', async () => {
    const tabLines = ['e|--0--|'];
    const { container } = render(<TabDisplay tabLines={tabLines} transpose={1} playbackTranspose={3} />);

    fireEvent.click(container.querySelector('.tab-play-btn')!);

    await waitFor(() => expect(playTab).toHaveBeenCalledWith(tabLines, 120, 3));
    expect(container.querySelector('.tab-content')?.textContent).toContain('1');
  });
});
