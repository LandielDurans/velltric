import { redactSecrets } from "./sanitize.js";

/** Longest section selector, in UTF-16 units. */
export const sectionSelectorLength = 300;

/** Whether `text` holds a C0 control character or DEL. */
function hasControl(text: string): boolean {
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Whether `selector` can be asked for as a section: 1 to
 * `sectionSelectorLength` characters, not all whitespace, without control
 * characters. Whether it is valid CSS is for the browser to say.
 */
export function isSectionSelector(selector: unknown): selector is string {
  return (
    typeof selector === "string" &&
    selector.length <= sectionSelectorLength &&
    selector.trim().length > 0 &&
    !hasControl(selector)
  );
}

/**
 * A section selector as a job, a snapshot or a blueprint records it: the
 * caller's, with its secrets redacted, at most `sectionSelectorLength`
 * characters, never splitting a surrogate pair. The browser resolves the
 * selector as it was asked.
 */
export function recordedSection(selector: string): string {
  const recorded = redactSecrets(selector);
  if (recorded.length <= sectionSelectorLength) {
    return recorded;
  }
  const code = recorded.charCodeAt(sectionSelectorLength);
  return recorded.slice(
    0,
    code >= 0xdc00 && code <= 0xdfff
      ? sectionSelectorLength - 1
      : sectionSelectorLength,
  );
}
