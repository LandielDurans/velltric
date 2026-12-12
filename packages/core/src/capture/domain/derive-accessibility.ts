import {
  type AccessibilityRole,
  accessibilityRoles,
  type AccessibilityValues,
  type BlueprintAccessibility,
  blueprintLimits,
  type ContrastExample,
  type LayoutBox,
  type NamedRole,
  namedRoles,
  type NameSource,
  nameSources,
  type SmallTarget,
  type StyleValues,
  type UnnamedNode,
  type WidgetRole,
  widgetRoles,
} from "./blueprint.js";
import type { LaidOutElement } from "./derive-layout.js";

/**
 * A node of the browser's accessibility tree, joined to its element and
 * without its name: the adapter keeps only whether it has one, and where it
 * came from.
 */
export interface AccessibleNode {
  /** Its computed role, as Chromium names it: `button`, `heading`. */
  readonly role: string;
  /** Where its accessible name came from, or `null` when it has none. */
  readonly name: NameSource | null;
  /** Its heading level, or `null` when it is not a heading. */
  readonly level: number | null;
  /** The name of its element, as the browser reports it: uppercase for HTML. */
  readonly element: string;
  /**
   * The position of its element among the rendered elements, or -1 when the
   * element is not rendered with a non-empty box.
   */
  readonly styled: number;
}

/** The values of one rendered element that accessibility reads. */
export interface ContrastElement
  extends
    Pick<StyleValues, "color" | "backgroundColor" | "fontSize" | "fontWeight">,
    Pick<LaidOutElement, "name" | "box" | "parent" | "display">,
    AccessibilityValues {
  /** Whether it holds a text node with more than whitespace. */
  readonly ownText: boolean;
}

/** What the accessibility section is derived from. */
export interface AccessibilitySource {
  /**
   * The accessibility tree's nodes of `accessibilityRoles`, in document
   * order, or `undefined` when the tree was not read.
   */
  readonly nodes: readonly AccessibleNode[] | undefined;
  /** Rendered elements in document order, within `styledElements`. */
  readonly elements: readonly ContrastElement[];
  /**
   * For a section, the rendered elements it is within, outermost first, each
   * parent a position in this list or -1, or `undefined` when they are not
   * known: what the backdrop, opacity and SVG content of `elements` without
   * a parent among them are read from. Absent for the whole page.
   */
  readonly context?: readonly ContrastElement[] | undefined;
  /**
   * The content of the page's first `color-scheme` meta element, as read;
   * `undefined` when it has none.
   */
  readonly pageScheme: string | undefined;
  /** A computed value or name from the page, sanitized and bounded. */
  readonly clean: (raw: string) => string;
}

/** The smallest target, in CSS pixels (WCAG 2.2, 2.5.8). */
export const targetSize = 24;

/** The contrast thresholds of normal and large text (WCAG 2, 1.4.3). */
export const contrastThresholds = { normal: 4.5, large: 3 } as const;

/** An sRGB color: channels from 0 to 255 and alpha from 0 to 1. */
interface Rgba {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly alpha: number;
}

const white: Rgba = { red: 255, green: 255, blue: 255, alpha: 1 };

/**
 * Whether the canvas behind the page is painted dark: when the color schemes
 * the page supports, its root element's `color-scheme` or, when that is
 * `normal`, its `color-scheme` meta element's, include `dark` but not
 * `light`. A capture prefers the light scheme, so a page that supports both
 * is painted light.
 */
export function darkCanvas(
  rootScheme: string | undefined,
  pageScheme: string | undefined,
): boolean {
  const tokens = (value: string | undefined) =>
    (value ?? "").toLowerCase().trim().split(/\s+/);
  const root = tokens(rootScheme);
  const schemes =
    root.includes("dark") || root.includes("light") ? root : tokens(pageScheme);
  return schemes.includes("dark") && !schemes.includes("light");
}

