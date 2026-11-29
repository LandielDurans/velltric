/**
 * Canonical lowercase textual form of a UUID version 7 (RFC 9562), with the
 * RFC 9562 variant. Accepting lowercase only is a project rule; the RFC allows
 * any letter case. Shared by every Workspace identifier.
 */
const canonicalUuidV7Pattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isCanonicalUuidV7(value: string): boolean {
  return canonicalUuidV7Pattern.test(value);
}
