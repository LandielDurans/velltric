import {
  type Breakpoint,
  type BreakpointFeature,
  blueprintLimits,
} from "./blueprint.js";

/**
 * Distinct breakpoints counted at most. Real style sheets declare a few
 * dozen; past this many, new ones are left out and the list is cut.
 */
const distinctLimit = 1_000;

/** Longest media feature read, in characters; a longer one is not a width. */
const featureLength = 200;

/** Parentheses tracked inside one media query list; deeper ones are skipped. */
const depthLimit = 64;

/** CSS treats `em` and `rem` in media queries as the initial font size. */
const pixelsPerEm = 16;

// A sign and an exponent are allowed, as CSS allows them: `+6e2px`.
const number = String.raw`(\+?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)`;
const unit = "(px|em|rem)";
const comparison = "(<=?|>=?)";
/** `min-width: 48em` */
const named = new RegExp(
  String.raw`^(min|max)-width\s*:\s*${number}${unit}$`,
  "i",
);
/** `width >= 48em` */
const widthFirst = new RegExp(
  String.raw`^width\s*${comparison}\s*${number}${unit}$`,
  "i",
);
/** `48em <= width` */
const widthLast = new RegExp(
  String.raw`^${number}${unit}\s*${comparison}\s*width$`,
  "i",
);
/** `30em <= width < 48em` */
const between = new RegExp(
  String.raw`^${number}${unit}\s*${comparison}\s*width\s*${comparison}\s*${number}${unit}$`,
  "i",
);

const slash = 0x2f;
const star = 0x2a;
const backslash = 0x5c;
const at = 0x40;

// A byte order mark, kept by some sheets, counts as space.
const isSpace = (code: number) =>
  code === 0x20 ||
  code === 0x09 ||
  code === 0x0a ||
  code === 0x0c ||
  code === 0x0d ||
  code === 0xfeff;

const isNameCode = (code: number) =>
  (code >= 0x61 && code <= 0x7a) ||
  (code >= 0x41 && code <= 0x5a) ||
  (code >= 0x30 && code <= 0x39) ||
  code === 0x2d ||
  code === 0x5f ||
  code >= 0x80;

interface Counted {
  readonly feature: BreakpointFeature;
  readonly width: string;
  /** The width in CSS pixels, an `em` counting 16, for ordering. */
  readonly pixels: number;
  conditions: number;
}

/** Smallest first; at the same width, a maximum before a minimum. */
const smallestFirst = (a: Counted, b: Counted) =>
  a.pixels - b.pixels ||
  (a.feature === b.feature ? 0 : a.feature === "max-width" ? -1 : 1) ||
  (a.width < b.width ? -1 : a.width > b.width ? 1 : 0);

/**
 * The widths that the `@media` rules of a style sheet declare: each
 * `min-width` and `max-width` feature, and each `width` compared in range
 * syntax (`width >= 48em` declares a minimum, `width < 48em` a maximum), in
 * `px`, `em` or `rem`, with how many conditions declare it. Numbers lose
 * leading and trailing zeros and keep at most four decimals, and units are
 * lowercase; other units, `calc()` and escaped names are not read.
 *
 * The text is untrusted: each sheet is read once, from start to end, as
 * CSS reads it: comments and strings hold no rule, `<!--` and `-->` are
 * ignored, and `@media` counts only where a statement starts, not inside a
 * declaration's value. At most `blueprintLimits.breakpoints` are returned,
 * the most declared ones across the sheets, smallest first; `truncated`
 * tells that some were left out.
 */
