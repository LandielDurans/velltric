import { maximumReferenceUrlLength, type UrlParts } from "./reference-url.js";
import { WorkspaceValidationError } from "./workspace-validation-error.js";

const defaultPorts: ReadonlyMap<string, string> = new Map([
  ["http", "80"],
  ["https", "443"],
]);

// Grant text: scheme, `//`, an authority without whitespace or backslash, and
// at most a single slash after it.
const originTextPattern = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#\\\s]+\/?$/;
// A dot right before the port or the end of the authority.
const trailingDotPattern = /\.(?::[0-9]*)?\/?$/;

function rejected(): WorkspaceValidationError {
  return new WorkspaceValidationError(
    "invalid_scope_origin",
    "A scope origin must be an http or https origin with a host, without credentials, path, query string, fragment or trailing dot in the host.",
  );
}

/**
 * The exact origin a grant authorizes: scheme, host and port, normalized like
 * reference URLs (lowercase, default port removed). There are no wildcards.
 */
export class ScopeOrigin {
  readonly #scheme: string;
  readonly #host: string;
  readonly #port: string;

  private constructor(scheme: string, host: string, port: string) {
    this.#scheme = scheme;
    this.#host = host;
    this.#port = port;
  }

  /**
   * Builds the origin of a grant from its text and parsed parts. The text must
   * be an origin: its path may only be `/`, with no credentials, query string,
   * fragment, or trailing dot in the host.
   */
  static from(text: string, parts: UrlParts | undefined): ScopeOrigin {
    // The text itself is checked too, because the URL parser normalizes away
    // forms such as `/x/..`, surrounding spaces, or a dot after an IPv4 host.
    if (
      text.length > maximumReferenceUrlLength ||
      parts === undefined ||
      !originTextPattern.test(text) ||
      trailingDotPattern.test(text)
    ) {
      throw rejected();
    }

    const origin = ScopeOrigin.ofUrl(parts);

    if (
      origin === undefined ||
      parts.path !== "/" ||
      parts.hasQuery ||
      parts.hasFragment ||
      origin.host.endsWith(".")
    ) {
      throw rejected();
    }

    return origin;
  }

  /**
   * The origin of any URL, or `undefined` when it is not an http or https URL
   * with a host and without credentials. Path, query and fragment are ignored.
   */
  static ofUrl(parts: UrlParts): ScopeOrigin | undefined {
    const scheme = parts.scheme.toLowerCase();
    const host = parts.host.toLowerCase();
    const defaultPort = defaultPorts.get(scheme);

    if (
      defaultPort === undefined ||
      host.length === 0 ||
      parts.username.length > 0 ||
      parts.password.length > 0
    ) {
      return undefined;
    }

    return new ScopeOrigin(
      scheme,
      host,
      parts.port === defaultPort ? "" : parts.port,
    );
  }

  get host(): string {
    return this.#host;
  }

  get value(): string {
    return `${this.#scheme}://${this.#host}${this.#port === "" ? "" : `:${this.#port}`}`;
  }

  equals(other: ScopeOrigin): boolean {
    return this.value === other.value;
  }
}
