import {
  type BlueprintLayout,
  blueprintLimits,
  type DisplayValue,
  displayValues,
  flexDisplays,
  gridDisplays,
  type LayoutBox,
  type LayoutContainer,
  type LayoutRegion,
  type LayoutValues,
  type PositionValue,
  positionValues,
  type RegionElement,
  regionElements,
  type SpacingCount,
} from "./blueprint.js";
import { declaredBreakpoints } from "./media-breakpoints.js";
import type { Viewport } from "./snapshot.js";

/** A rendered element as the browser reports its layout. */
export interface LaidOutElement extends LayoutValues {
  /** As the browser reports it: uppercase for HTML. */
  readonly name: string;
  /** Its border box in page coordinates, in CSS pixels. */
  readonly box: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  /**
   * The position, in the same list, of its nearest rendered ancestor
   * element, or -1 when it has none.
   */
  readonly parent: number;
}

/** What a layout is derived from. */
export interface LayoutSource {
  /** Rendered elements in document order, within `styledElements`. */
  readonly elements: readonly LaidOutElement[];
  readonly viewport: Viewport;
  /** The size of the page's scrollable area, in CSS pixels. */
  readonly pageSize: { readonly width: number; readonly height: number };
  /**
   * The sanitized style sheets, each its own text, or `undefined` when they
   * were too large to read.
   */
  readonly css: readonly string[] | undefined;
  /** Whether HTML names are uppercase, as in an HTML document. */
  readonly htmlCase: boolean;
  /** A computed value or name from the page, sanitized and bounded. */
  readonly clean: (raw: string) => string;
}

const regions: ReadonlySet<string> = new Set(regionElements);
const displays: ReadonlySet<string> = new Set(displayValues);
const positions: ReadonlySet<string> = new Set(positionValues);
const flex: ReadonlySet<string> = new Set(flexDisplays);
const grid: ReadonlySet<string> = new Set(gridDisplays);
/** Spacing values that add no space, left out of the spacing scale. */
const noSpace: ReadonlySet<string> = new Set(["0px", "0", "auto", "normal"]);
/** Words of a track list that are not tracks. */
const notTracks: ReadonlySet<string> = new Set(["none", "subgrid", "masonry"]);

/** A whole number of CSS pixels, within `blueprintLimits.coordinate`. */
function whole(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const limit = blueprintLimits.coordinate;
  // `|| 0` turns -0 into 0.
  return Math.max(-limit, Math.min(limit, Math.round(value))) || 0;
}

/** A box as blueprints write it: whole CSS pixels, sizes never negative. */
export function boxOf(box: LaidOutElement["box"]): LayoutBox {
  return {
    x: whole(box.x),
    y: whole(box.y),
    width: Math.max(0, whole(box.width)),
    height: Math.max(0, whole(box.height)),
  };
}

/** A page dimension: whole pixels, rounded up, or the viewport's. */
function dimension(value: number, viewport: number): number {
  return Number.isFinite(value) && value > 0
    ? Math.min(blueprintLimits.coordinate, Math.ceil(value))
    : viewport;
}

/**
 * The number of tracks in a resolved `grid-template-columns` or
 * `grid-template-rows`: its sizes, without line names in brackets. A
 * function, such as `minmax()`, counts as one. A subgrid resolves to a group
 * of line names for each line it spans: `subgrid [] [] []` spans two tracks.
 */
export function trackCount(value: string): number {
  if (/^\s*subgrid(?![\w-])/i.test(value)) {
    return Math.max(0, value.split("[").length - 2);
  }
  let tracks = 0;
  let depth = 0;
  let names = false;
  let start = -1;
  const end = (at: number) => {
    if (start >= 0 && !notTracks.has(value.slice(start, at).toLowerCase())) {
      tracks += 1;
    }
    start = -1;
  };

  for (let index = 0; index < value.length; index += 1) {
    const character = value.charAt(index);
    if (names) {
      names = character !== "]";
      continue;
    }
    if (
      depth === 0 &&
      (character === "[" ||
        character === " " ||
        character === "\t" ||
        character === "\n")
    ) {
      end(index);
      names = character === "[";
      continue;
    }
    if (start < 0) {
      start = index;
    }
    if (character === "(") {
      depth += 1;
    } else if (character === ")" && depth > 0) {
      depth -= 1;
    }
  }
  end(value.length);
  return tracks;
}

/** The `limit` most used values, most used first, then by value. */
function mostUsed(
  counts: ReadonlyMap<string, number>,
  limit: number,
): SpacingCount[] {
  return [...counts]
    .toSorted(([a, usesA], [b, usesB]) =>
      usesA === usesB ? (a < b ? -1 : a > b ? 1 : 0) : usesB - usesA,
    )
    .slice(0, limit)
    .map(([value, uses]) => ({ value, uses }));
}

/**
 * The layout of a page from its rendered elements: its size, its regions,
 * how elements are displayed and positioned, the largest flex and grid
 * containers, the most used spacing values and the breakpoints its style
 * sheets declare. Pure and linear in the elements, apart from ranking the
 * containers; every value taken from the page goes through `clean`.
 * `truncated` tells that a list was cut at its bound.
 */
