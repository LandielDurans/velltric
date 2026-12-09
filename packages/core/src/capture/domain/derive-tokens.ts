import {
  type BlueprintTokens,
  blueprintLimits,
  flexDisplays,
  gridDisplays,
  type LayoutValues,
  type SpacingCount,
  type StyleValues,
  type TextStyle,
  type TextStyleElement,
  textStyleElements,
  type TokenValues,
  type UsageCount,
} from "./blueprint.js";
import { declaredCustomProperties } from "./custom-properties.js";

/** The values of one rendered element that tokens are derived from. */
export interface TokenElement extends StyleValues, LayoutValues, TokenValues {
  /** As the browser reports it: uppercase for HTML. */
  readonly name: string;
}

/** What tokens are derived from. */
export interface TokenSource {
  /** Rendered elements in document order, within `styledElements`. */
  readonly elements: readonly TokenElement[];
  /**
   * The sanitized style sheets, each its own text, or `undefined` when they
   * were too large to read.
   */
  readonly css: readonly string[] | undefined;
  /** Whether HTML names are uppercase, as in an HTML document. */
  readonly htmlCase: boolean;
  /** A computed value from the page, sanitized and bounded. */
  readonly clean: (raw: string) => string;
  /** Text from the page, sanitized and cut to `limit`. */
  readonly cleanText: (raw: string, limit: number) => string;
}

const textElements: ReadonlySet<string> = new Set(textStyleElements);
const containers: ReadonlySet<string> = new Set([
  ...flexDisplays,
  ...gridDisplays,
]);

/** `rgb(255, 0, 0)`, as the browser computes an opaque sRGB color. */
const opaqueRgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/;

/** A positive length in pixels, as the browser computes it. */
const pixels = /^(\d+(?:\.\d+)?)px$/;

/** A zero length: `0px`, `0` or `0%`. */
const zero = /^0(?:px|%)?$/;

/**
 * A color as the palette lists it: an opaque sRGB color as `#rrggbb`; any
 * other, with transparency or in another color space, as computed.
 */
export function paletteColor(color: string): string {
  const match = opaqueRgb.exec(color);
  if (match === null) {
    return color;
  }
  const channels = match.slice(1, 4).map(Number);
  return channels.every((channel) => channel <= 255)
    ? `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`
    : color;
}

/** A color nothing shows: transparent, or of alpha zero. */
const invisible = (color: string) =>
  color === "transparent" ||
  /^rgba\([^)]*,\s*0\)$/.test(color) ||
  /\/\s*0\)$/.test(color);

/**
 * The values of a computed shorthand, split at spaces outside parentheses:
 * `rgb(0, 0, 0) red` holds two.
 */
function shorthandValues(value: string): string[] {
  const values: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const character = value.charAt(index);
    if (character === "(") {
      depth += 1;
    } else if (character === ")" && depth > 0) {
      depth -= 1;
    } else if (character === " " && depth === 0) {
      if (index > start) {
        values.push(value.slice(start, index));
      }
      start = index + 1;
    }
  }
  if (value.length > start) {
    values.push(value.slice(start));
  }
  return values;
}

/**
 * The colors of the four sides, top, right, bottom and left, of a computed
 * `border-color`, which lists one to four as the shorthand does; any other
 * count is taken as one color for every side.
 */
export function sideColors(borderColor: string): readonly string[] {
  const values = shorthandValues(borderColor);
  const [top, right, bottom, left] = values;
  if (top === undefined || values.length > 4) {
    return [borderColor, borderColor, borderColor, borderColor];
  }
  const horizontal = right ?? top;
  return [top, horizontal, bottom ?? top, left ?? horizontal];
}

/** A zero length or percentage. */
const zeroRadius = /^0(?:px|%)?$/;

/**
 * Four computed corner radii as one value, as `border-radius` writes them:
 * one radius when they are equal, otherwise the four, top left first, with
 * the vertical radii of elliptical corners after a slash, as in `8px / 4px`.
 * A corner with a zero radius either way is square, written `0px`.
 * `undefined` when every corner is square.
 */
