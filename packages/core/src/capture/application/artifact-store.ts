/**
 * Stores sanitized evidence content by its SHA-256.
 *
 * Contract:
 *
 * - `publish` stores the bytes once and returns their SHA-256 (64 lowercase
 *   hexadecimal digits) and size. The content is complete and durable before
 *   it resolves, so database rows may refer to it afterwards. Publishing the
 *   same bytes again stores nothing new, but marks the content as just
 *   published.
 * - `read` returns the bytes stored under a digest and fails when they are
 *   missing or no longer match it.
 * - `release` removes the content of the given digests that `isReferenced`
 *   says no record refers to, except content published so recently that a
 *   record may be about to refer to it. It never fails: content it could not
 *   remove is left for `sweep`.
 * - `sweep` removes every content no record refers to, whatever its age;
 *   call it only when nothing is being published, at start. It returns how
 *   many it removed.
 * - `usage` counts the stored contents and their bytes.
 */
export interface ArtifactStore {
  publish(bytes: Uint8Array): Promise<{ sha256: string; byteSize: number }>;
  read(sha256: string): Promise<Uint8Array>;
  release(
    sha256s: readonly string[],
    isReferenced: (sha256: string) => boolean,
  ): Promise<void>;
  sweep(isReferenced: (sha256: string) => boolean): Promise<number>;
  usage(): Promise<{ readonly files: number; readonly bytes: number }>;
}
