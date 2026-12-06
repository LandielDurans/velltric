import {
  type CustomProperty,
  blueprintLimits,
  customPropertyName,
} from "./blueprint.js";

/**
 * How deep layers are read: a layer deeper, by nesting or by a dotted name,
 * is skipped.
 */
const depthLimit = 64;

const slash = 0x2f;
const star = 0x2a;
const backslash = 0x5c;
const at = 0x40;
const openBrace = 0x7b;
const closeBrace = 0x7d;
const semicolon = 0x3b;

/**
 * The bracket that closes the one `code` opens, `(`, `[` or `{`; 0 for any
 * other character.
 */
const closerOf = (code: number) =>
  code === 0x28
    ? 0x29
    : code === 0x5b
      ? 0x5d
      : code === openBrace
        ? closeBrace
        : 0;

/** Whitespace as CSS reads it: space, tab and line breaks, nothing else. */
const isSpace = (code: number) =>
  code === 0x20 ||
  code === 0x09 ||
  code === 0x0a ||
  code === 0x0c ||
  code === 0x0d;

const isNameCode = (code: number) =>
  (code >= 0x61 && code <= 0x7a) ||
  (code >= 0x41 && code <= 0x5a) ||
  (code >= 0x30 && code <= 0x39) ||
  code === 0x2d ||
  code === 0x5f ||
  code >= 0x80;

/** An ASCII letter, digit, `-` or `_`: what a kept name is made of. */
const isAsciiNameCode = (code: number) =>
  (code >= 0x61 && code <= 0x7a) ||
  (code >= 0x41 && code <= 0x5a) ||
  (code >= 0x30 && code <= 0x39) ||
  code === 0x2d ||
  code === 0x5f;

