import { blueprintLimits } from "./blueprint.js";
import {
  asciiLowercase,
  at,
  closerOf,
  cssText,
  openBrace,
  semicolon,
  trimmed,
} from "./css-text.js";

/**
 * How deep blocks are read: a rule nested deeper, in grouping rules or in
 * style rules, is skipped.
 */
const depthLimit = 32;

/** One step of a keyframes rule as declared: values raw, not yet cleaned. */
export interface DeclaredKeyframeStep {
  /** In percent, rounded to thousandths: `from` is 0, `to` 100. */
  readonly offsets: readonly number[];
  /** Property names in lowercase, but for a custom property. */
  readonly declarations: readonly {
    readonly property: string;
    readonly value: string;
  }[];
}

/** A keyframes rule as declared, its steps in order. */
export interface DeclaredKeyframes {
  readonly steps: readonly DeclaredKeyframeStep[];
  /** Whether steps, offsets or declarations past their bounds were left out. */
  readonly truncated: boolean;
}

/** The grouping rules whose blocks hold rules that are read. */
const groupingRules: ReadonlySet<string> = new Set([
  "media",
  "supports",
  "layer",
  "container",
  "scope",
  "starting-style",
]);

const keyframesRules: ReadonlySet<string> = new Set([
  "keyframes",
  "-webkit-keyframes",
]);

/** What can never name keyframes, as an identifier. */
const reservedNames: ReadonlySet<string> = new Set([
  "none",
  "initial",
  "inherit",
  "unset",
  "default",
  "revert",
  "revert-layer",
]);

/** A CSS escape: up to six hex digits and one space after them, or one character. */
const escape = String.raw`\\(?:[0-9A-Fa-f]{1,6}(?:\r\n|[ \t\n\r\f])?|[^\n\r\f0-9A-Fa-f])`;
const identifier = new RegExp(
  String.raw`^(?:--|-?(?:[A-Za-z_\u0080-\uffff]|${escape}))(?:[\w\u0080-\uffff-]|${escape})*$`,
);
const strings: Readonly<Record<string, RegExp>> = {
  '"': /^"(?:[^"\\\n\r\f]|\\[\s\S])*"$/,
  "'": /^'(?:[^'\\\n\r\f]|\\[\s\S])*'$/,
};
const escapes = new RegExp(
  String.raw`\\(?:([0-9A-Fa-f]{1,6})(?:\r\n|[ \t\n\r\f])?|(\r\n|[\n\r\f])|([\s\S]))`,
  "g",
);

/**
 * The text CSS reads from escapes: a code point by its hex digits, U+FFFD
 * for zero, a surrogate or one past U+10FFFF; nothing for an escaped line
 * break, which continues a string; the character itself otherwise.
 */
function unescaped(text: string): string {
  return text.replace(
    escapes,
    (_match, hex: string | undefined, _line, character: string | undefined) => {
      if (hex === undefined) {
        return character ?? "";
      }
      const code = Number.parseInt(hex, 16);
      return code === 0 || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff
        ? "\ufffd"
        : String.fromCodePoint(code);
    },
  );
}

/**
 * The name an animation or a keyframes rule gives, as CSS reads it, its
 * escapes decoded: an identifier, or the text of a string. `undefined` for
 * anything else, a reserved identifier included: such a name is not
 * matched.
 */
export function animationName(raw: string): string | undefined {
  const text = trimmed(raw);
  const string = strings[text.charAt(0)];
  if (string !== undefined) {
    return string.test(text) ? unescaped(text.slice(1, -1)) : undefined;
  }
  if (!identifier.test(text)) {
    return undefined;
  }
  const name = unescaped(text);
  return reservedNames.has(asciiLowercase(name)) ? undefined : name;
}

const percentage = /^\+?(\d+(?:\.\d+)?|\.\d+)(?:e([+-]?\d+))?%$/i;

/**
 * The offsets a keyframe selector list gives, in percent; `undefined` when
 * one selector is not `from`, `to` or a percentage from 0 to 100, which
 * makes CSS drop the step.
 */