export function radiusValue(computed: readonly string[]): string | undefined {
  const corners = computed.map((corner) =>
    corner.split(" ").some((radius) => zeroRadius.test(radius))
      ? "0px"
      : corner,
  );
  if (corners.every((corner) => corner === "0px")) {
    return undefined;
  }
  const [first] = corners;
  if (first !== undefined && corners.every((corner) => corner === first)) {
    const [horizontal, vertical, ...rest] = first.split(" ");
    return vertical === undefined || rest.length > 0
      ? first
      : `${horizontal ?? ""} / ${vertical}`;
  }
  const radii = corners.map((corner) => corner.split(" "));
  if (radii.some((radius) => radius.length > 2)) {
    return corners.join(" ");
  }
  const horizontal = radii.map((radius) => radius[0] ?? "").join(" ");
  return radii.every((radius) => radius.length === 1)
    ? horizontal
    : `${horizontal} / ${radii.map((radius) => radius[1] ?? radius[0] ?? "").join(" ")}`;
}

const add = (counts: Map<string, number>, key: string) =>
  counts.set(key, (counts.get(key) ?? 0) + 1);

/** The `limit` most counted keys, most counted first, then by key. */
function ranked(
  counts: ReadonlyMap<string, number>,
  limit: number,
): [string, number][] {
  return [...counts]
    .toSorted(([a, countA], [b, countB]) =>
      countA === countB ? (a < b ? -1 : a > b ? 1 : 0) : countB - countA,
    )
    .slice(0, limit);
}

const usages = (
  counts: ReadonlyMap<string, number>,
  limit: number,
): UsageCount[] =>
  ranked(counts, limit).map(([value, elements]) => ({ value, elements }));

const uses = (
  counts: ReadonlyMap<string, number>,
  limit: number,
): SpacingCount[] =>
  ranked(counts, limit).map(([value, count]) => ({ value, uses: count }));

interface CountedStyle {
  readonly style: Omit<TextStyle, "elements" | "usedBy">;
  elements: number;
  readonly usedBy: Set<TextStyleElement>;
}

/**
 * The design tokens of a page from its rendered elements and style sheets:
 * the palette by role, the text styles, the spacing scale, radii, border
 * widths, shadows and the custom properties declared on the root. Pure and
 * linear in the elements and the style sheets; every value taken from the
 * page goes through `clean` or `cleanText`. `truncated` tells that a list
 * was cut at its bound, or that the style sheets could not be read.
 */
