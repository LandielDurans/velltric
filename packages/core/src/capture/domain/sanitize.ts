/**
 * Sanitization of captured page content (ADR-012). Page content is untrusted:
 * it may carry secrets meant for no one, or markup meant to mislead whoever
 * reads it later. These functions remove what a page could hide secrets in
 * and rebuild HTML from structured nodes, so nothing the page wrote reaches
 * the output unescaped.
 *
 * The redaction of secrets in text is a heuristic: it removes e-mail
 * addresses, JSON Web Tokens and long token-like strings, not every secret.
 */

/** A node of a captured document, as the browser adapter reports it. */
export type DomNode =
  | { readonly kind: "document"; readonly children: readonly DomNode[] }
  | { readonly kind: "doctype" }
  | {
      readonly kind: "element";
      /** As the browser reports it: uppercase for HTML, any case for SVG. */
      readonly name: string;
      readonly attributes: readonly (readonly [string, string])[];
      readonly children: readonly DomNode[];
    }
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "comment" };

const nbsp = String.fromCharCode(0xa0);

/** How many characters at the start of a text are spaces or control characters. */
function leadingControls(text: string): number {
  let count = 0;
  while (count < text.length && text.charCodeAt(count) <= 0x20) {
    count += 1;
  }
  return count;
}

/** Replaces a URL the sanitizer does not keep. */
export const redactedUrl = "[redacted-url]";

/** Replaces a secret found in text. */
export const redacted = "[redacted]";

/**
 * Replaces e-mail addresses, JSON Web Tokens, runs of at least 32
 * hexadecimal digits, and runs of at least 32 base64 or base64url characters
 * that mix digits, uppercase and lowercase letters, with `[redacted]`. Words
 * and lowercase slugs are kept.
 */
export function redactSecrets(text: string): string {
  return redactRuns(redactEmails(redactJwts(text)));
}

// Every step below is linear in the text: the page is untrusted, and a
// pattern that backtracks could be made to run for hours.

const isTokenCharacter = (code: number) =>
  (code >= 48 && code <= 57) ||
  (code >= 65 && code <= 90) ||
  (code >= 97 && code <= 122) ||
  code === 45 ||
  code === 95;

/** JSON Web Tokens: `eyJ` followed by three dot-separated segments. */
function redactJwts(text: string): string {
  let output = "";
  let copied = 0;
  let start = text.indexOf("eyJ");

  while (start !== -1) {
    let end = start;
    let dots = 0;
    while (
      end < text.length &&
      (isTokenCharacter(text.charCodeAt(end)) || text.charCodeAt(end) === 46)
    ) {
      dots += text.charCodeAt(end) === 46 ? 1 : 0;
      end += 1;
    }
    const segments = text.slice(start, end).split(".");
    if (dots >= 2 && (segments[0] ?? "") !== "" && (segments[1] ?? "") !== "") {
      output += text.slice(copied, start) + redacted;
      copied = end;
    }
    start = text.indexOf("eyJ", Math.max(end, start + 1));
  }

  return output + text.slice(copied);
}

const isLocalCharacter = (code: number) =>
  isTokenCharacter(code) || code === 46 || code === 37 || code === 43;
const isDomainCharacter = (code: number) =>
  isTokenCharacter(code) || code === 46;

/** E-mail addresses, found from each `@` within the lengths they allow. */
function redactEmails(text: string): string {
  let output = "";
  let copied = 0;
  let at = text.indexOf("@");

  while (at !== -1) {
    let start = at;
    while (
      start > copied &&
      at - start < 64 &&
      isLocalCharacter(text.charCodeAt(start - 1))
    ) {
      start -= 1;
    }
    let end = at + 1;
    while (
      end < text.length &&
      end - at <= 253 &&
      isDomainCharacter(text.charCodeAt(end))
    ) {
      end += 1;
    }
    const domain = text.slice(at + 1, end).replace(/[.-]+$/, "");
    if (
      start < at &&
      /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(domain) &&
      /\.[A-Za-z]{2,}$/.test(domain)
    ) {
      output += text.slice(copied, start) + redacted;
      copied = at + 1 + domain.length;
    }
    at = text.indexOf("@", Math.max(at + 1, copied));
  }

  return output + text.slice(copied);
}

