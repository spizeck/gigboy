/**
 * Per-user app preferences, saved on the account so they follow the user across devices.
 * The server validates the same keys (server/lib/userPreferences.ts).
 */
export type DownbeatColor = 'amber' | 'red' | 'green' | 'blue' | 'purple' | 'accent';
/** Which instrument/view a member uses; 'none' = chords aren't tappable. */
export type ChordDiagramChoice = 'guitar' | 'ukulele' | 'piano' | 'vocals' | 'none';
/** Coarse song presentation shared by the song page and concert mode. */
export type SongViewChoice = 'guitar' | 'piano' | 'vocals';
/** How chord names are written: letters (C D E) or solfège (Do Re Mi). */
export type ChordNameChoice = 'anglo' | 'spanish';

export interface UserPreferences {
  /** The member's instrument/view choice. Default guitar. */
  chordDiagramInstrument?: ChordDiagramChoice;
  /** Letter or solfège chord names, on the song page and in concert mode. Default letters. */
  chordNotation?: ChordNameChoice;
  /** Colour of beat one in the concert-mode beat flash. 'accent' = same as the other beats. */
  concertDownbeatColor?: DownbeatColor;
  /** Whether tapping the chart turns pages in concert mode's page mode. Default on. */
  concertTapToNavigate?: boolean;
  /** Whether concert mode shows the Previous / Next buttons at the bottom. Default on. */
  concertShowNavButtons?: boolean;
}

export const DEFAULT_CHORD_DIAGRAM: ChordDiagramChoice = 'guitar';

/** Labels: profile.prefs.diagram.<value>. */
export const CHORD_DIAGRAM_OPTIONS: { value: ChordDiagramChoice }[] = [
  { value: 'guitar' },
  { value: 'ukulele' },
  { value: 'piano' },
  { value: 'vocals' },
  { value: 'none' },
];

/** The label is the notation itself; the description is profile.prefs.chordNames.<value>. */
export const CHORD_NAME_OPTIONS: { value: ChordNameChoice; label: string }[] = [
  { value: 'anglo', label: 'C D E' },
  { value: 'spanish', label: 'Do Re Mi' },
];

/** How to write chord names for these preferences. */
export function chordNotationPreference(prefs: UserPreferences | undefined): ChordNameChoice {
  return prefs?.chordNotation ?? 'anglo';
}

/** The chord diagram instrument to show, or null when chords are not tappable. */
export function chordDiagramInstrument(
  prefs: UserPreferences | undefined,
): Exclude<ChordDiagramChoice, 'none' | 'vocals'> | null {
  const choice = prefs?.chordDiagramInstrument ?? DEFAULT_CHORD_DIAGRAM;
  return choice === 'none' || choice === 'vocals' ? null : choice;
}

/** The member's preferred song presentation. Ukulele and None keep the standard chart. */
export function songViewInstrument(prefs: UserPreferences | undefined): SongViewChoice {
  const choice = prefs?.chordDiagramInstrument ?? DEFAULT_CHORD_DIAGRAM;
  if (choice === 'piano') return 'piano';
  if (choice === 'vocals') return 'vocals';
  return 'guitar';
}

export const DEFAULT_DOWNBEAT_COLOR: DownbeatColor = 'amber';

/** Labels: profile.prefs.colors.<value>. */
export const DOWNBEAT_COLOR_OPTIONS: { value: DownbeatColor; css: string }[] = [
  { value: 'amber', css: '#f5a524' },
  { value: 'red', css: '#ef4444' },
  { value: 'green', css: '#22c55e' },
  { value: 'blue', css: '#3b82f6' },
  { value: 'purple', css: '#a855f7' },
  { value: 'accent', css: 'var(--accent)' },
];

export function downbeatColorCss(color: DownbeatColor | undefined): string {
  const option = DOWNBEAT_COLOR_OPTIONS.find((o) => o.value === (color ?? DEFAULT_DOWNBEAT_COLOR));
  return option?.css ?? DOWNBEAT_COLOR_OPTIONS[0].css;
}
