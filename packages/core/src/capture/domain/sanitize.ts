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

/**
 * A URL as browsers read it: tabs and newlines removed anywhere, and leading
 * and trailing control characters and spaces trimmed.
 */
function normalizeUrl(value: string): string {
  const compact = value.replace(/[\t\n\r]/g, "");
  let start = 0;
  let end = compact.length;
  while (start < end && compact.charCodeAt(start) <= 0x20) {
    start += 1;
  }
  while (end > start && compact.charCodeAt(end - 1) <= 0x20) {
    end -= 1;
  }
  return compact.slice(start, end);
}

/**
 * Removes credentials: after an optional scheme and any run of slashes or
 * backslashes, everything up to the last `@` of the authority. A scan, not
 * a pattern, so a hostile URL cannot make it slow.
 */
function withoutUserInfo(url: string): string {
  const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:/.exec(url)?.[0] ?? "";
  let authority = scheme.length;
  while (
    authority < url.length &&
    (url.charAt(authority) === "/" || url.charAt(authority) === "\\")
  ) {
    authority += 1;
  }
  let end = authority;
  while (end < url.length && !"/\\?#".includes(url.charAt(end))) {
    end += 1;
  }
  const at = url.lastIndexOf("@", end - 1);
  return at >= authority
    ? `${url.slice(0, authority)}${url.slice(at + 1)}`
    : url;
}

/**
 * Sanitizes a URL as written in a page: one that carries content or code
 * (`javascript:`, `data:`, `blob:` and the like) becomes `[redacted-url]`;
 * any other is normalized as browsers read it and loses its credentials,
 * query string and fragment, and its secrets are redacted. Relative URLs
 * stay relative.
 */
export function sanitizeUrl(value: string): string {
  const stripped = strippedUrl(value);
  return stripped === undefined ? redactedUrl : redactSecrets(stripped);
}

/**
 * A URL as `sanitizeUrl` writes it, before its secrets are redacted, or
 * `undefined` for one that carries content or code. For reading where a URL
 * points; anything written from it must still be redacted.
 */