const channel = String.raw`\s*(\d{1,3}(?:\.\d+)?)\s*`;
/** `rgb(r, g, b)` or `rgba(r, g, b, a)`, as the browser computes sRGB. */
const rgbPattern = new RegExp(
  String.raw`^rgba?\(${channel},${channel},${channel}(?:,\s*(\d(?:\.\d+)?|\.\d+)\s*)?\)$`,
);

/**
 * A computed color in sRGB, or `undefined` for one in another form or
 * color space, such as `color(display-p3 …)` or `oklch(…)`.
 */
export function parseColor(color: string): Rgba | undefined {
  const match = rgbPattern.exec(color);
  if (match === null) {
    return undefined;
  }
  const [red, green, blue] = match.slice(1, 4).map(Number) as [
    number,
    number,
    number,
  ];
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  return red > 255 || green > 255 || blue > 255 || alpha > 1
    ? undefined
    : { red, green, blue, alpha };
}

/** `top` painted over the opaque `bottom`, as browsers blend in sRGB. */
function over(top: Rgba, bottom: Rgba): Rgba {
  const mix = (a: number, b: number) => a * top.alpha + b * (1 - top.alpha);
  return {
    red: mix(top.red, bottom.red),
    green: mix(top.green, bottom.green),
    blue: mix(top.blue, bottom.blue),
    alpha: 1,
  };
}

/** The relative luminance of an opaque color (WCAG 2). */
function luminance(color: Rgba): number {
  const linear = (value: number) => {
    const unit = value / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * linear(color.red) +
    0.7152 * linear(color.green) +
    0.0722 * linear(color.blue)
  );
}

/** The contrast ratio of two opaque colors, from 1 to 21 (WCAG 2). */
export function contrastRatio(first: Rgba, second: Rgba): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** An opaque color as `#rrggbb`, each channel rounded. */
function hex(color: Rgba): string {
  return `#${[color.red, color.green, color.blue]
    .map((value) => Math.round(value).toString(16).padStart(2, "0"))
    .join("")}`;
}

/** A font weight, as the browser computes it, or `undefined`. */
function weightOf(value: string): number | undefined {
  return /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : undefined;
}

/** A font size in pixels, as the browser computes it, or `undefined`. */
function pixels(value: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)px$/.exec(value);
  return match === null ? undefined : Number(match[1]);
}

/**
 * Whether text is large (WCAG 2): at least 18 points, 24 CSS pixels, or 14
 * points, 18.66 pixels, when bold.
 */
export function isLargeText(size: number, weight: number): boolean {
  return size >= 24 || (size >= 18.66 && weight >= 700);
}

/** A whole number of CSS pixels, within `blueprintLimits.coordinate`. */
function whole(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const limit = blueprintLimits.coordinate;
  return Math.max(-limit, Math.min(limit, Math.round(value))) || 0;
}

function boxOf(box: LaidOutElement["box"]): LayoutBox {
  return {
    x: whole(box.x),
    y: whole(box.y),
    width: Math.max(0, whole(box.width)),
    height: Math.max(0, whole(box.height)),
  };
}

const zeroCounts = <K extends string>(keys: readonly K[]): Record<K, number> =>
  Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;

const roles: ReadonlySet<string> = new Set(accessibilityRoles);
const named: ReadonlySet<string> = new Set(namedRoles);
const widgets: ReadonlySet<string> = new Set(widgetRoles);
const genericElements: ReadonlySet<string> = new Set(["div", "span"]);

/**
 * The background painted behind each element, or `undefined` where it
 * cannot be known: the element's own background color when it is opaque,
 * otherwise that color blended over its parent's backdrop, or over the
 * canvas at the root, unknown when it is dark. A background image or
 * gradient on the element hides what is behind; one whose parent comes after
 * it is taken as a root.
 */
