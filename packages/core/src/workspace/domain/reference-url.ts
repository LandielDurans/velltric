import { WorkspaceValidationError } from "./workspace-validation-error.js";

/**
 * Parts of a URL as an adapter parsed them. The core has no URL API, so text
 * is parsed outside the domain (see `UrlParser`) and the rules below apply to
 * the parts.
 */
export interface UrlParts {
  /** Scheme without the trailing colon, for example `https`. */
  readonly scheme: string;
  readonly username: string;
  readonly password: string;
  /** Host name; IPv6 addresses keep their brackets. */
  readonly host: string;
  /** Port as text, or an empty string when none is given. */
  readonly port: string;
  /** Path, starting with `/`. */
  readonly path: string;
  /** Whether the text has a query string, even an empty one. */
  readonly hasQuery: boolean;
  /** Whether the text has a fragment, even an empty one. */
  readonly hasFragment: boolean;
}

/** Longest URL text accepted, in characters. */
export const maximumReferenceUrlLength = 2048;

// A Map, not an object literal: a lookup must never reach inherited keys such
// as "constructor".
const defaultPorts: ReadonlyMap<string, string> = new Map([
  ["http", "80"],
  ["https", "443"],
]);

function rejected(): WorkspaceValidationError {
  return new WorkspaceValidationError(
    "invalid_reference_url",
    "A reference URL must be an absolute http or https URL with a host, without credentials, query string or fragment, and at most 2048 characters long.",
  );
}

/**
 * Entry URL of a reference, in normalized form: scheme and host in lowercase,
 * default port removed, path kept. Absolute `http` or `https` only, with a
 * host and no user name, password, query string or fragment.
 *
 * A URL is a mutable attribute, never an identity. A rejected URL is never
 * echoed in the error message.
 */
export class ReferenceUrl {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  /**
   * Builds the URL from the text the user gave and the parts an adapter
   * parsed from it; `parts` is `undefined` when the text is not a URL.
   */
  static from(text: string, parts: UrlParts | undefined): ReferenceUrl {
    if (text.length > maximumReferenceUrlLength || parts === undefined) {
      throw rejected();
    }

    const scheme = parts.scheme.toLowerCase();
    const host = parts.host.toLowerCase();
    const defaultPort = defaultPorts.get(scheme);

    if (
      defaultPort === undefined ||
      host.length === 0 ||
      parts.username.length > 0 ||
      parts.password.length > 0 ||
      parts.hasQuery ||
      parts.hasFragment ||
      !parts.path.startsWith("/")
    ) {
      throw rejected();
    }

    const port =
      parts.port === "" || parts.port === defaultPort ? "" : `:${parts.port}`;
    const value = `${scheme}://${host}${port}${parts.path}`;

    if (value.length > maximumReferenceUrlLength) {
      throw rejected();
    }

    return new ReferenceUrl(value);
  }

  get value(): string {
    return this.#value;
  }

  equals(other: ReferenceUrl): boolean {
    return this.#value === other.#value;
  }
}