export function declaredBreakpoints(sheets: string | readonly string[]): {
  readonly breakpoints: readonly Breakpoint[];
  readonly truncated: boolean;
} {
  const counted = new Map<string, Counted>();
  let truncated = false;

  const declare = (
    feature: BreakpointFeature,
    numberText: string,
    unitText: string,
  ) => {
    const value = Math.round(Number(numberText) * 10_000) / 10_000;
    if (!(value > 0 && value < 100_000)) {
      return;
    }
    const lower = unitText.toLowerCase();
    const width = `${String(value)}${lower}`;
    const key = `${feature} ${width}`;
    const known = counted.get(key);
    if (known !== undefined) {
      known.conditions += 1;
    } else if (counted.size < distinctLimit) {
      counted.set(key, {
        feature,
        width,
        pixels: lower === "px" ? value : value * pixelsPerEm,
        conditions: 1,
      });
    } else {
      truncated = true;
    }
  };

  /** Declares the width a media feature compares, if it is one. */
  const readFeature = (raw: string) => {
    const feature = raw
      .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const minimum = (operator: string, widthFirstSide: boolean) =>
      operator.startsWith(">") === widthFirstSide;

    let match = named.exec(feature);
    if (match !== null) {
      declare(
        match[1]?.toLowerCase() === "min" ? "min-width" : "max-width",
        match[2] ?? "",
        match[3] ?? "",
      );
      return;
    }
    match = widthFirst.exec(feature);
    if (match !== null) {
      declare(
        minimum(match[1] ?? "", true) ? "min-width" : "max-width",
        match[2] ?? "",
        match[3] ?? "",
      );
      return;
    }
    match = widthLast.exec(feature);
    if (match !== null) {
      declare(
        minimum(match[3] ?? "", false) ? "min-width" : "max-width",
        match[1] ?? "",
        match[2] ?? "",
      );
      return;
    }
    match = between.exec(feature);
    if (match !== null) {
      const ascending = (match[3] ?? "").startsWith("<");
      // Both comparisons point the same way, or the condition is invalid.
      if (ascending !== (match[4] ?? "").startsWith("<")) {
        return;
      }
      declare(
        ascending ? "min-width" : "max-width",
        match[1] ?? "",
        match[2] ?? "",
      );
      declare(
        ascending ? "max-width" : "min-width",
        match[5] ?? "",
        match[6] ?? "",
      );
    }
  };

  /** Reads one sheet, from where a statement starts. */
  const scan = (css: string) => {
    const length = css.length;

    /** The index after the comment that starts at `index`. */
    const afterComment = (index: number) => {
      const end = css.indexOf("*/", index + 2);
      return end === -1 ? length : end + 2;
    };

    /** The index after the string that starts at `index`. */
    const afterString = (index: number) => {
      const quote = css.charCodeAt(index);
      let next = index + 1;
      while (next < length) {
        const code = css.charCodeAt(next);
        if (code === quote) {
          return next + 1;
        }
        if (code === backslash) {
          next += 2;
        } else if (code === 0x0a || code === 0x0c || code === 0x0d) {
          // An unterminated string ends before the line break.
          return next;
        } else {
          next += 1;
        }
      }
      return length;
    };

    /**
     * Reads the media query list of an `@media` rule from `start`, declaring
     * the widths of its innermost parentheses, up to the `{`, `;` or `}` that
     * ends it. Returns where that is, so the scan goes on from there.
     */
    const readQueries = (start: number) => {
      const open: { start: number; nested: boolean }[] = [];
      let skipped = 0;
      let index = start;
      while (index < length) {
        const code = css.charCodeAt(index);
        if (code === slash && css.charCodeAt(index + 1) === star) {
          index = afterComment(index);
          continue;
        }
        if (code === 0x22 || code === 0x27) {
          index = afterString(index);
          continue;
        }
        if (code === backslash) {
          index += 2;
          continue;
        }
        if (code === 0x7b || code === 0x3b || code === 0x7d) {
          return index;
        }
        if (code === 0x28) {
          const outer = open.at(-1);
          if (outer !== undefined) {
            outer.nested = true;
          }
          if (open.length < depthLimit && skipped === 0) {
            open.push({ start: index + 1, nested: false });
          } else {
            skipped += 1;
          }
        } else if (code === 0x29) {
          if (skipped > 0) {
            skipped -= 1;
          } else {
            const group = open.pop();
            if (
              group !== undefined &&
              !group.nested &&
              index - group.start <= featureLength
            ) {
              readFeature(css.slice(group.start, index));
            }
          }
        }
        index += 1;
      }
      return length;
    };

    // Whether the scan is where a statement starts: at the start, or after a
    // block opens or closes or a statement ends.
    let statementStart = true;
    let index = 0;
    while (index < length) {
      const code = css.charCodeAt(index);
      if (code === slash && css.charCodeAt(index + 1) === star) {
        index = afterComment(index);
      } else if (code === 0x22 || code === 0x27) {
        index = afterString(index);
        statementStart = false;
      } else if (code === backslash) {
        index += 2;
        statementStart = false;
      } else if (css.startsWith("<!--", index)) {
        // CSS ignores these markers, kept by sheets once hidden from old
        // browsers.
        index += 4;
      } else if (code === 0x2d && css.startsWith("-->", index)) {
        index += 3;
      } else if (code === at) {
        let end = index + 1;
        while (end < length && isNameCode(css.charCodeAt(end))) {
          end += 1;
        }
        const media =
          statementStart &&
          end - index === 6 &&
          css.slice(index + 1, end).toLowerCase() === "media";
        index = media ? readQueries(end) : end;
        statementStart = false;
      } else {
        if (code === 0x7b || code === 0x7d || code === 0x3b) {
          statementStart = true;
        } else if (!isSpace(code)) {
          statementStart = false;
        }
        index += 1;
      }
    }
  };

  for (const sheet of typeof sheets === "string" ? [sheets] : sheets) {
    scan(sheet);
  }

  let chosen = [...counted.values()];
  if (chosen.length > blueprintLimits.breakpoints) {
    truncated = true;
    chosen = chosen
      .toSorted((a, b) => b.conditions - a.conditions || smallestFirst(a, b))
      .slice(0, blueprintLimits.breakpoints);
  }

  return {
    breakpoints: chosen.toSorted(smallestFirst).map((entry) => ({
      feature: entry.feature,
      width: entry.width,
      conditions: entry.conditions,
    })),
    truncated,
  };
}