const isRunCharacter = (code: number) =>
  isTokenCharacter(code) || code === 43 || code === 47 || code === 61;
const isHexCharacter = (code: number) =>
  (code >= 48 && code <= 57) ||
  (code >= 65 && code <= 70) ||
  (code >= 97 && code <= 102);

/**
 * Long token-like runs (base64 or base64url characters) that mix digits,
 * uppercase and lowercase letters, and long hexadecimal runs inside any
 * other run. A scan, not a pattern: huge runs would overflow a regular
 * expression's stack.
 */
function redactRuns(text: string): string {
  let output = "";
  let copied = 0;
  let position = 0;

  while (position < text.length) {
    if (!isRunCharacter(text.charCodeAt(position))) {
      position += 1;
      continue;
    }

    const start = position;
    let digit = false;
    let upper = false;
    let lower = false;
    while (
      position < text.length &&
      isRunCharacter(text.charCodeAt(position))
    ) {
      const code = text.charCodeAt(position);
      digit ||= code >= 48 && code <= 57;
      upper ||= code >= 65 && code <= 90;
      lower ||= code >= 97 && code <= 122;
      position += 1;
    }

    if (position - start < 32) {
      continue;
    }

    output += text.slice(copied, start);
    copied = position;
    output +=
      digit && upper && lower
        ? redacted
        : redactHexRuns(text.slice(start, position));
  }

  return output + text.slice(copied);
}

/** Runs of at least 32 hexadecimal digits within a run. */
function redactHexRuns(run: string): string {
  let output = "";
  let copied = 0;
  let position = 0;

  while (position < run.length) {
    if (!isHexCharacter(run.charCodeAt(position))) {
      position += 1;
      continue;
    }
    const start = position;
    while (position < run.length && isHexCharacter(run.charCodeAt(position))) {
      position += 1;
    }
    if (position - start >= 32) {
      output += run.slice(copied, start) + redacted;
      copied = position;
    }
  }

  return output + run.slice(copied);
}

// Schemes that carry content or code instead of pointing somewhere.
const droppedSchemes = /^(?:javascript|vbscript|data|blob|file|filesystem):/;

