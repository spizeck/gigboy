export interface ChordProMetadata {
  title?: string;
  subtitle?: string;
  artist?: string;
  composer?: string;
  lyricist?: string;
  arranger?: string;
  album?: string;
  copyright?: string;
  ccli?: string;
  year?: string;
  key?: string;
  capo?: number;
  tempo?: number;
  duration?: string;
  time?: string;
}

const DIRECTIVE_RE = /^\s*\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*|\s+)?([^}]*)\}\s*$/;

const ALIASES: Record<string, string> = {
  t: 'title',
  st: 'subtitle',
  k: 'key',
};

const TEXT_METADATA = new Set([
  'title',
  'subtitle',
  'artist',
  'composer',
  'lyricist',
  'arranger',
  'album',
  'copyright',
  'year',
  'key',
  'duration',
  'time',
]);

function assignTextMetadata(target: ChordProMetadata, name: string, value: string): void {
  if (!value) return;
  if (TEXT_METADATA.has(name)) {
    (target as unknown as Record<string, string>)[name] ||= value;
    return;
  }
  if (name === 'songwriter' || name === 'writer' || name === 'writers' || name === 'author') {
    target.composer ||= value;
    target.lyricist ||= value;
    return;
  }
  if (name === 'ccli' || name === 'ccli_song' || name === 'ccli_song_number' || name === 'ccli_number') {
    target.ccli ||= value.replace(/^ccli\s+(?:song\s*)?#?\s*/i, '').trim() || value;
  }
}

/** Reads standard ChordPro metadata directives without disturbing the chart source. */
export function extractChordProMetadata(text: string): ChordProMetadata {
  const metadata: ChordProMetadata = {};

  for (const line of text.split('\n')) {
    const match = line.match(DIRECTIVE_RE);
    if (!match) continue;
    let name = match[1].trim().toLowerCase();
    let value = (match[2] ?? '').trim();

    if (name === 'meta') {
      const metaMatch = value.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+(.+)$/);
      if (!metaMatch) continue;
      name = metaMatch[1].trim().toLowerCase();
      value = metaMatch[2].trim();
    }

    name = ALIASES[name] ?? name;
    assignTextMetadata(metadata, name, value);

    if (name === 'capo' && metadata.capo === undefined) {
      const capo = Number.parseInt(value, 10);
      if (Number.isFinite(capo)) metadata.capo = capo;
    } else if (name === 'tempo' && metadata.tempo === undefined) {
      const tempo = Number.parseInt(value, 10);
      if (Number.isFinite(tempo)) metadata.tempo = tempo;
    }
  }

  return metadata;
}