function backdrops(
  elements: readonly ContrastElement[],
  canvas: Rgba | undefined,
): (Rgba | undefined)[] {
  const result: (Rgba | undefined)[] = [];
  elements.forEach((element, index) => {
    const color = parseColor(element.backgroundColor);
    if (element.backgroundImage !== "none" || color === undefined) {
      result.push(undefined);
      return;
    }
    if (color.alpha === 1) {
      result.push(color);
      return;
    }
    const base =
      element.parent >= 0 && element.parent < index
        ? result[element.parent]
        : canvas;
    result.push(base === undefined ? undefined : over(color, base));
  });
  return result;
}

/**
 * Whether each element is drawn with an opacity below 1, its own or an
 * ancestor's, or one that cannot be read.
 */
function faded(elements: readonly ContrastElement[]): boolean[] {
  const result: boolean[] = [];
  elements.forEach((element, index) => {
    const opacity = Number(element.opacity);
    result.push(
      !(opacity >= 1) ||
        (element.parent >= 0 &&
          element.parent < index &&
          result[element.parent] === true),
    );
  });
  return result;
}

/**
 * Whether each element is SVG content, which paints text with `fill` over
 * the shapes before it rather than with `color` over its ancestors.
 */
function inSvg(elements: readonly ContrastElement[]): boolean[] {
  const result: boolean[] = [];
  elements.forEach((element, index) => {
    result.push(
      element.name === "svg" ||
        (element.parent >= 0 &&
          element.parent < index &&
          result[element.parent] === true),
    );
  });
  return result;
}

/**
 * Derives the accessibility section: role counts, ARIA widgets on generic
 * elements, names by role and source, heading levels, and, from the
 * rendered elements, estimated text contrast and small targets. `null` when
 * the accessibility tree was not read. Linear in the nodes and elements,
 * apart from ranking the contrast examples.
 */