export function strippedUrl(value: string): string | undefined {
  const url = normalizeUrl(value);

  if (droppedSchemes.test(url.toLowerCase())) {
    return undefined;
  }

  const cut = url.search(/[?#]/);
  return withoutUserInfo(cut === -1 ? url : url.slice(0, cut));
}

/** Most origins of refused requests a navigation reports. */
export const blockedOriginLimit = 10;

/**
 * A host label that looks like a token. Hosts are lowercase, so the
 * mixed-case rule of `redactSecrets` cannot apply: a label of at least 20
 * characters that mixes letters and digits, or one shaped like a UUID, is
 * taken for one. Words, short labels and numbers are kept.
 */
function tokenLikeLabel(label: string): boolean {
  return (
    (label.length >= 20 && /[a-z]/.test(label) && /[0-9]/.test(label)) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(label)
  );
}

/**
 * One origin as a navigation reports it, or `undefined` when it is not
 * one: only `http` and `https` origins (`scheme://host[:port]`, nothing
 * more), in lowercase, with their secrets redacted as in evidence and host
 * labels that look like tokens redacted too.
 */
function reportedOrigin(origin: string): string | undefined {
  if (origin.length > 300 || !/^https?:\/\/[a-z0-9.\-[\]:]+$/i.test(origin)) {
    return undefined;
  }
  const lower = origin.toLowerCase();
  const start = lower.indexOf("//") + 2;
  // A port, or an IPv6 address in brackets, is not a label. A redacted
  // label is in brackets too, but is no address: the origin reported is
  // reported unchanged. An address is followed by its port or nothing.
  const literal = /^\[[0-9a-f:.]*\]/.exec(lower.slice(start))?.[0];
  if (
    literal !== undefined &&
    !/^(?::[0-9]+)?$/.test(lower.slice(start + literal.length))
  ) {
    return undefined;
  }
  const colon = lower.indexOf(":", start);
  const end =
    literal !== undefined
      ? start + literal.length
      : colon === -1
        ? lower.length
        : colon;
  const host = lower
    .slice(start, end)
    .split(".")
    .map((label) => (tokenLikeLabel(label) ? redacted : label))
    .join(".");
  return redactSecrets(`${lower.slice(0, start)}${host}${lower.slice(end)}`);
}

/**
 * The origins of refused requests as a navigation reports them, each as
 * `reportedOrigin` writes it, distinct, the first `blockedOriginLimit`.
 * Anything that is not an origin is left out; it is still counted in
 * `blockedRequests`.
 */
export function reportedOrigins(origins: readonly string[]): string[] {
  const kept = new Set<string>();
  for (const origin of origins) {
    if (kept.size >= blockedOriginLimit) {
      break;
    }
    const reported = reportedOrigin(origin);
    if (reported !== undefined) {
      kept.add(reported);
    }
  }
  return [...kept];
}

/** HTML's whitespace: what `srcset` and other lists split on. */
const isAsciiSpace = (character: string) =>
  character === " " ||
  character === "\t" ||
  character === "\n" ||
  character === "\f" ||
  character === "\r";

/** Sanitizes each URL of a list separated by ASCII whitespace, like `ping`. */
function sanitizeUrlList(value: string): string {
  return value
    .split(/[ \t\n\f\r]+/)
    .filter((url) => url !== "")
    .map(sanitizeUrl)
    .join(" ");
}

/**
 * Sanitizes each URL of a `srcset` and redacts its descriptors. Candidates
 * are read as browsers read them: a URL runs to the next ASCII whitespace,
 * so a comma inside it (as in a `data:` URL) does not split it; descriptors
 * run to the next comma outside parentheses.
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

    // Descriptors run to the next comma outside parentheses.
    let descriptorEnd = position;
    let inParens = false;
    while (descriptorEnd < value.length) {
      const at = value.charAt(descriptorEnd);
      if (inParens) {
        inParens = at !== ")";
      } else if (at === ",") {
        break;
      } else if (at === "(") {
        inParens = true;
      }
      descriptorEnd += 1;
    }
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

/** A CSS string that holds `value` and nothing else. */
function cssString(value: string): string {
  return `"${value.replace(/[\\"\n\r\f]/g, (character) => `\\${character.charCodeAt(0).toString(16)} `)}"`;
}

const isHexDigit = (code: number) =>
  (code >= 48 && code <= 57) ||
  (code >= 65 && code <= 70) ||
  (code >= 97 && code <= 102);
const isNameCode = (code: number) =>
  (code >= 48 && code <= 57) ||
  (code >= 65 && code <= 90) ||
  (code >= 97 && code <= 122) ||
  code === 45 ||
  code === 95 ||
  code >= 0x80;
const isCssSpace = (code: number) => code === 32 || code === 9 || code === 10;

/** Lowercase in ASCII only, as CSS compares names. */
function asciiLower(text: string): string {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/** Functions whose strings, or whose unquoted content, are URLs. */
const urlFunctions = new Set(["url", "src", "image-set", "-webkit-image-set"]);

/**
 * Properties and descriptors whose own strings are text and can never become
 * a URL: no other value can refer to them. Strings anywhere else, inside a
 * function, in a custom property, `initial-value` or `result`, may be
 * substituted into `image-set()` and are sanitized as URLs.
 */
const textStringProperties = new Set([
  "content",
  "quotes",
  "font",
  "font-family",
  "font-feature-settings",
  "font-variation-settings",
  "font-language-override",
  "grid",
  "grid-template",
  "grid-template-areas",
  "list-style",
  "list-style-type",
  "text-emphasis",
  "text-emphasis-style",
  "text-overflow",
  "hyphenate-character",
  "symbols",
  "additive-symbols",
  "prefix",
  "suffix",
  "pad",
  "negative",
  "syntax",
]);

/** Declarations whose value may be a block of its own, like `--x: {…}`. */
const blockValued = (property: string) =>
  property.startsWith("--") ||
  property === "initial-value" ||
  property === "result";

/**
 * A string outside a URL function that may still become a URL: sanitized as
 * one, but written as it was when that changes nothing but its spacing. An
 * unterminated one that sanitizing would change is dropped.
 */
function cssStringAsUrl(raw: string, value: string, closed: boolean): string {
  const clean = sanitizeUrl(value);
  if (clean === redactSecrets(normalizeUrl(value))) {
    return raw;
  }
  return closed ? cssString(clean) : '""';
}

/**
 * Sanitizes style sheet text with a single-pass tokenizer that reads CSS the
 * way browsers do (CSS Syntax Level 3): line breaks and form feeds are
 * normalized first; comments, strings and escapes are recognized in the same
 * pass; names are decoded and compared in ASCII lowercase. Comments become a
 * space. Brackets, parentheses and braces are matched as CSS matches them:
 * a closer ends only the block it closes. The targets of `url(...)` and
 * `src(...)`, the strings of `image-set()` and the target of `@import` are
 * sanitized like page URLs; so is every other string a page could turn into
 * a URL, which is any string but those directly in the value of a text
 * property like `content` and those of attribute selectors. Secrets are
 * redacted in the result. Linear in its input.
 */
export function sanitizeCss(text: string): string {
  const css = text
    .replace(/\r\n?|\f/g, "\n")
    .replaceAll(String.fromCharCode(0), "�");
  const length = css.length;
  const output: string[] = [];
  // What the scanner is inside, innermost last: a function's name ("" for a
  // plain parenthesis), "[", "{" for a block of rules or declarations, or
  // "{v" for a block inside a value. Blocks of rules and declarations only
  // ever enclose the statement being read; above it are parentheses and
  // brackets, or a value's blocks, inside which every string is sanitized.
  const open: string[] = [];
  let parentheses = 0;
  let valueBlocks = 0;
  let importPending = false;
  // The statement being read (a declaration, a rule's prelude or an at-rule)
  // at `level`, the number of blocks around it: whether it has begun, the
  // property it declares, lowercase ("" if none), and its strings whose
  // fate depends on how it ends, written sanitized until then.
  let level = 0;
  let begun = false;
  let property = "";
  const pending: {
    index: number;
    raw: string;
    direct: boolean;
    inBrackets: boolean;
  }[] = [];
  let position = 0;

  /**
   * Ends the statement. A string stays as written only directly in the value
   * of a text property, or, in a prelude, inside an attribute selector.
   */
  const endStatement = (prelude: boolean) => {
    const text = textStringProperties.has(property);
    for (const string of pending) {
      if (prelude ? string.inBrackets : text && string.direct) {
        output[string.index] = string.raw;
      }
    }
    pending.length = 0;
    begun = false;
    property = "";
  };

  /** Whether an escape starts at `at`: a backslash not before a newline. */
  const escapeAt = (at: number) =>
    css.charAt(at) === "\\" && at + 1 < length && css.charAt(at + 1) !== "\n";

  /** Reads the escape at `at`; returns the character and the next index. */
  const readEscape = (at: number): [string, number] => {
    let next = at + 1;
    if (!isHexDigit(css.charCodeAt(next))) {
      return [css.charAt(next), next + 1];
    }
    const digitsStart = next;
    while (
      next < length &&
      next - digitsStart < 6 &&
      isHexDigit(css.charCodeAt(next))
    ) {
      next += 1;
    }
    const code = Number.parseInt(css.slice(digitsStart, next), 16);
    if (next < length && isCssSpace(css.charCodeAt(next))) {
      next += 1;
    }
    const valid =
      code !== 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return [valid ? String.fromCodePoint(code) : "�", next];
  };

  /** Reads a name at `at`; returns its decoded value and the next index. */
  const readName = (at: number): [string, number] => {
    let name = "";
    let next = at;
    while (next < length) {
      if (isNameCode(css.charCodeAt(next))) {
        name += css.charAt(next);
        next += 1;
      } else if (escapeAt(next)) {
        const [character, after] = readEscape(next);
        name += character;
        next = after;
      } else {
        break;
      }
    }
    return [name, next];
  };

  /** Reads a string at `at`; returns its value, the next index and whether it closed. */
  const readString = (at: number): [string, number, boolean] => {
    const quote = css.charAt(at);
    let value = "";
    let next = at + 1;
    while (next < length) {
      const character = css.charAt(next);
      if (character === quote) {
        return [value, next + 1, true];
      }
      if (character === "\n") {
        return [value, next, false];
      }
      if (character === "\\") {
        if (next + 1 >= length) {
          next += 1;
        } else if (css.charAt(next + 1) === "\n") {
          next += 2;
        } else {
          const [escaped, after] = readEscape(next);
          value += escaped;
          next = after;
        }
        continue;
      }
      value += character;
      next += 1;
    }
    return [value, next, false];
  };

  /** The first character at or after `at` that is not a space or in a comment. */
  const nextSignificant = (at: number) => {
    let next = at;
    while (next < length) {
      if (isCssSpace(css.charCodeAt(next))) {
        next += 1;
      } else if (css.charAt(next) === "/" && css.charAt(next + 1) === "*") {
        const close = css.indexOf("*/", next + 2);
        next = close === -1 ? length : close + 2;
      } else {
        return css.charAt(next);
      }
    }
    return "";
  };

  const inUrlFunction = () => {
    const current = open.at(-1);
    return current !== undefined && urlFunctions.has(current);
  };

  /** Opens a function or a parenthesis. */
  const openParenthesis = (name: string) => {
    open.push(name);
    parentheses += 1;
  };

  while (position < length) {
    const character = css.charAt(position);
    const code = css.charCodeAt(position);

    if (character === "/" && css.charAt(position + 1) === "*") {
      const close = css.indexOf("*/", position + 2);
      position = close === -1 ? length : close + 2;
      output.push(" ");
      continue;
    }

    const first = !begun && !isCssSpace(code);
    if (!isCssSpace(code)) {
      begun = true;
    }

    if (character === '"' || character === "'") {
      const [value, next, closed] = readString(position);
      if (inUrlFunction() || importPending) {
        // An unterminated target is dropped; browsers ignore it too.
        output.push(closed ? cssString(sanitizeUrl(value)) : '""');
        importPending = false;
      } else {
        const raw = css.slice(position, next);
        if (valueBlocks === 0) {
          pending.push({
            index: output.length,
            raw,
            direct: open.length === level,
            inBrackets: open.length > level && parentheses === 0,
          });
        }
        output.push(cssStringAsUrl(raw, value, closed));
      }
      position = next;
      continue;
    }

    if (character === "@") {
      const [name, next] = readName(position + 1);
      if (asciiLower(name) === "import") {
        importPending = true;
      }
      output.push(css.slice(position, next));
      position = Math.max(next, position + 1);
      continue;
    }

    if (isNameCode(code) || escapeAt(position)) {
      const [name, next] = readName(position);
      const lower = asciiLower(name);

      if (css.charAt(next) !== "(") {
        if (first && open.length === level && nextSignificant(next) === ":") {
          property = lower;
        }
        output.push(css.slice(position, next));
        position = next;
        continue;
      }

      if (lower === "url" || lower === "src") {
        let cursor = next + 1;
        while (cursor < length && isCssSpace(css.charCodeAt(cursor))) {
          cursor += 1;
        }
        const quote = css.charAt(cursor);
        if (quote === '"' || quote === "'") {
          // A function with a string argument: the string is handled above.
          openParenthesis(lower);
          output.push(`${lower}(`);
          position = next + 1;
          continue;
        }
        // An unquoted URL token runs to its ")"; escapes are decoded. As in
        // browsers, it is invalid if it holds a quote, a parenthesis, a
        // lone backslash, a non-printable character, or anything after
        // whitespace other than the ")".
        let target = "";
        let end = cursor;
        let valid = true;
        let spaced = false;
        while (end < length && css.charAt(end) !== ")") {
          const at = css.charAt(end);
          const atCode = css.charCodeAt(end);
          if (isCssSpace(atCode)) {
            spaced = true;
            end += 1;
            continue;
          }
          if (spaced) {
            valid = false;
          }
          if (escapeAt(end)) {
            const [escaped, after] = readEscape(end);
            target += escaped;
            end = after;
          } else {
            if (
              at === '"' ||
              at === "'" ||
              at === "(" ||
              at === "\\" ||
              atCode <= 0x08 ||
              atCode === 0x0b ||
              (atCode >= 0x0e && atCode <= 0x1f) ||
              atCode === 0x7f
            ) {
              valid = false;
            }
            target += at;
            end += 1;
          }
        }
        output.push(
          valid
            ? `url(${cssString(sanitizeUrl(target))})`
            : `url("${redactedUrl}")`,
        );
        importPending = false;
        position = Math.min(end + 1, length);
        continue;
      }

      openParenthesis(lower);
      output.push(css.slice(position, next + 1));
      position = next + 1;
      continue;
    }

    const top = open.at(-1);
    if (character === "(") {
      openParenthesis("");
    } else if (character === "[") {
      open.push("[");
    } else if (character === ")") {
      if (top !== undefined && top !== "[" && !top.startsWith("{")) {
        open.pop();
        parentheses -= 1;
      }
    } else if (character === "]") {
      if (top === "[") {
        open.pop();
      }
    } else if (character === "{") {
      importPending = false;
      if (open.length === level && !blockValued(property)) {
        // A rule's block: what came before it was its prelude.
        endStatement(true);
        open.push("{");
        level = open.length;
      } else {
        open.push("{v");
        valueBlocks += 1;
      }
    } else if (character === "}") {
      importPending = false;
      if (top === "{v") {
        open.pop();
        valueBlocks -= 1;
      } else if (top === "{") {
        endStatement(false);
        open.pop();
        level = open.length;
      }
    } else if (character === ";") {
      importPending = false;
      if (open.length === level) {
        endStatement(false);
      }
    }
    output.push(character);
    position += 1;
  }

  endStatement(false);
  return redactSecrets(output.join(""));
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
  "longdesc",
  "manifest",
  "codebase",
  "xlink:href",
]);
const srcsetAttributes = new Set(["srcset", "imagesrcset"]);
// Attributes that hold URLs separated by whitespace.
const urlListAttributes = new Set(["ping", "attributionsrc"]);

/**
 * Written first in every sanitized document: opened as a file, the evidence
 * may fetch nothing and run nothing, whatever the sanitization missed.
 */
export const evidencePolicy =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'\">";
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
      for (const child of node.children) {
        pending.push(child);
      }
    } else if (node.kind === "document") {
      for (const child of node.children) {
        pending.push(child);
      }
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

  // The policy goes first, after the doctype if there is one.
  const doctype = parts[0] === "<!DOCTYPE html>" ? 1 : 0;
  parts.splice(doctype, 0, evidencePolicy);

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
    // In SVG and MathML a style element's content is markup, so no `<` or
    // `&` may remain; `\3c ` and `\26 ` are the same characters to CSS.
    parts.push(
      sanitizeCss(css).replace(/</g, "\\3c ").replace(/&/g, "\\26 "),
      close,
    );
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
  // A browser keeps the first of attributes that differ only in case.
  const seen = new Set<string>();

  for (const [rawName, value] of attributes) {
    const name = rawName.toLowerCase();

    if (seen.has(name)) {
      continue;
    }
    seen.add(name);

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
    // A refresh navigates when the evidence is opened, which no policy
    // stops: its target is removed, and its delay kept.
    if (metaName.includes("refresh")) {
      return sanitizeRefresh(value).replace(/^(\s*[0-9.]*).*$/s, "$1");
    }
  }

  if (urlAttributes.has(name)) {
    return sanitizeUrl(value);
  }

  if (srcsetAttributes.has(name)) {
    return sanitizeSrcset(value);
  }

  if (urlListAttributes.has(name)) {
    return sanitizeUrlList(value);
  }

  // `style`, and any value that may be read as CSS (SVG presentation
  // attributes such as `fill` or `filter` take `url(...)`).
  if (name === "style" || value.includes("(")) {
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

/** At most `limit` UTF-16 units, never splitting a surrogate pair. */
export function cut(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  const code = text.charCodeAt(limit);
  return text.slice(0, code >= 0xdc00 && code <= 0xdfff ? limit - 1 : limit);
}
