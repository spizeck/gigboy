import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ChordDiagram from './ChordDiagram';

afterEach(cleanup);

function renderPiano(chord: string) {
  render(
    <ChordDiagram chord={chord} instrument="piano" anchorRect={new DOMRect(0, 0, 10, 10)} onClose={() => {}} />,
  );
}

function activeKeys(selector = '.piano-key--active') {
  return [...document.querySelectorAll(selector)];
}

describe('ChordDiagram piano keyboard', () => {
  it('shows a beginner two-hand major triad with note names and fingering', () => {
    renderPiano('C');

    expect(screen.getByRole('img', { name: 'Piano chord diagram for C' })).toBeTruthy();
    expect(activeKeys('.piano-key--active.piano-key--left')).toHaveLength(1);
    expect(activeKeys('.piano-key--active.piano-key--right')).toHaveLength(3);
    expect(document.body.textContent).toContain('Left hand');
    expect(document.body.textContent).toContain('Right hand');
    expect([...document.querySelectorAll('.piano-finger--right text')].map((el) => el.textContent)).toEqual(['1', '3', '5']);
  });

  it('uses the slash-bass note in the left hand', () => {
    renderPiano('C/G');
    const summary = document.querySelector('.piano-hand-summary');
    expect(summary?.textContent).toContain('G');
    expect(activeKeys()).toHaveLength(4);
  });

  it('shows inversion shapes only after the advanced inversion toggle is enabled', () => {
    renderPiano('C7');
    expect(activeKeys()).toHaveLength(5);

    fireEvent.click(screen.getByLabelText('Inverted chords'));
    fireEvent.click(screen.getByRole('button', { name: '2nd inv' }));

    expect(activeKeys()).toHaveLength(4);
    expect(activeKeys('.piano-key--active.piano-key--left')).toHaveLength(0);
  });

  it('uses the chord third as the first-inversion bass for compact added-ninth chords', () => {
    renderPiano('Cadd9');
    fireEvent.click(screen.getByLabelText('Inverted chords'));
    fireEvent.click(screen.getByRole('button', { name: '1st inv' }));

    const positions = activeKeys().map((key) => ({
      x: Number(key.getAttribute('x') ?? 0),
      name: key.closest('g')?.querySelector('.piano-key-label')?.textContent,
    }));
    const lowest = positions.reduce((best, key) => (key.x < best.x ? key : best));
    expect(lowest.name).toBe('E');
  });

  it('fails closed for parenthesized alterations instead of drawing guessed notes', () => {
    renderPiano('C7(b9)');
    expect(screen.getByText('C7(b9) is an advanced chord, so no simple beginner diagram is shown.')).toBeTruthy();
    expect(activeKeys()).toHaveLength(0);
  });
});