export function deriveAccessibility(source: AccessibilitySource): {
  accessibility: BlueprintAccessibility | null;
  /** Whether nodes beyond `blueprintLimits.accessibleNodes` were left out. */
  truncated: boolean;
} {
  if (source.nodes === undefined) {
    return { accessibility: null, truncated: false };
  }
  const truncated = source.nodes.length > blueprintLimits.accessibleNodes;
  const nodes = truncated
    ? source.nodes.slice(0, blueprintLimits.accessibleNodes)
    : source.nodes;
  const { elements, clean } = source;
  const limit = blueprintLimits.accessibilityExamples;
  // Cleaned before it is lowercased, so that a secret is still redacted.
  const elementName = (name: string) =>
    clean(name).replace(/[A-Z]/g, (letter) => letter.toLowerCase());

  const roleCounts = zeroCounts(accessibilityRoles);
  const genericWidgets = zeroCounts(widgetRoles);
  const namedCounts = zeroCounts(namedRoles);
  const unnamedCounts = zeroCounts(namedRoles);
  const sourceCounts = zeroCounts(nameSources);
  const unnamedExamples: UnnamedNode[] = [];
  const levels = [0, 0, 0, 0, 0, 0];
  let skipped = 0;
  let previousLevel: number | undefined;
  const small = zeroCounts(widgetRoles);
  const targetExamples: SmallTarget[] = [];

  for (const node of nodes) {
    if (!roles.has(node.role)) {
      continue;
    }
    const role = node.role as AccessibilityRole;
    roleCounts[role] += 1;
    const lower = node.element.toLowerCase();
    const styled =
      node.styled >= 0 && node.styled < elements.length
        ? elements[node.styled]
        : undefined;

    if (widgets.has(role) && genericElements.has(lower)) {
      genericWidgets[role as WidgetRole] += 1;
    }

    if (named.has(role)) {
      if (node.name === null) {
        unnamedCounts[role as NamedRole] += 1;
        if (unnamedExamples.length < limit) {
          unnamedExamples.push({
            role: role as NamedRole,
            element: elementName(node.element),
            box: styled === undefined ? null : boxOf(styled.box),
          });
        }
      } else {
        namedCounts[role as NamedRole] += 1;
        sourceCounts[node.name] += 1;
      }
    }

    if (
      role === "heading" &&
      node.level !== null &&
      Number.isSafeInteger(node.level) &&
      node.level >= 1
    ) {
      const level = node.level;
      const at = Math.min(level, 6) - 1;
      levels[at] = (levels[at] ?? 0) + 1;
      if (previousLevel !== undefined && level > previousLevel + 1) {
        skipped += 1;
      }
      previousLevel = level;
    }

    // Text links are exempt (WCAG 2.2, 2.5.8): those displayed inline.
    if (
      widgets.has(role) &&
      styled !== undefined &&
      !(role === "link" && styled.display === "inline") &&
      (styled.box.width < targetSize || styled.box.height < targetSize)
    ) {
      small[role as WidgetRole] += 1;
      if (targetExamples.length < limit) {
        targetExamples.push({
          role: role as WidgetRole,
          element: elementName(node.element),
          box: boxOf(styled.box),
        });
      }
    }
  }

  // Contrast of each element's own text with the background behind it. A
  // section's elements are read within those it is within, which are not
  // counted; when those are not known, neither is any of its contrast.
  const context = "context" in source ? source.context : [];
  const around = context ?? [];
  const within =
    around.length === 0
      ? elements
      : [
          ...around,
          ...elements.map((element) => ({
            ...element,
            parent:
              element.parent >= 0
                ? element.parent + around.length
                : around.length - 1,
          })),
        ];
  const root = within.find((element) => element.parent < 0);
  const behind = backdrops(
    within,
    darkCanvas(root?.colorScheme, source.pageScheme) ? undefined : white,
  ).slice(around.length);
  // Unknown ancestors may fade the section: its contrast is unknown.
  const fadedElements =
    context === undefined
      ? elements.map(() => true)
      : faded(within).slice(around.length);
  const svgElements = inSvg(within).slice(around.length);
  let checked = 0;
  let unknown = 0;
  const below = { normal: 0, large: 0 };
  const failing: { index: number; ratio: number; example: ContrastExample }[] =
    [];
  elements.forEach((element, index) => {
    if (!element.ownText || element.visibility !== "visible") {
      return;
    }
    const color = parseColor(element.color);
    if (color?.alpha === 0) {
      // Text nothing shows.
      return;
    }
    const background = behind[index];
    const size = pixels(element.fontSize);
    const weight = weightOf(element.fontWeight);
    if (
      color === undefined ||
      background === undefined ||
      fadedElements[index] === true ||
      svgElements[index] === true ||
      size === undefined ||
      weight === undefined
    ) {
      unknown += 1;
      return;
    }
    checked += 1;
    const text = color.alpha === 1 ? color : over(color, background);
    const ratio = contrastRatio(text, background);
    const large = isLargeText(size, weight);
    if (ratio >= contrastThresholds[large ? "large" : "normal"]) {
      return;
    }
    below[large ? "large" : "normal"] += 1;
    failing.push({
      index,
      ratio,
      example: {
        element: elementName(element.name),
        box: boxOf(element.box),
        color: hex(text),
        background: hex(background),
        ratio: Math.floor(ratio * 100) / 100,
        fontSize: clean(element.fontSize),
        fontWeight: clean(element.fontWeight),
        large,
      },
    });
  });

  return {
    accessibility: {
      roles: roleCounts,
      genericWidgets,
      names: {
        named: namedCounts,
        unnamed: unnamedCounts,
        sources: sourceCounts,
        examples: unnamedExamples,
      },
      headings: { levels, skipped },
      contrast: {
        checked,
        unknown,
        below,
        examples: failing
          .toSorted((a, b) => a.ratio - b.ratio || a.index - b.index)
          .slice(0, limit)
          .map((entry) => entry.example),
      },
      targets: { small, examples: targetExamples },
    },
    truncated,
  };
}
