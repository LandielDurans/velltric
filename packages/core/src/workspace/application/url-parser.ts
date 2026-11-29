import type { UrlParts } from "../domain/reference-url.js";

/**
 * Splits URL text into parts. The core has no URL API, so an adapter parses.
 *
 * Contract:
 *
 * - Returns `undefined` when the text is not an absolute URL.
 * - Never contacts the URL.
 * - Never throws for any text.
 */
export interface UrlParser {
  parse(text: string): UrlParts | undefined;
}