// Credentials after an optional scheme and any run of slashes or
// backslashes: browsers read `https:\\user:pw@host` and `https:user@host` too.
const userInfo = /^(\s*(?:[A-Za-z][A-Za-z0-9+.-]*:)?[\\/]*)[^\\/@?#]*@/;

/**
 * Sanitizes a URL as written in a page: one that carries content or code
 * (`javascript:`, `data:`, `blob:` and the like) becomes `[redacted-url]`;
 * any other loses its credentials, query string and fragment, and its
 * secrets are redacted. Relative URLs stay relative.
 */
export function sanitizeUrl(value: string): string {
  // Browsers ignore surrounding spaces and control characters, and tabs and
  // newlines anywhere, when they read a scheme.
  const withoutBreaks = value.replace(/[\t\n\r]/g, "");
  const compact = withoutBreaks
    .slice(leadingControls(withoutBreaks))
    .toLowerCase();

  if (droppedSchemes.test(compact)) {
    return redactedUrl;
  }

  const cut = value.search(/[?#]/);
  const withoutQuery = cut === -1 ? value : value.slice(0, cut);

  return redactSecrets(withoutQuery.replace(userInfo, "$1"));
}

/** HTML's whitespace: what `srcset` and other lists split on. */
const isAsciiSpace = (character: string) =>
  character === " " ||
  character === "\t" ||
  character === "\n" ||
  character === "\f" ||
  character === "\r";

/**
 * Sanitizes each URL of a `srcset` and redacts its descriptors. Candidates
 * are read as browsers read them: a URL runs to the next ASCII whitespace,
 * so a comma inside it (as in a `data:` URL) does not split it; descriptors
 * run to the next comma.
 */
function sanitizeSrcset(value: string): string {
  const candidates: string[] = [];
  let position = 0;

  while (position < value.length) {
    while (
      position < value.length &&
      (isAsciiSpace(value.charAt(position)) || value.charAt(position) === ",")
    ) {
      position += 1;
    }
    if (position >= value.length) {
      break;
    }

    const urlStart = position;
    while (position < value.length && !isAsciiSpace(value.charAt(position))) {
      position += 1;
    }
    let url = value.slice(urlStart, position);

    if (url.endsWith(",")) {
      // A URL that ends with a comma ends its candidate.
      let end = url.length;
      while (end > 0 && url.charAt(end - 1) === ",") {
        end -= 1;
      }
      url = url.slice(0, end);
      candidates.push(sanitizeUrl(url));
      continue;
    }

    const comma = value.indexOf(",", position);
    const descriptorEnd = comma === -1 ? value.length : comma;
    const descriptors = redactSecrets(
      value.slice(position, descriptorEnd).trim(),
    );
    position = descriptorEnd + 1;
    candidates.push(
      descriptors === ""
        ? sanitizeUrl(url)
        : `${sanitizeUrl(url)} ${descriptors}`,
    );
  }

  return candidates.join(", ");
}

function cssString(value: string): string {
  return `"${value.replace(/[\\"\n\r\f]/g, (character) => `\\${character.charCodeAt(0).toString(16)} `)}"`;
}

/** A URL from CSS: one written with escapes may hide what it is, so it goes. */
function sanitizeCssUrl(value: string): string {
  return value.includes("\\") ? redactedUrl : sanitizeUrl(value);
}

const isHexDigit = (character: string) => /^[0-9A-Fa-f]$/.test(character);
const isLetterCode = (code: number) =>
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122);

/**
 * Writes CSS escapes that stand for ASCII letters as the letters themselves,
 * so `\75 rl(` and `@\69mport` are seen for what they are. Escaped letters
 * mean the same as plain ones in identifiers and strings; other escapes are
 * kept as written.
 */
function decodeLetterEscapes(css: string): string {
  let output = "";
  let copied = 0;
  let position = css.indexOf("\\");

  while (position !== -1 && position + 1 < css.length) {
    let end = position + 1;
    let code: number;

    if (isHexDigit(css.charAt(end))) {
      while (
        end < css.length &&
        end - position <= 6 &&
        isHexDigit(css.charAt(end))
      ) {
        end += 1;
      }
      code = Number.parseInt(css.slice(position + 1, end), 16);
      // One whitespace character after a hexadecimal escape belongs to it.
      if (end < css.length && /^[ \t\n\r\f]$/.test(css.charAt(end))) {
        end += 1;
      }
    } else {
      code = css.charCodeAt(end);
      end += 1;
    }

    if (isLetterCode(code)) {
      output += css.slice(copied, position) + String.fromCharCode(code);
      copied = end;
    }
    position = css.indexOf("\\", end);
  }

  return output + css.slice(copied);
}

/**
 * Sanitizes style sheet text: comments removed, escaped letters written
 * plainly, every `url(...)`, `@import` target and `image-set()` string
 * sanitized like a page URL, and secrets redacted. One forward pass: hostile
 * CSS cannot make it slow.
 */
export function sanitizeCss(text: string): string {
  return redactSecrets(
    rewriteCssUrls(
      decodeLetterEscapes(text.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "")),
    ),
  );
}

/** The index just after a CSS string that opens at `start`, or the end. */
function stringEnd(css: string, start: number): number {
  const quote = css.charAt(start);
  let position = start + 1;
  while (position < css.length) {
    const character = css.charAt(position);
    if (character === "\\") {
      position += 2;
      continue;
    }
    if (character === quote || character === "\n") {
      return position + 1;
    }
    position += 1;
  }
  return css.length;
}

/**
 * Sanitizes the target of every `url(...)` and `@import "..."`, and every
 * string inside `image-set(...)`, in one forward pass. An unterminated
 * `url(` or string target, which browsers ignore, ends the text there.
 */
function rewriteCssUrls(css: string): string {
  const lower = css.toLowerCase();
  let output = "";
  let copied = 0;
  let position = 0;
  // Parenthesis depth inside image-set(...); 0 outside.
  let imageSetDepth = 0;

  const skipSpaces = (from: number) => {
    let at = from;
    while (at < css.length && /^[ \t\n\r\f]$/.test(css.charAt(at))) {
      at += 1;
    }
    return at;
  };

  while (position < css.length) {
    const character = lower.charAt(position);

    if (character === '"' || character === "'") {
      const end = stringEnd(css, position);
      if (imageSetDepth > 0) {
        const closed = css.charAt(end - 1) === character && end - 1 > position;
        if (!closed) {
          return output + css.slice(copied, position);
        }
        output +=
          css.slice(copied, position) +
          cssString(sanitizeCssUrl(css.slice(position + 1, end - 1)));
        copied = end;
      }
      position = end;
      continue;
    }

    if (character === "u" && lower.startsWith("url(", position)) {
      const cursor = skipSpaces(position + 4);
      const quote = css.charAt(cursor);
      const quoted = quote === '"' || quote === "'";
      const targetStart = quoted ? cursor + 1 : cursor;
      const targetEnd = quoted
        ? css.indexOf(quote, targetStart)
        : css.indexOf(")", targetStart);
      if (targetEnd === -1) {
        return output + css.slice(copied, position);
      }
      const after = skipSpaces(quoted ? targetEnd + 1 : targetEnd);
      if (css.charAt(after) !== ")") {
        return output + css.slice(copied, position);
      }
      output +=
        css.slice(copied, position) +
        `url(${cssString(sanitizeCssUrl(css.slice(targetStart, targetEnd).trim()))})`;
      copied = after + 1;
      position = after + 1;
      continue;
    }

    if (character === "@" && lower.startsWith("@import", position)) {
      const cursor = skipSpaces(position + 7);
      const quote = css.charAt(cursor);
      if (quote === '"' || quote === "'") {
        const end = stringEnd(css, cursor);
        if (css.charAt(end - 1) !== quote || end - 1 === cursor) {
          return output + css.slice(copied, position);
        }
        output +=
          css.slice(copied, position) +
          `@import ${cssString(sanitizeCssUrl(css.slice(cursor + 1, end - 1)))}`;
        copied = end;
        position = end;
        continue;
      }
      // `@import url(...)` is handled when the url( is reached.
      position = cursor;
      continue;
    }

    if (character === "i" && lower.startsWith("image-set(", position)) {
      imageSetDepth += 1;
      position += "image-set(".length;
      continue;
    }

    if (imageSetDepth > 0) {
      if (character === "(") {
        imageSetDepth += 1;
      } else if (character === ")") {
        imageSetDepth -= 1;
      }
    }
    position += 1;
  }

  return output + css.slice(copied);
}

// Attributes that hold a URL, by lowercase name.
const urlAttributes = new Set([
  "href",
  "src",
  "action",
  "formaction",
  "poster",
  "data",
  "cite",
  "background",
  "ping",
  "longdesc",
  "manifest",
  "codebase",
  "xlink:href",
]);
const srcsetAttributes = new Set(["srcset", "imagesrcset"]);
const removedAttributes = new Set(["nonce", "integrity", "srcdoc"]);
// Attributes that would make a browser fetch code or another document when
// the evidence is opened: removed outright, by element.
const removedSources: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["script", new Set(["src", "href", "xlink:href"])],
  ["base", new Set(["href"])],
  ["iframe", new Set(["src"])],
  ["frame", new Set(["src"])],
  ["embed", new Set(["src"])],
  ["object", new Set(["data", "codebase"])],
]);
// SVG animations can set an `href` to `javascript:` through these.
const animationElements = new Set([
  "animate",
  "set",
  "animatemotion",
  "animatetransform",
]);
const animationValues = new Set(["values", "to", "from", "by"]);
const sensitiveName = /token|secret|password|passwd|csrf|xsrf|key|auth/;
const keptInputValues = new Set(["button", "submit", "reset", "image"]);