function offsetsOf(selectors: string): number[] | undefined {
  const offsets: number[] = [];
  for (const selector of selectors.split(",")) {
    const text = asciiLowercase(trimmed(selector));
    let value: number;
    if (text === "from") {
      value = 0;
    } else if (text === "to") {
      value = 100;
    } else {
      const match = percentage.exec(text);
      value = match === null ? Number.NaN : Number.parseFloat(text);
    }
    if (!(value >= 0 && value <= 100)) {
      return undefined;
    }
    offsets.push(Math.round(value * 1000) / 1000);
  }
  return offsets;
}

const propertyName = /^(?:--[\w\u0080-￿-]+|-?[A-Za-z][A-Za-z0-9-]*)$/;

/**
 * Reads the main document's style sheets for motion: the keyframes rules
 * named in `wanted`, the last declared of each name winning, an
 * `@-webkit-keyframes` rule never over an `@keyframes` one, read at the
 * top level and within `@media`, `@supports`, `@layer`, `@container`,
 * `@scope` and `@starting-style`, whose conditions are not evaluated and
 * whose layer order is not applied; and how many `@media` rules, at any
 * depth, style rules' nested ones included, have a condition that names
 * `prefers-reduced-motion`. A step whose selector is not a list of `from`,
 * `to` or percentages is dropped, and so is an `!important` declaration, as
 * CSS drops them; at most `blueprintLimits.keyframeSteps` steps and offsets
 * and `blueprintLimits.keyframeDeclarations` declarations a step are kept.
 * Linear in the sheets' length for each level of nesting, at most
 * `depthLimit`.
 */
