type Named = { title: string; artist?: string | null };

const normalize = (value: string | null | undefined) => (value ?? '').trim().toLowerCase();

/** Stable lookup key for the normalized title/artist identity used by `isSameSong`. */
export function sameSongKey(song: Named): string {
  const title = normalize(song.title);
  return `${title.length}:${title}\n${normalize(song.artist)}`;
}

/** The same song by title and artist: how songs are recognised across bands and in imported files. */
export function isSameSong(a: Named, b: Named): boolean {
  return sameSongKey(a) === sameSongKey(b);
}
