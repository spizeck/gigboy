export interface ChordProMetadata {
  title?: string;
  subtitle?: string;
  artist?: string;
  composer?: string;
  lyricist?: string;
  /** Combined writer/author credit, when the source uses that instead of separate roles. */
  writer?: string;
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
    target.writer ||= value;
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
  let explicitComposer: string | undefined;
  let explicitLyricist: string | undefined;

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
    if (name === 'composer' && value) explicitComposer ||= value;
    if (name === 'lyricist' && value) explicitLyricist ||= value;
    assignTextMetadata(metadata, name, value);

    if (name === 'capo' && metadata.capo === undefined) {
      const capo = Number.parseInt(value, 10);
      if (Number.isFinite(capo)) metadata.capo = capo;
    } else if (name === 'tempo' && metadata.tempo === undefined) {
      const tempo = Number.parseInt(value, 10);
      if (Number.isFinite(tempo)) metadata.tempo = tempo;
    }
  }

  // Combined writer/author credits are fallbacks; explicit role directives win regardless of order.
  if (explicitComposer) metadata.composer = explicitComposer;
  if (explicitLyricist) metadata.lyricist = explicitLyricist;

  return metadata;
}

const EXPORTED_SONG_FIELD_DIRECTIVES = new Set([
  'title', 'subtitle', 'artist', 'composer', 'lyricist', 'key', 'capo', 'tempo', 'time',
]);

const WRITER_DIRECTIVES = new Set(['songwriter', 'writer', 'writers', 'author']);

function canonicalMetadataDirective(name: string, value: string): { name: string; value: string } {
  if (name !== 'meta') return { name: ALIASES[name] ?? name, value };
  const metaMatch = value.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(.*)$/);
  const metaName = metaMatch?.[1]?.toLowerCase();
  return metaName
    ? { name: ALIASES[metaName] ?? metaName, value: (metaMatch?.[2] ?? '').trim() }
    : { name, value };
}


/**
 * Rewrites writer metadata only after an editor intentionally changes the writer fields.
 * Exact existing metadata is left untouched so imports retain their original source text.
 */
export function reconcileWriterMetadata(
  text: string,
  currentFields: { composer?: string; lyricist?: string },
  previousFields: { composer?: string; lyricist?: string } = {},
): string {
  const retainedLines: string[] = [];
  let hasComposer = false;
  let hasLyricist = false;

  for (const line of text.split('\n')) {
    const match = line.match(DIRECTIVE_RE);
    if (!match) {
      retainedLines.push(line);
      continue;
    }

    const directive = canonicalMetadataDirective(match[1].trim().toLowerCase(), (match[2] ?? '').trim());
    if (directive.name === 'composer' || directive.name === 'lyricist') {
      const currentValue = currentFields[directive.name];
      if (directive.value === currentValue) {
        if (directive.name === 'composer') hasComposer = true;
        else hasLyricist = true;
        retainedLines.push(line);
      }
      continue;
    }

    if (WRITER_DIRECTIVES.has(directive.name)) {
      const satisfiesBoth = Boolean(
        directive.value
        && directive.value === currentFields.composer
        && directive.value === currentFields.lyricist,
      );
      if (satisfiesBoth) {
        hasComposer = true;
        hasLyricist = true;
        retainedLines.push(line);
        continue;
      }
      const representedPreviousCredit = directive.value === previousFields.composer
        || directive.value === previousFields.lyricist;
      if (!representedPreviousCredit) retainedLines.push(line);
      continue;
    }

    retainedLines.push(line);
  }

  const directives = [
    currentFields.composer && !hasComposer ? `{composer: ${currentFields.composer}}` : '',
    currentFields.lyricist && !hasLyricist ? `{lyricist: ${currentFields.lyricist}}` : '',
  ].filter(Boolean);

  return [...directives, ...retainedLines].join('\n').trim();
}

/** Removes directives whose values are authoritatively re-exported from Song fields. */
export function stripExportedSongFieldMetadata(
  text: string,
  currentFields: { artist?: string; composer?: string; lyricist?: string } = {},
): string {
  return text
    .split('\n')
    .filter((line) => {
      const match = line.match(DIRECTIVE_RE);
      if (!match) return true;
      const directive = canonicalMetadataDirective(match[1].trim().toLowerCase(), (match[2] ?? '').trim());
      // Subtitle can carry distinct source metadata. Remove it only when it exactly duplicates
      // the authoritative artist field; otherwise dropping it would lose chart information.
      if (directive.name === 'subtitle') {
        return !(currentFields.artist && directive.value === currentFields.artist);
      }
      if (WRITER_DIRECTIVES.has(directive.name)) {
        return !(directive.value === currentFields.composer && directive.value === currentFields.lyricist);
      }
      return !EXPORTED_SONG_FIELD_DIRECTIVES.has(directive.name);
    })
    .join('\n')
    .trim();
}