const voidElements = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
// Elements whose content is dropped: it is code, or what a person typed.
const emptiedElements = new Set(["script", "noscript", "textarea"]);
const frameElements = new Set(["iframe", "frame", "object", "embed"]);

function escapeText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replaceAll(nbsp, "&nbsp;");
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replaceAll(nbsp, "&nbsp;");
}

/** The name to write for an element, or `undefined` to drop it. */
function elementName(name: string): string | undefined {
  if (!/^[A-Za-z][A-Za-z0-9._:-]*$/.test(name)) {
    return undefined;
  }
  // HTML elements are reported in uppercase; SVG and MathML keep their case.
  return /^[A-Z0-9]+$/.test(name) ? name.toLowerCase() : name;
}

/** Whether HTML can carry this attribute name. */
function isAttributeName(name: string): boolean {
  if (name.length === 0) {
    return false;
  }
  for (const character of name) {
    const code = character.charCodeAt(0);
    if (code <= 0x20 || code === 0x7f || `"'>/=`.includes(character)) {
      return false;
    }
  }
  return true;
}

/** What the serialization found that the evidence does not show. */
export interface SanitizedDocument {
  readonly html: string;
  readonly hasFrames: boolean;
  readonly hasCanvas: boolean;
}

/**
 * How many characters of names, values and text a document holds: a cheap
 * bound to refuse a huge document before sanitizing it.
 */