export function deriveLayout(source: LayoutSource): {
  readonly layout: BlueprintLayout;
  readonly truncated: boolean;
} {
  const { elements, viewport, clean } = source;
  let truncated = false;

  const width = dimension(source.pageSize.width, viewport.width);
  const height = dimension(source.pageSize.height, viewport.height);

  const listed: LayoutRegion[] = [];
  let firstHeading = true;
  const display = Object.fromEntries(
    [...displayValues, "other"].map((key) => [key, 0]),
  ) as Record<DisplayValue | "other", number>;
  const positioned = Object.fromEntries(
    positionValues.map((key) => [key, 0]),
  ) as Record<PositionValue, number>;
  const children = new Array<number>(elements.length).fill(0);
  const containers: number[] = [];
  const margins = new Map<string, number>();
  const paddings = new Map<string, number>();
  const gaps = new Map<string, number>();
  const space = (counts: Map<string, number>, raw: string) => {
    const value = clean(raw);
    if (value !== "" && !noSpace.has(value)) {
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  };

  elements.forEach((element, index) => {
    const { parent } = element;
    if (Number.isSafeInteger(parent) && parent >= 0 && parent < index) {
      children[parent] = (children[parent] ?? 0) + 1;
    }

    // In an HTML document, a lowercase name is not HTML's: SVG's, say.
    const name = element.name.toLowerCase();
    if (
      regions.has(name) &&
      (!source.htmlCase || element.name === element.name.toUpperCase()) &&
      (name !== "h1" || firstHeading)
    ) {
      firstHeading &&= name !== "h1";
      if (listed.length < blueprintLimits.regions) {
        listed.push({
          element: name as RegionElement,
          box: boxOf(element.box),
          display: clean(element.display),
          position: clean(element.position),
        });
      } else {
        truncated = true;
      }
    }

    if (displays.has(element.display)) {
      display[element.display as DisplayValue] += 1;
    } else {
      display.other += 1;
    }
    if (positions.has(element.position)) {
      positioned[element.position as PositionValue] += 1;
    }

    space(margins, element.marginTop);
    space(margins, element.marginRight);
    space(margins, element.marginBottom);
    space(margins, element.marginLeft);
    space(paddings, element.paddingTop);
    space(paddings, element.paddingRight);
    space(paddings, element.paddingBottom);
    space(paddings, element.paddingLeft);
    if (flex.has(element.display) || grid.has(element.display)) {
      containers.push(index);
      space(gaps, element.rowGap);
      space(gaps, element.columnGap);
    }
  });

  // The largest containers by area, then in document order.
  const area = (index: number) => {
    const box = elements[index]?.box;
    const rounded = box === undefined ? undefined : boxOf(box);
    return rounded === undefined ? 0 : rounded.width * rounded.height;
  };
  const largest = containers
    .map((index) => ({ index, area: area(index) }))
    .toSorted((a, b) => b.area - a.area || a.index - b.index)
    .slice(0, blueprintLimits.containers);
  if (containers.length > blueprintLimits.containers) {
    truncated = true;
  }
  const listedContainers = largest.flatMap(({ index }): LayoutContainer[] => {
    const element = elements[index];
    if (element === undefined) {
      return [];
    }
    const shared = {
      // Redacted as captured, since some secrets are told by their case;
      // then only ASCII letters are lowercased, which keeps its length.
      element: clean(element.name).replace(/[A-Z]/g, (letter) =>
        letter.toLowerCase(),
      ),
      box: boxOf(element.box),
    };
    const alignment = {
      rowGap: clean(element.rowGap),
      columnGap: clean(element.columnGap),
      justifyContent: clean(element.justifyContent),
      alignItems: clean(element.alignItems),
      children: children[index] ?? 0,
    };
    return [
      element.display === "flex" || element.display === "inline-flex"
        ? {
            ...shared,
            display: element.display,
            direction: clean(element.flexDirection),
            wrap: clean(element.flexWrap),
            columns: null,
            rows: null,
            ...alignment,
          }
        : {
            ...shared,
            display: element.display as (typeof gridDisplays)[number],
            direction: null,
            wrap: null,
            columns: trackCount(element.gridTemplateColumns),
            rows: trackCount(element.gridTemplateRows),
            ...alignment,
          },
    ];
  });

  const spacing = {
    margin: mostUsed(margins, blueprintLimits.spacingValues),
    padding: mostUsed(paddings, blueprintLimits.spacingValues),
    gap: mostUsed(gaps, blueprintLimits.spacingValues),
  };
  if (
    margins.size > blueprintLimits.spacingValues ||
    paddings.size > blueprintLimits.spacingValues ||
    gaps.size > blueprintLimits.spacingValues
  ) {
    truncated = true;
  }

  // Style sheets too large to read leave their breakpoints unknown.
  const declared =
    source.css === undefined
      ? { breakpoints: [], truncated: true }
      : declaredBreakpoints(source.css);

  return {
    layout: {
      page: { width, height, horizontalOverflow: width > viewport.width },
      regions: listed,
      display,
      positioned,
      containers: listedContainers,
      spacing,
      breakpoints: declared.breakpoints,
    },
    truncated: truncated || declared.truncated,
  };
}
