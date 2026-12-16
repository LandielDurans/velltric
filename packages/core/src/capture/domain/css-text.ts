/**
 * Lexical helpers shared by the scanners of style sheet text: they read CSS
 * as its tokenizer does, enough to pass over comments, strings, escapes and
 * unquoted URLs, and to find where a block ends, in linear time.
 */
export const slash = 0x2f;
export const star = 0x2a;
export const backslash = 0x5c;
export const at = 0x40;
export const openBrace = 0x7b;
export const closeBrace = 0x7d;
export const semicolon = 0x3b;

/**
 * The bracket that closes the one `code` opens, `(`, `[` or `{`; 0 for any
 * other character.
 */
export const closerOf = (code: number) =>
  code === 0x28
    ? 0x29
    : code === 0x5b
      ? 0x5d
      : code === openBrace
        ? closeBrace
        : 0;

/** Whitespace as CSS reads it: space, tab and line breaks, nothing else. */
export const isSpace = (code: number) =>
  code === 0x20 ||
  code === 0x09 ||
  code === 0x0a ||
  code === 0x0c ||
  code === 0x0d;

export const isNameCode = (code: number) =>
  (code >= 0x61 && code <= 0x7a) ||
  (code >= 0x41 && code <= 0x5a) ||
  (code >= 0x30 && code <= 0x39) ||
  code === 0x2d ||
  code === 0x5f ||
  code >= 0x80;

/** The text without the CSS whitespace at its ends. */
export function trimmed(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isSpace(text.charCodeAt(start))) {
    start += 1;
  }
  while (end > start && isSpace(text.charCodeAt(end - 1))) {
    end -= 1;
  }
  return start === 0 && end === text.length ? text : text.slice(start, end);
}

export const asciiLowercase = (text: string) =>
  text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/**
 * The ASCII characters a scan stops at: brackets, semicolons, and what may
 * start a comment, a string, an escape or a URL. Every other character is
 * passed over.
 */
const stops = new Uint8Array(128);
for (const character of ";(){}[]\"'\\/uU") {
  stops[character.charCodeAt(0)] = 1;
}

/**
 * Readers of one sheet's text, each taking an index into it. None reads
 * past the text's end.
 */
export function cssText(css: string) {
  const length = css.length;

  /**
   * Where the string that starts at `index` ends, and whether a line
   * break ended it before its closing quote.
   */
  const readString = (index: number) => {
    const quote = css.charCodeAt(index);
    let next = index + 1;
    while (next < length) {
      const code = css.charCodeAt(next);
      if (code === quote) {
        return { end: next + 1, bad: false };
      }
      if (code === backslash) {
        next += 2;
      } else if (code === 0x0a || code === 0x0c || code === 0x0d) {
        return { end: next, bad: true };
      } else {
        next += 1;
      }
    }
    return { end: length, bad: false };
  };

  /**
   * Where the unquoted URL whose `url(` starts at `index` ends, and
   * whether it is bad, as CSS reads one: with a quote, a parenthesis, a
   * control character or an escaped line break inside, or with
   * whitespace before something other than its `)`. `undefined` for a
   * quoted URL, which is a function holding a string.
   */
  const readUrl = (index: number) => {
    let next = index + 4;
    while (next < length && isSpace(css.charCodeAt(next))) {
      next += 1;
    }
    const first = css.charCodeAt(next);
    if (first === 0x22 || first === 0x27) {
      return undefined;
    }
    let bad = false;
    while (next < length) {
      const code = css.charCodeAt(next);
      if (code === 0x29) {
        return { end: next + 1, bad };
      }
      if (code === backslash) {
        const escaped = css.charCodeAt(next + 1);
        if (escaped === 0x0a || escaped === 0x0c || escaped === 0x0d) {
          bad = true;
          next += 1;
        } else {
          next += 2;
        }
      } else if (isSpace(code) && !bad) {
        while (next < length && isSpace(css.charCodeAt(next))) {
          next += 1;
        }
        bad = next < length && css.charCodeAt(next) !== 0x29;
      } else {
        bad ||=
          code === 0x22 ||
          code === 0x27 ||
          code === 0x28 ||
          code <= 0x08 ||
          code === 0x0b ||
          (code >= 0x0e && code <= 0x1f) ||
          code === 0x7f;
        next += 1;
      }
    }
    return { end: length, bad };
  };

  /** The index after the comment that starts at `index`. */
  const afterComment = (index: number) => {
    const end = css.indexOf("*/", index + 2);
    return end === -1 ? length : end + 2;
  };

  /**
   * Where the token at `index` ends, when it is a comment, a string, an
   * escape or an unquoted `url()`, which hold no bracket, semicolon or
   * rule; `undefined` otherwise.
   */
  const skipped = (index: number) => {
    const code = css.charCodeAt(index);
    if (code === slash && css.charCodeAt(index + 1) === star) {
      return afterComment(index);
    }
    if (code === 0x22 || code === 0x27) {
      return readString(index).end;
    }
    if (code === backslash) {
      return Math.min(length, index + 2);
    }
    if (
      (code === 0x75 || code === 0x55) &&
      (index === 0 || !isNameCode(css.charCodeAt(index - 1))) &&
      asciiLowercase(css.slice(index, index + 4)) === "url("
    ) {
      return readUrl(index)?.end;
    }
    return undefined;
  };

  /** The next character from `index` a scan stops at, or `length`. */
  const nextSignificant = (index: number) => {
    let next = index;
    while (next < length) {
      const code = css.charCodeAt(next);
      if (code < 128 && stops[code] === 1) {
        return next;
      }
      next += 1;
    }
    return length;
  };

  /**
   * The index of the brace that closes the block opened at `open`, or
   * `end` when it is not closed before. Brackets nest as CSS reads them:
   * a closer that is not the innermost open one's is ignored.
   */
  const blockEnd = (open: number, end: number) => {
    const expected: number[] = [closeBrace];
    for (let index = nextSignificant(open + 1); index < end;) {
      const next = skipped(index);
      if (next !== undefined) {
        index = next;
        continue;
      }
      const code = css.charCodeAt(index);
      const closer = closerOf(code);
      if (closer !== 0) {
        expected.push(closer);
      } else if (code === expected[expected.length - 1]) {
        expected.pop();
        if (expected.length === 0) {
          return index;
        }
      }
      index = nextSignificant(index + 1);
    }
    return end;
  };

  /** The text between `start` and `end` without comments; strings kept. */
  const withoutComments = (start: number, end: number) => {
    let text = "";
    let from = start;
    for (let index = start; index < end;) {
      const code = css.charCodeAt(index);
      if (code === slash && css.charCodeAt(index + 1) === star) {
        text += `${css.slice(from, index)} `;
        index = Math.min(end, afterComment(index));
        from = index;
      } else {
        index = Math.min(end, skipped(index) ?? index + 1);
      }
    }
    return text + css.slice(from, end);
  };

  /** The index of the first character from `index` that is neither
   * whitespace nor in a comment, or `end`. */
  const afterSpace = (index: number, end: number) => {
    let next = index;
    while (next < end) {
      const code = css.charCodeAt(next);
      if (isSpace(code)) {
        next += 1;
      } else if (code === slash && css.charCodeAt(next + 1) === star) {
        next = afterComment(next);
      } else {
        return next;
      }
    }
    return end;
  };

  return {
    readString,
    readUrl,
    afterComment,
    skipped,
    nextSignificant,
    blockEnd,
    withoutComments,
    afterSpace,
  };
}