export function documentSize(document: DomNode): number {
  let size = 0;
  const pending: DomNode[] = [document];

  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.kind === "text") {
      size += node.value.length;
    } else if (node.kind === "element") {
      size += node.name.length;
      for (const [name, value] of node.attributes) {
        size += name.length + value.length;
      }
      pending.push(...node.children);
    } else if (node.kind === "document") {
      pending.push(...node.children);
    }
  }

  return size;
}

type Task = { readonly node: DomNode } | { readonly close: string };

/**
 * Rebuilds a captured document as sanitized HTML. Comments, the content of
 * scripts, `noscript` and text areas, inline event handlers, `nonce`,
 * `integrity` and `srcdoc` are removed; script sources, `base` targets and
 * the sources of frames and objects are removed; SVG animation values are
 * removed; input values (other than buttons) are removed; attributes with a
 * sensitive name, and `meta` contents with a sensitive name, are emptied;
 * URLs are sanitized; `style` contents and `style` attributes are sanitized
 * as CSS, and every `<` in a style element is escaped; every other text and
 * attribute value has its secrets redacted and is escaped. Elements and
 * attributes with names HTML cannot carry are dropped. The tree is walked
 * without recursion, so its depth does not matter.
 */
export function sanitizeDocument(document: DomNode): SanitizedDocument {
  const found = { hasFrames: false, hasCanvas: false };
  const parts: string[] = [];
  const pending: Task[] = [{ node: document }];

  for (let task = pending.pop(); task !== undefined; task = pending.pop()) {
    if ("close" in task) {
      parts.push(task.close);
      continue;
    }

    const { node } = task;
    switch (node.kind) {
      case "document":
        pushChildren(pending, node.children);
        break;
      case "doctype":
        parts.push("<!DOCTYPE html>");
        break;
      case "comment":
        break;
      case "text":
        parts.push(escapeText(redactSecrets(node.value)));
        break;
      case "element":
        openElement(node, parts, pending, found);
        break;
    }
  }

  return { html: parts.join(""), ...found };
}

function pushChildren(pending: Task[], children: readonly DomNode[]): void {
  for (let index = children.length - 1; index >= 0; index -= 1) {
    const child = children[index];
    if (child !== undefined) {
      pending.push({ node: child });
    }
  }
}

function openElement(
  node: Extract<DomNode, { kind: "element" }>,
  parts: string[],
  pending: Task[],
  found: { hasFrames: boolean; hasCanvas: boolean },
): void {
  const name = elementName(node.name);

  if (name === undefined) {
    return;
  }

  const lower = name.toLowerCase();
  if (frameElements.has(lower)) {
    found.hasFrames = true;
  }
  if (lower === "canvas") {
    found.hasCanvas = true;
  }

  const attributes = sanitizeAttributes(lower, node.attributes)
    .map(([attribute, value]) => ` ${attribute}="${escapeAttribute(value)}"`)
    .join("");
  parts.push(`<${name}${attributes}>`);

  if (voidElements.has(lower)) {
    return;
  }

  const close = `</${name}>`;
  if (emptiedElements.has(lower)) {
    parts.push(close);
  } else if (lower === "style") {
    const css = node.children
      .map((child) => (child.kind === "text" ? child.value : ""))
      .join("");
    // In SVG and MathML a style element's content is markup, so no `<` may
    // remain; `\3c ` is the same character to CSS.
    parts.push(sanitizeCss(css).replace(/</g, "\\3c "), close);
  } else {
    pending.push({ close });
    pushChildren(pending, node.children);
  }
}