export function declaredMotion(
  sheets: readonly string[],
  wanted: ReadonlySet<string>,
): {
  readonly keyframes: ReadonlyMap<string, DeclaredKeyframes>;
  readonly reducedMotion: number;
} {
  const keyframes = new Map<string, DeclaredKeyframes>();
  // Names whose rule is unprefixed, which a prefixed one never replaces.
  const unprefixed = new Set<string>();
  let reducedMotion = 0;

  for (const css of sheets) {
    const { skipped, nextSignificant, blockEnd, withoutComments, afterSpace } =
      cssText(css);

    /**
     * Where the next rule or declaration from `index` starts and its block
     * or statement ends: its first character, the `{` of its block or -1,
     * the `;` that ends it or -1. An at-rule's prelude ends at a semicolon
     * or its block; in a style rule's block, so does a declaration;
     * elsewhere a qualified rule's prelude ends only at its block.
     */
    const nextItem = (index: number, end: number, style: boolean) => {
      const first = afterSpace(index, end);
      const ends = style || css.charCodeAt(first) === at;
      const brackets: number[] = [];
      for (let next = first; next < end;) {
        const after = skipped(next);
        if (after !== undefined) {
          next = after;
          continue;
        }
        const code = css.charCodeAt(next);
        if (brackets.length === 0 && code === openBrace) {
          return { first, block: next, statement: -1 };
        }
        if (brackets.length === 0 && code === semicolon && ends) {
          return { first, block: -1, statement: next };
        }
        const closer = closerOf(code);
        if (closer !== 0) {
          brackets.push(closer);
        } else if (code === brackets[brackets.length - 1]) {
          brackets.pop();
        }
        next = nextSignificant(next + 1);
      }
      return { first, block: -1, statement: -1 };
    };

    /**
     * The declarations of a keyframes step's block, between its braces:
     * each ends at a semicolon outside any bracket.
     */
    const declarationsOf = (start: number, end: number) => {
      const declarations: { property: string; value: string }[] = [];
      let truncated = false;
      const read = (from: number, to: number) => {
        const text = trimmed(withoutComments(from, to));
        const colon = text.indexOf(":");
        if (colon === -1) {
          return;
        }
        const name = trimmed(text.slice(0, colon));
        const value = trimmed(text.slice(colon + 1));
        if (
          !propertyName.test(name) ||
          value === "" ||
          /!\s*important$/i.test(value)
        ) {
          return;
        }
        if (declarations.length === blueprintLimits.keyframeDeclarations) {
          truncated = true;
          return;
        }
        declarations.push({
          property: name.startsWith("--") ? name : asciiLowercase(name),
          value,
        });
      };
      const brackets: number[] = [];
      let from = start;
      for (let index = nextSignificant(start); index < end;) {
        const after = skipped(index);
        if (after !== undefined) {
          index = after < end ? nextSignificant(after) : end;
          continue;
        }
        const code = css.charCodeAt(index);
        const closer = closerOf(code);
        if (closer !== 0) {
          brackets.push(closer);
        } else if (code === brackets[brackets.length - 1]) {
          brackets.pop();
        } else if (code === semicolon && brackets.length === 0) {
          read(from, index);
          from = index + 1;
        }
        index = nextSignificant(index + 1);
      }
      read(from, end);
      return { declarations, truncated };
    };

    /** The steps of a keyframes rule's block, between its braces. */
    const stepsOf = (start: number, end: number): DeclaredKeyframes => {
      const steps: DeclaredKeyframeStep[] = [];
      let truncated = false;
      for (let index = start; index < end;) {
        const { first, block, statement } = nextItem(index, end, false);
        if (block === -1) {
          if (statement === -1) {
            break;
          }
          index = statement + 1;
          continue;
        }
        const close = blockEnd(block, end);
        index = close + 1;
        const offsets = offsetsOf(withoutComments(first, block));
        if (offsets === undefined) {
          continue;
        }
        if (steps.length === blueprintLimits.keyframeSteps) {
          truncated = true;
          continue;
        }
        const read = declarationsOf(block + 1, close);
        truncated ||=
          read.truncated || offsets.length > blueprintLimits.keyframeSteps;
        steps.push({
          offsets: offsets.slice(0, blueprintLimits.keyframeSteps),
          declarations: read.declarations,
        });
      }
      return { steps, truncated };
    };

    /**
     * Reads the rules between `start` and `end`, `depth` blocks deep, in a
     * style rule's block when `style` is set, where keyframes are not
     * declared.
     */
    const rules = (
      start: number,
      end: number,
      depth: number,
      style: boolean,
    ) => {
      let index = start;
      // A byte order mark at the start of a sheet is not part of it.
      if (index === 0 && css.charCodeAt(0) === 0xfeff) {
        index = 1;
      }
      while (index < end) {
        index = afterSpace(index, end);
        // At the top level, CSS ignores these markers, kept by sheets once
        // hidden from old browsers.
        if (depth === 0 && css.startsWith("<!--", index)) {
          index += 4;
          continue;
        }
        if (depth === 0 && css.startsWith("-->", index)) {
          index += 3;
          continue;
        }
        const { first, block, statement } = nextItem(index, end, style);
        if (block === -1) {
          if (statement === -1) {
            break;
          }
          index = statement + 1;
          continue;
        }
        const close = blockEnd(block, end);
        index = close + 1;
        if (depth + 1 > depthLimit) {
          continue;
        }
        if (css.charCodeAt(first) !== at) {
          // A style rule's block may nest rules, `@media` among them.
          rules(block + 1, close, depth + 1, true);
          continue;
        }
        const text = css.slice(first, block);
        const prelude = trimmed(
          text.includes("/*") ? withoutComments(first, block) : text,
        );
        const keyword = /^@([\w-]+)/.exec(prelude)?.[1];
        const name = keyword === undefined ? "" : asciiLowercase(keyword);
        if (name === "media" && /prefers-reduced-motion/i.test(prelude)) {
          reducedMotion += 1;
        }
        if (groupingRules.has(name)) {
          rules(block + 1, close, depth + 1, style);
        } else if (
          keyframesRules.has(name) &&
          !style &&
          keyword !== undefined
        ) {
          const named = animationName(prelude.slice(keyword.length + 1));
          const prefixed = name !== "keyframes";
          if (
            named !== undefined &&
            wanted.has(named) &&
            !(prefixed && unprefixed.has(named))
          ) {
            keyframes.set(named, stepsOf(block + 1, close));
            if (!prefixed) {
              unprefixed.add(named);
            }
          }
        }
      }
    };

    rules(0, css.length, 0, false);
  }

  return { keyframes, reducedMotion };
}
