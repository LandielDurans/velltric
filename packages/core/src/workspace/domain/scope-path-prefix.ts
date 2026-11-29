import { WorkspaceValidationError } from "./workspace-validation-error.js";

const maximumLength = 1024;
// RFC 3986 path characters, with percent-encoding as two hexadecimal digits.
const pathPattern = /^\/(?:[A-Za-z0-9\-._~!$&'()*+,;=:@/]|%[0-9A-Fa-f]{2})*$/;

/**
 * Whether a path segment could mean something else to a server than to the
 * URL parser: an encoded slash or backslash, a raw backslash, or a dot or
 * dot-dot segment hidden behind percent-encoding or a `;` parameter, which
 * some servers treat as `..` (Tomcat, Spring).
 */
function isAmbiguousSegment(segment: string): boolean {
  const lower = segment.toLowerCase();

  if (lower.includes("%2f") || lower.includes("%5c") || lower.includes("\\")) {
    return true;
  }

  const name = (lower.split(";")[0] ?? "").replaceAll("%2e", ".");
  return name === "." || name === "..";
}

/**
 * The path prefix a grant covers, matched on segment boundaries: `/app`
 * covers `/app` and `/app/x`, but not `/apples`. The root `/` covers every
 * path. A trailing slash is removed, except for the root.
 *
 * The prefix is compared with the path as the URL parser serializes it, so
 * percent-encoding must match exactly; a mismatch denies.
 */
export class ScopePathPrefix {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  static readonly root = new ScopePathPrefix("/");

  static from(text: string): ScopePathPrefix {
    const segments = text.split("/").slice(1);

    if (
      text.length > maximumLength ||
      !pathPattern.test(text) ||
      text.includes("//") ||
      segments.some(isAmbiguousSegment)
    ) {
      throw new WorkspaceValidationError(
        "invalid_scope_path_prefix",
        "A scope path prefix must start with a slash and contain only URL path characters, without empty, dot or dot-dot segments, encoded slashes or backslashes.",
      );
    }

    return new ScopePathPrefix(
      text.length > 1 && text.endsWith("/") ? text.slice(0, -1) : text,
    );
  }

  get value(): string {
    return this.#value;
  }

  /**
   * Whether the prefix covers `path`. Below a prefix other than the root, a
   * path with an ambiguous segment is never covered, so that no server can
   * read it as a path outside the prefix.
   */
  covers(path: string): boolean {
    if (this.#value === "/") {
      return true;
    }

    if (path.split("/").some(isAmbiguousSegment)) {
      return false;
    }

    return path === this.#value || path.startsWith(`${this.#value}/`);
  }

  equals(other: ScopePathPrefix): boolean {
    return this.#value === other.#value;
  }
}
