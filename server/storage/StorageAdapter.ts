/**
 * Backend-agnostic file storage interface for song attachments. Local filesystem,
 * Supabase Storage and Neon Object Storage implementations are selected through
 * `server/storage/index.ts`.
 */
export interface StorageAdapter {
  save(key: string, data: Buffer, contentType: string): Promise<void>;
  stat(key: string): Promise<{ contentType: string; sizeBytes: number } | null>;
  /**
   * Reads a stored object. Pass `range` (inclusive byte offsets) to stream only that
   * slice — used to answer HTTP Range requests so `<audio>`/`<video>` playback can seek
   * (Safari refuses to play media served without range support).
   */
  read(
    key: string,
    range?: { start: number; end: number },
  ): Promise<{ stream: NodeJS.ReadableStream; contentType: string; sizeBytes: number } | null>;
  delete(key: string): Promise<void>;
}
