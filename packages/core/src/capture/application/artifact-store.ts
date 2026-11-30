/**
 * Stores sanitized evidence content by its SHA-256.
 *
 * Contract:
 *
 * - `publish` stores the bytes once and returns their SHA-256 (64 lowercase
 *   hexadecimal digits) and size. The content is complete and durable before
 *   it resolves, so database rows may refer to it afterwards. Publishing the
 *   same bytes again stores nothing new.
 * - `read` returns the bytes stored under a digest and fails when they are
 *   missing or no longer match it.
 */
export interface ArtifactStore {
  publish(bytes: Uint8Array): Promise<{ sha256: string; byteSize: number }>;
  read(sha256: string): Promise<Uint8Array>;
}
