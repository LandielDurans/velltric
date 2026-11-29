import type { UrlParser, UrlParts } from "@velltric/core";

/**
 * `UrlParser` on the WHATWG `URL` class of Node.js. It never contacts the URL.
 * The core applies the reference URL rules to the parts it returns.
 */
export class WhatwgUrlParser implements UrlParser {
  parse(text: string): UrlParts | undefined {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return undefined;
    }

    // `search` and `hash` are empty for "?" and "#" alone, so look at the
    // serialized form to know whether they were given at all.
    const hashAt = url.href.indexOf("#");
    const beforeHash = hashAt === -1 ? url.href : url.href.slice(0, hashAt);

    return {
      scheme: url.protocol.replace(/:$/, ""),
      username: url.username,
      password: url.password,
      host: url.hostname,
      port: url.port,
      path: url.pathname,
      hasQuery: beforeHash.includes("?"),
      hasFragment: hashAt !== -1,
    };
  }
}