function sanitizeAttributes(
  element: string,
  attributes: readonly (readonly [string, string])[],
): [string, string][] {
  const typeAttribute = attributes.find(
    ([name]) => name.toLowerCase() === "type",
  )?.[1];
  // Browsers do not trim the type: " button " is a text field.
  const inputType = (typeAttribute ?? "text").toLowerCase();
  const metaName = attributes
    .filter(([name]) => /^(?:name|property|http-equiv|itemprop)$/i.test(name))
    .map(([, value]) => value.toLowerCase())
    .join(" ");
  const sources = removedSources.get(element);
  const kept: [string, string][] = [];

  for (const [rawName, value] of attributes) {
    const name = rawName.toLowerCase();

    if (
      !isAttributeName(rawName) ||
      name.startsWith("on") ||
      removedAttributes.has(name) ||
      sources?.has(name) === true ||
      (animationElements.has(element) && animationValues.has(name)) ||
      (element === "input" &&
        name === "value" &&
        !keptInputValues.has(inputType))
    ) {
      continue;
    }

    kept.push([rawName, sanitizeAttribute(element, name, value, metaName)]);
  }

  return kept;
}

/**
 * Sanitizes a refresh instruction, "5; url=target" or "5; target": the delay
 * is kept and the target sanitized as a URL.
 */
function sanitizeRefresh(value: string): string {
  const delay = /^\s*[0-9.]*\s*[;,]?\s*/.exec(value)?.[0] ?? "";
  let rest = value.slice(delay.length);
  const marker = /^url\s*=\s*/i.exec(rest)?.[0] ?? "";
  rest = rest.slice(marker.length).trim();
  const quote = rest.charAt(0);
  if (
    (quote === '"' || quote === "'") &&
    rest.endsWith(quote) &&
    rest.length > 1
  ) {
    rest = rest.slice(1, -1);
  }
  return `${delay}${marker}${rest === "" ? "" : sanitizeUrl(rest)}`;
}

function sanitizeAttribute(
  element: string,
  name: string,
  value: string,
  metaName: string,
): string {
  if (sensitiveName.test(name)) {
    return "";
  }

  if (element === "meta" && name === "content") {
    if (sensitiveName.test(metaName)) {
      return "";
    }
    if (metaName.includes("refresh")) {
      return sanitizeRefresh(value);
    }
  }

  if (urlAttributes.has(name)) {
    return sanitizeUrl(value);
  }

  if (srcsetAttributes.has(name)) {
    return sanitizeSrcset(value);
  }

  if (name === "style") {
    return sanitizeCss(value);
  }

  return redactSecrets(value);
}

/** The UTF-8 bytes of a text; lone surrogates become U+FFFD. */
export function encodeUtf8(text: string): Uint8Array {
  // At most three bytes per UTF-16 code unit.
  const bytes = new Uint8Array(text.length * 3);
  let length = 0;

  for (let index = 0; index < text.length; index += 1) {
    let code = text.charCodeAt(index);

    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      } else {
        code = 0xfffd;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      code = 0xfffd;
    }

    if (code < 0x80) {
      bytes[length++] = code;
    } else if (code < 0x800) {
      bytes[length++] = 0xc0 | (code >> 6);
      bytes[length++] = 0x80 | (code & 0x3f);
    } else if (code < 0x10000) {
      bytes[length++] = 0xe0 | (code >> 12);
      bytes[length++] = 0x80 | ((code >> 6) & 0x3f);
      bytes[length++] = 0x80 | (code & 0x3f);
    } else {
      bytes[length++] = 0xf0 | (code >> 18);
      bytes[length++] = 0x80 | ((code >> 12) & 0x3f);
      bytes[length++] = 0x80 | ((code >> 6) & 0x3f);
      bytes[length++] = 0x80 | (code & 0x3f);
    }
  }

  return bytes.slice(0, length);
}