/** The text without the CSS whitespace at its ends. */
function trimmed(text: string): string {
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

const asciiLowercase = (text: string) =>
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

/** What a list of root selectors can start with and hold, at most. */
const rootPrelude = /^[:hH][:,A-Za-z \t\n\r\f]*$/;

/** `@import` and `@charset`, as an at-rule's prelude starts. */
const importRule = /^@import(?![\w\u0080-\uffff\\-])/i;
const charsetRule = /^@charset(?![\w\u0080-\uffff\\-])/i;

/**
 * The specificity of a prelude of ASCII letters, colons, commas and
 * whitespace as a list of root selectors: 2 when every selector is
 * `:root`, `html` or `:host` and one is `:root`, 1 when one is `html`
 * instead, 0 otherwise (`:host` alone names no element of a document).
 */
function rootSpecificity(prelude: string): number {
  // Only ASCII is left, so lowercasing it is ASCII lowercasing.
  const lower = prelude.toLowerCase();
  if (lower === ":root") {
    return 2;
  }
  if (lower === "html") {
    return 1;
  }
  let root = false;
  let html = false;
  for (const raw of lower.split(",")) {
    const selector = trimmed(raw);
    if (selector === ":root") {
      root = true;
    } else if (selector === "html") {
      html = true;
    } else if (selector !== ":host") {
      return 0;
    }
  }
  return root ? 2 : html ? 1 : 0;
}

/** One part of a layer name: an identifier, without escapes. */
const layerIdent = /^(?:--|-?[A-Za-z_\u0080-\uffff])[\w\u0080-\uffff-]*$/;

/** `@layer`, as an at-rule's prelude starts. */
const layerRule = /^@layer(?![\w\u0080-\uffff\\-])/i;

/**
 * The names a layer prelude lists, each as its dotted parts, or `undefined`
 * when it is not a valid list. A block takes one name or none; a statement
 * one or more.
 */
function layerNames(prelude: string, block: boolean): string[][] | undefined {
  const text = trimmed(prelude);
  if (text === "") {
    return block ? [] : undefined;
  }
  const names = text.split(",").map((name) => trimmed(name).split("."));
  if (
    (block && names.length > 1) ||
    !names.every((parts) => parts.every((part) => layerIdent.test(part)))
  ) {
    return undefined;
  }
  return names;
}

/**
 * Where a declaration stands in the cascade, among declarations of the same
 * custom property on the root.
 */
interface Rank {
  readonly important: boolean;
  /**
   * Its layer, as the position of each of its layers among its siblings,
   * in the order they were first named; empty when it is in none.
   */
  readonly layer: readonly number[];
  /** 2 for `:root`, 1 for `html`. */
  readonly specificity: number;
  /** Its position among every declaration read, across the sheets. */
  readonly order: number;
}

/**
 * Whether `a` wins over `b` in the cascade: an important declaration over
 * a normal one; then, for normal declarations, the later layer, a
 * declaration outside a layer's sublayers winning over them, and for
 * important ones the reverse; then the higher specificity; then the later
 * declaration.
 */
function wins(a: Rank, b: Rank): boolean {
  if (a.important !== b.important) {
    return a.important;
  }
  let layer = 0;
  for (let index = 0; layer === 0; index += 1) {
    const ofA = a.layer[index];
    const ofB = b.layer[index];
    if (ofA === undefined || ofB === undefined) {
      // A declaration outside the sublayers comes after them.
      layer = ofA === ofB ? 0 : ofA === undefined ? 1 : -1;
      break;
    }
    layer = Math.sign(ofA - ofB);
  }
  if (layer !== 0) {
    return a.important ? layer < 0 : layer > 0;
  }
  if (a.specificity !== b.specificity) {
    return a.specificity > b.specificity;
  }
  return a.order > b.order;
}

/**
 * The custom properties that style sheets declare on the root: in rules
 * whose every selector is `:root`, `html` or `:host`, one of them at least
 * `:root` or `html` (`:host` names no element of a document), at the top
 * level of a sheet or inside valid `@layer` blocks, never inside `@media`,
 * `@supports` or another at-rule, nor in a nested rule. The sheets come in
 * document order. Names are kept as written: `--`, then ASCII letters,
 * digits, `-` or `_`, at most `blueprintLimits.customPropertyNameLength`
 * characters; any other name is skipped, and so is a name that `clean`
 * would change, such as one that looks like a secret. Each property takes
 * the value that wins the cascade among these declarations, by importance,
 * layer, specificity and order, as written without comments, `!important`
 * or the whitespace around it, then through `clean`: a `var()` is not
 * resolved. Layers are ordered as `@layer` statements and blocks read
 * here, and `@import` rules with a layer, first name them; a layer first
 * named inside `@media`, `@supports` or a nested rule is ordered when it
 * is next named.
 *
 * The text is untrusted. Each sheet is tokenized as CSS does: comments,
 * strings and unquoted `url()` hold no rule, brackets nest, only CSS
 * whitespace is space, and `<!--` and `-->` are ignored before a top-level
 * rule. A declaration is dropped, as CSS drops it, when it holds a string
 * broken by a line, a bad URL, a closer that matches no opener, or a `!`
 * outside brackets other than that of a final `!important`. Escapes are not decoded, so a selector,
 * layer or name written with them is skipped. The work is linear in the
 * length of the sheets. Properties come in the order they are first
 * declared; at most `blueprintLimits.customProperties` are returned, the
 * first declared, and `truncated` tells that some were left out.
 */
export function declaredCustomProperties(
  sheets: readonly string[],
  clean: (raw: string, limit: number) => string,
): {
  readonly customProperties: readonly CustomProperty[];
  readonly truncated: boolean;
} {
  // Each property's winning declaration so far: its value as written, up
  // to its `!important` and without comments, cleaned once the cascade is
  // decided.
  const declared = new Map<string, { raw: string; rank: Rank }>();
  let truncated = false;
  let order = 0;
  // Layers are shared by every sheet of the document: the position of each
  // name among its siblings, keyed by its parent's path and its name, and
  // how many siblings each parent has.
  const layerPositions = new Map<string, number>();
  const siblings = new Map<string, number>();
  const nextSibling = (parent: readonly number[]) => {
    const key = parent.join(".");
    const position = siblings.get(key) ?? 0;
    siblings.set(key, position + 1);
    return position;
  };
  /** The path of a named layer under `parent`, named now if it is new. */
  const layerPath = (parent: readonly number[], parts: readonly string[]) => {
    let path = [...parent];
    for (const part of parts) {
      const key = `${path.join(".")} ${part}`;
      let position = layerPositions.get(key);
      if (position === undefined) {
        position = nextSibling(path);
        layerPositions.set(key, position);
      }
      path = [...path, position];
    }
    return path;
  };

  for (const css of sheets) {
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

    /**
     * The index of the brace that closes the block opened at `open`, or
     * `end` when it is not closed before. Brackets nest as CSS reads them:
     * a closer that is not the innermost open one's is ignored.
     */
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

    /**
     * Declares one declaration of a root rule, between `start` and `end`,
     * that starts with `--`. It is dropped when its name is not kept, or
     * when its value holds a bad string or URL, or a `!` outside brackets
     * other than that of a final `!important`, as CSS drops it.
     */
    const read = (
      start: number,
      end: number,
      layer: readonly number[],
      specificity: number,
    ) => {
      const nameStart = afterSpace(start, end);
      let index = nameStart + 2;
      while (index < end && isAsciiNameCode(css.charCodeAt(index))) {
        index += 1;
      }
      const nameEnd = index;
      index = afterSpace(index, end);
      if (
        index >= end ||
        css.charCodeAt(index) !== 0x3a ||
        nameEnd - nameStart <= 2 ||
        nameEnd - nameStart > blueprintLimits.customPropertyNameLength
      ) {
        return;
      }
      const name = css.slice(nameStart, nameEnd);
      const known = declared.get(name);
      if (
        known === undefined &&
        (!customPropertyName.test(name) ||
          clean(name, blueprintLimits.customPropertyNameLength) !== name)
      ) {
        return;
      }

      const valueStart = index + 1;
      const brackets: number[] = [];
      let bang = -1;
      for (index = valueStart; index < end;) {
        const code = css.charCodeAt(index);
        if (code === slash && css.charCodeAt(index + 1) === star) {
          index = afterComment(index);
        } else if (code === 0x22 || code === 0x27) {
          const string = readString(index);
          if (string.bad) {
            return;
          }
          index = string.end;
        } else if (code === backslash) {
          index += 2;
        } else {
          const url =
            (code === 0x75 || code === 0x55) &&
            !isNameCode(css.charCodeAt(index - 1)) &&
            asciiLowercase(css.slice(index, index + 4)) === "url("
              ? readUrl(index)
              : undefined;
          if (url !== undefined) {
            if (url.bad) {
              return;
            }
            index = url.end;
            continue;
          }
          const closer = closerOf(code);
          if (closer !== 0) {
            brackets.push(closer);
          } else if (code === brackets[brackets.length - 1]) {
            brackets.pop();
          } else if (code === 0x21 && brackets.length === 0) {
            if (bang !== -1) {
              return;
            }
            bang = index;
          }
          index += 1;
        }
      }
      let valueEnd = end;
      if (bang !== -1) {
        const flag = afterSpace(bang + 1, end);
        if (
          asciiLowercase(css.slice(flag, flag + 9)) !== "important" ||
          afterSpace(flag + 9, end) < end
        ) {
          return;
        }
        valueEnd = bang;
      }

      if (
        known === undefined &&
        declared.size >= blueprintLimits.customProperties
      ) {
        truncated = true;
        return;
      }
      const rank: Rank = {
        important: bang !== -1,
        layer,
        specificity,
        order,
      };
      order += 1;
      if (known === undefined || wins(rank, known.rank)) {
        const text = css.slice(valueStart, valueEnd);
        declared.set(name, {
          raw: text.includes("/*")
            ? withoutComments(valueStart, valueEnd)
            : text,
          rank,
        });
      }
    };

    /**
     * Whether what lies between `start` and `end` starts, after whitespace
     * and comments, with `--`: a custom property. A string, an escape or a
     * URL starts none.
     */
    const startsCustom = (start: number, end: number) => {
      let index = start;
      while (index < end) {
        const code = css.charCodeAt(index);
        if (isSpace(code)) {
          index += 1;
        } else if (code === slash && css.charCodeAt(index + 1) === star) {
          index = afterComment(index);
        } else {
          return index + 1 < end && css.startsWith("--", index);
        }
      }
      return false;
    };

    /**
     * Reads the declarations of a root rule's block, between its braces. A
     * declaration ends at a semicolon outside any bracket. A nested rule
     * ends with its block and declares nothing. A declaration with a closer
     * that matches no opener is invalid, as CSS reads a custom property.
     */
    const declarations = (
      start: number,
      end: number,
      layer: readonly number[],
      specificity: number,
    ) => {
      let from = start;
      let unmatched = false;
      const brackets: number[] = [];
      for (let index = nextSignificant(start); index < end;) {
        const next = skipped(index);
        if (next !== undefined) {
          index = next < end ? nextSignificant(next) : end;
          continue;
        }
        const code = css.charCodeAt(index);
        const closer = closerOf(code);
        if (closer !== 0) {
          brackets.push(closer);
        } else if (code === brackets[brackets.length - 1]) {
          brackets.pop();
          if (
            brackets.length === 0 &&
            code === closeBrace &&
            !startsCustom(from, index)
          ) {
            from = index + 1;
            unmatched = false;
          }
        } else if (code === 0x29 || code === 0x5d || code === closeBrace) {
          unmatched = true;
        } else if (code === semicolon && brackets.length === 0) {
          if (!unmatched && startsCustom(from, index)) {
            read(from, index, layer, specificity);
          }
          from = index + 1;
          unmatched = false;
        }
        index = nextSignificant(index + 1);
      }
      if (!unmatched && startsCustom(from, end)) {
        read(from, end, layer, specificity);
      }
    };

    // `@import` is valid only before every rule but `@charset`, `@import`
    // and `@layer` statements.
    let importsOpen = true;

    /** Names the layer an `@import` prelude puts its sheet in, if any. */
    const importLayer = (prelude: string) => {
      let rest = trimmed(prelude.slice("@import".length));
      const quote = rest.charCodeAt(0);
      if (quote === 0x22 || quote === 0x27) {
        const close = rest.indexOf(rest.charAt(0), 1);
        rest = close === -1 ? "" : rest.slice(close + 1);
      } else if (asciiLowercase(rest.slice(0, 4)) === "url(") {
        const close = rest.indexOf(")");
        rest = close === -1 ? "" : rest.slice(close + 1);
      } else {
        return;
      }
      rest = trimmed(rest);
      const named = /^layer\(([^()]*)\)/i.exec(rest);
      if (named !== null) {
        const [parts] = layerNames(named[1] ?? "", true) ?? [];
        if (parts !== undefined && parts.length <= depthLimit) {
          layerPath([], parts);
        }
      } else if (/^layer(?![\w\u0080-\uffff\\(-])/i.test(rest)) {
        nextSibling([]);
      }
    };

    /**
     * Reads the rules between `start` and `end`, at the top level of the
     * sheet or in an `@layer` block whose path is `layer`: a root rule's
     * declarations are read, a valid `@layer` statement names its layers,
     * and so does an `@import` with a layer, a valid `@layer` block's rules
     * are read, and any other block is skipped.
     */
    const rules = (start: number, end: number, layer: readonly number[]) => {
      let index = start;
      // A byte order mark at the start of a sheet is not part of it.
      if (index === 0 && css.charCodeAt(0) === 0xfeff) {
        index = 1;
      }
      const brackets: number[] = [];
      while (index < end) {
        // The first character of the next rule's prelude.
        let first = -1;
        while (index < end) {
          const code = css.charCodeAt(index);
          if (isSpace(code)) {
            index += 1;
          } else if (code === slash && css.charCodeAt(index + 1) === star) {
            index = afterComment(index);
          } else if (layer.length === 0 && css.startsWith("<!--", index)) {
            // At the top level, CSS ignores these markers, kept by sheets
            // once hidden from old browsers.
            index += 4;
          } else if (layer.length === 0 && css.startsWith("-->", index)) {
            index += 3;
          } else {
            first = index;
            break;
          }
        }
        if (first === -1) {
          break;
        }
        // The prelude: an at-rule's ends at a semicolon or its block, a
        // qualified rule's only at its block, outside any bracket.
        const atRule = css.charCodeAt(first) === at;
        let block = -1;
        let statement = -1;
        brackets.length = 0;
        while (index < end) {
          const next = skipped(index);
          if (next !== undefined) {
            index = next;
            continue;
          }
          const code = css.charCodeAt(index);
          if (brackets.length === 0 && code === openBrace) {
            block = index;
            break;
          }
          if (brackets.length === 0 && code === semicolon && atRule) {
            statement = index;
            break;
          }
          const closer = closerOf(code);
          if (closer !== 0) {
            brackets.push(closer);
          } else if (code === brackets[brackets.length - 1]) {
            brackets.pop();
          }
          index = nextSignificant(index + 1);
        }
        if (block === -1) {
          if (statement !== -1) {
            const prelude = trimmed(withoutComments(first, statement));
            const layered = layerRule.exec(prelude);
            const names =
              layered === null
                ? undefined
                : layerNames(prelude.slice(layered[0].length), false);
            for (const parts of names ?? []) {
              if (layer.length + parts.length <= depthLimit) {
                layerPath(layer, parts);
              }
            }
            if (layer.length === 0 && importRule.test(prelude)) {
              if (importsOpen) {
                importLayer(prelude);
              }
            } else if (
              layer.length === 0 &&
              layered === null &&
              !charsetRule.test(prelude)
            ) {
              importsOpen = false;
            }
          }
          index += 1;
          continue;
        }
        if (layer.length === 0) {
          importsOpen = false;
        }
        const close = blockEnd(block, end);
        // Only an at-rule or a list of root selectors is read further.
        const initial = css.charCodeAt(first);
        if (
          initial !== at &&
          initial !== 0x3a &&
          initial !== 0x68 &&
          initial !== 0x48
        ) {
          index = close + 1;
          continue;
        }
        const text = css.slice(first, block);
        const prelude = trimmed(
          text.includes("/*") ? withoutComments(first, block) : text,
        );
        if (atRule) {
          const layered = layerRule.exec(prelude);
          const names =
            layered === null
              ? undefined
              : layerNames(prelude.slice(layered[0].length), true);
          const [parts] = names ?? [];
          if (
            names !== undefined &&
            layer.length + (parts?.length ?? 1) <= depthLimit
          ) {
            rules(
              block + 1,
              close,
              parts === undefined
                ? [...layer, nextSibling(layer)]
                : layerPath(layer, parts),
            );
          }
        } else if (rootPrelude.test(prelude)) {
          const specificity = rootSpecificity(prelude);
          if (specificity > 0) {
            declarations(block + 1, close, layer, specificity);
          }
        }
        index = close + 1;
      }
    };

    rules(0, length, []);
  }

  return {
    customProperties: [...declared].map(([name, { raw }]) => ({
      name,
      value: clean(trimmed(raw), blueprintLimits.styleValueLength),
    })),
    truncated,
  };
}