export function deriveTokens(source: TokenSource): {
  readonly tokens: BlueprintTokens;
  readonly truncated: boolean;
} {
  const { elements, clean } = source;
  const text = new Map<string, number>();
  const background = new Map<string, number>();
  const border = new Map<string, number>();
  const styles = new Map<string, CountedStyle>();
  const spacing = new Map<string, number>();
  const radii = new Map<string, number>();
  const borderWidths = new Map<string, number>();
  const shadows = new Map<string, number>();

  const space = (raw: string) => {
    const value = clean(raw);
    if (Number(pixels.exec(value)?.[1] ?? 0) > 0) {
      add(spacing, value);
    }
  };

  for (const element of elements) {
    const color = clean(element.color);
    if (color !== "") {
      add(text, paletteColor(color));
    }
    const backgroundColor = clean(element.backgroundColor);
    if (backgroundColor !== "" && !invisible(backgroundColor)) {
      add(background, paletteColor(backgroundColor));
    }

    // Only a side with a width shows its color: a side whose style is
    // `none` computes a width of zero.
    const widths = [
      element.borderTopWidth,
      element.borderRightWidth,
      element.borderBottomWidth,
      element.borderLeftWidth,
    ].map((width) => clean(width));
    const sides = sideColors(clean(element.borderColor));
    const drawn = new Set<string>();
    widths.forEach((width, side) => {
      if (width === "" || zero.test(width)) {
        return;
      }
      add(borderWidths, width);
      const sideColor = sides[side] ?? "";
      if (sideColor !== "" && !invisible(sideColor)) {
        drawn.add(paletteColor(sideColor));
      }
    });
    for (const sideColor of drawn) {
      add(border, sideColor);
    }

    const style = {
      fontFamily: clean(element.fontFamily),
      fontSize: clean(element.fontSize),
      fontWeight: clean(element.fontWeight),
      lineHeight: clean(element.lineHeight),
      letterSpacing: clean(element.letterSpacing),
    };
    const key = JSON.stringify([
      style.fontFamily,
      style.fontSize,
      style.fontWeight,
      style.lineHeight,
      style.letterSpacing,
    ]);
    let counted = styles.get(key);
    if (counted === undefined) {
      counted = { style, elements: 0, usedBy: new Set() };
      styles.set(key, counted);
    }
    counted.elements += 1;
    // In an HTML document, a lowercase name is not HTML's: SVG's, say.
    const name = element.name.toLowerCase();
    if (
      textElements.has(name) &&
      (!source.htmlCase || element.name === element.name.toUpperCase())
    ) {
      counted.usedBy.add(name as TextStyleElement);
    }

    space(element.marginTop);
    space(element.marginRight);
    space(element.marginBottom);
    space(element.marginLeft);
    space(element.paddingTop);
    space(element.paddingRight);
    space(element.paddingBottom);
    space(element.paddingLeft);
    if (containers.has(element.display)) {
      space(element.rowGap);
      space(element.columnGap);
    }

    const radius = radiusValue(
      [
        element.borderTopLeftRadius,
        element.borderTopRightRadius,
        element.borderBottomRightRadius,
        element.borderBottomLeftRadius,
      ].map((corner) => clean(corner)),
    );
    if (radius !== undefined) {
      add(radii, clean(radius));
    }

    const shadow = clean(element.boxShadow);
    if (shadow !== "" && shadow !== "none") {
      add(shadows, shadow);
    }
  }

  const typography = [...styles.entries()]
    .toSorted(([keyA, a], [keyB, b]) =>
      a.elements === b.elements
        ? keyA < keyB
          ? -1
          : keyA > keyB
            ? 1
            : 0
        : b.elements - a.elements,
    )
    .slice(0, blueprintLimits.textStyles)
    .map(([, counted]) => ({
      ...counted.style,
      elements: counted.elements,
      usedBy: textStyleElements.filter((name) => counted.usedBy.has(name)),
    }));

  // The most used spacing values, then smallest first.
  const smallest = ([a]: [string, number], [b]: [string, number]) =>
    Number.parseFloat(a) - Number.parseFloat(b) || (a < b ? -1 : a > b ? 1 : 0);
  const scale = [...spacing]
    .toSorted((a, b) => b[1] - a[1] || smallest(a, b))
    .slice(0, blueprintLimits.spacingScale)
    .toSorted(smallest)
    .map(([value, count]) => ({ value, uses: count }));

  // Style sheets too large to read leave their custom properties unknown.
  const declared =
    source.css === undefined
      ? { customProperties: [], truncated: true }
      : declaredCustomProperties(source.css, source.cleanText);

  const bounded: readonly [ReadonlyMap<unknown, unknown>, number][] = [
    [text, blueprintLimits.paletteColors],
    [background, blueprintLimits.paletteColors],
    [border, blueprintLimits.paletteColors],
    [styles, blueprintLimits.textStyles],
    [spacing, blueprintLimits.spacingScale],
    [radii, blueprintLimits.radii],
    [borderWidths, blueprintLimits.borderWidths],
    [shadows, blueprintLimits.shadows],
  ];

  return {
    tokens: {
      colors: {
        text: usages(text, blueprintLimits.paletteColors),
        background: usages(background, blueprintLimits.paletteColors),
        border: usages(border, blueprintLimits.paletteColors),
      },
      typography,
      spacing: scale,
      radii: usages(radii, blueprintLimits.radii),
      borderWidths: uses(borderWidths, blueprintLimits.borderWidths),
      shadows: usages(shadows, blueprintLimits.shadows),
      customProperties: declared.customProperties,
    },
    truncated:
      declared.truncated ||
      bounded.some(([counts, limit]) => counts.size > limit),
  };
}
