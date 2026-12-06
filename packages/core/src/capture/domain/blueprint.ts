import { isCanonicalUuidV7 } from "../../workspace/index.js";
import { CaptureValidationError } from "./capture-validation-error.js";
import {
  type CaptureLimitation,
  captureLimitations,
  type EvidenceKind,
  evidenceKinds,
  isSha256,
} from "./snapshot.js";

/** The blueprint schema version this code writes. */
export const blueprintSchemaVersion = 3;

/**
 * The blueprint schema versions this code reads. A stored blueprint keeps the
 * version it was derived with: version 1 has no layout, version 2 no tokens.
 */
export const blueprintSchemaVersions = [1, 2, 3] as const;

/** Bounds on what a blueprint holds. */
export const blueprintLimits = {
  /** Characters of the page title. */
  titleLength: 300,
  /** Characters of the page language tag. */
  languageLength: 35,
  /** Headings listed, in document order. */
  headings: 200,
  /** Characters of one heading's text. */
  headingLength: 200,
  /** Distinct same-origin link paths listed, in document order. */
  linkPaths: 100,
  /** Characters of one link path. */
  linkPathLength: 512,
  /** Most used colors listed. */
  colors: 16,
  /** Most used font families listed. */
  fontFamilies: 8,
  /** Most used font sizes listed. */
  fontSizes: 12,
  /** Most used font weights listed. */
  fontWeights: 8,
  /** Characters of one computed style value. */
  styleValueLength: 200,
  /** Rendered elements whose computed styles are counted. */
  styledElements: 50_000,
  /** Layout regions listed, in document order. */
  regions: 30,
  /** Flex and grid containers listed, largest first. */
  containers: 20,
  /** Most used values of each spacing list. */
  spacingValues: 12,
  /** Breakpoints listed, smallest first. */
  breakpoints: 20,
  /** Most used colors of each role in the palette. */
  paletteColors: 16,
  /** Most used text styles listed. */
  textStyles: 12,
  /** Values of the spacing scale. */
  spacingScale: 16,
  /** Most used corner radii listed. */
  radii: 12,
  /** Most used border widths listed. */
  borderWidths: 8,
  /** Most used box shadows listed. */
  shadows: 8,
  /** Custom properties listed, in declaration order. */
  customProperties: 100,
  /** Characters of one custom property name, its `--` included. */
  customPropertyNameLength: 100,
  /** Largest coordinate or size of a layout box, in CSS pixels. */
  coordinate: 100_000_000,
  /** Largest stored blueprint, in bytes of JSON. */
  contentBytes: 256 * 1024,
} as const;

/** HTML elements counted as landmarks. */
export const landmarkElements = [
  "header",
  "nav",
  "main",
  "aside",
  "footer",
  "form",
  "section",
  "article",
] as const;
export type LandmarkElement = (typeof landmarkElements)[number];

/** ARIA landmark roles counted. */
export const landmarkRoles = [
  "banner",
  "navigation",
  "main",
  "complementary",
  "contentinfo",
  "form",
  "region",
  "search",
] as const;
export type LandmarkRole = (typeof landmarkRoles)[number];

/** Form field kinds counted: input types, `select` and `textarea`. */
export const formFieldKinds = [
  "text",
  "search",
  "email",
  "url",
  "tel",
  "password",
  "number",
  "range",
  "date",
  "datetime-local",
  "month",
  "week",
  "time",
  "color",
  "checkbox",
  "radio",
  "file",
  "hidden",
  "select",
  "textarea",
] as const;
export type FormFieldKind = (typeof formFieldKinds)[number];

/** Elements whose text styles are named in the tokens. */
export const textStyleElements = [
  "body",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "a",
  "button",
  "li",
  "label",
] as const;
export type TextStyleElement = (typeof textStyleElements)[number];

/** Elements whose computed styles are recorded in full. */
export const styleSampleElements = ["body", "h1", "a", "button"] as const;
export type StyleSampleElement = (typeof styleSampleElements)[number];

/**
 * The computed properties a capture collects, in this order: those of the
 * style summary (`StyleValues`), those of the layout (`LayoutValues`), then
 * those only the tokens read (`TokenValues`).
 */
export const computedStyleProperties = [
  "color",
  "background-color",
  "border-color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "display",
  "position",
  "flex-direction",
  "flex-wrap",
  "grid-template-columns",
  "grid-template-rows",
  "row-gap",
  "column-gap",
  "justify-content",
  "align-items",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "letter-spacing",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "box-shadow",
] as const;

/** Computed values of one element, keyed like `computedStyleProperties`. */
export interface StyleValues {
  readonly color: string;
  readonly backgroundColor: string;
  readonly borderColor: string;
  readonly fontFamily: string;
  readonly fontSize: string;
  readonly fontWeight: string;
  readonly lineHeight: string;
}

/** Computed layout values of one element, keyed like `computedStyleProperties`. */
export interface LayoutValues {
  readonly display: string;
  readonly position: string;
  readonly flexDirection: string;
  readonly flexWrap: string;
  readonly gridTemplateColumns: string;
  readonly gridTemplateRows: string;
  readonly rowGap: string;
  readonly columnGap: string;
  readonly justifyContent: string;
  readonly alignItems: string;
  readonly marginTop: string;
  readonly marginRight: string;
  readonly marginBottom: string;
  readonly marginLeft: string;
  readonly paddingTop: string;
  readonly paddingRight: string;
  readonly paddingBottom: string;
  readonly paddingLeft: string;
}

/**
 * Computed values of one element that only the tokens read, keyed like
 * `computedStyleProperties`.
 */
export interface TokenValues {
  readonly letterSpacing: string;
  readonly borderTopWidth: string;
  readonly borderRightWidth: string;
  readonly borderBottomWidth: string;
  readonly borderLeftWidth: string;
  readonly borderTopLeftRadius: string;
  readonly borderTopRightRadius: string;
  readonly borderBottomRightRadius: string;
  readonly borderBottomLeftRadius: string;
  readonly boxShadow: string;
}

/** Elements whose boxes are listed as layout regions; of `h1`, the first. */
export const regionElements = [
  "header",
  "nav",
  "main",
  "aside",
  "footer",
  "section",
  "form",
  "h1",
] as const;
export type RegionElement = (typeof regionElements)[number];

/** `display` values counted one by one; any other counts as `other`. */
export const displayValues = [
  "block",
  "inline",
  "inline-block",
  "flex",
  "inline-flex",
  "grid",
  "inline-grid",
  "table",
] as const;
export type DisplayValue = (typeof displayValues)[number];

/** `position` values counted; `static`, the default, is not. */
export const positionValues = [
  "relative",
  "absolute",
  "fixed",
  "sticky",
] as const;
export type PositionValue = (typeof positionValues)[number];

/** The `display` values of flex and of grid containers. */
export const flexDisplays = ["flex", "inline-flex"] as const;
export const gridDisplays = ["grid", "inline-grid"] as const;

/** The media features a breakpoint is declared with. */
export const breakpointFeatures = ["min-width", "max-width"] as const;
export type BreakpointFeature = (typeof breakpointFeatures)[number];

/** What a blueprint does not show, beyond the snapshot's own limitations. */
export type BlueprintLimitation =
  | CaptureLimitation
  | "headings_truncated"
  | "links_truncated"
  | "styles_truncated"
  | "layout_truncated"
  | "tokens_truncated";

export const blueprintLimitations: readonly BlueprintLimitation[] = [
  ...captureLimitations,
  "headings_truncated",
  "links_truncated",
  "styles_truncated",
  "layout_truncated",
  "tokens_truncated",
];

/** The limitations a blueprint of schema version 2 can hold. */
const version2Limitations: readonly BlueprintLimitation[] =
  blueprintLimitations.filter(
    (limitation) => limitation !== "tokens_truncated",
  );

/** The limitations a blueprint of schema version 1 can hold. */
const version1Limitations: readonly BlueprintLimitation[] =
  version2Limitations.filter((limitation) => limitation !== "layout_truncated");

/** What no Foundation blueprint covers; stated in every one. */
export const notCovered = [
  "other_pages",
  "other_viewports",
  "other_states",
  "interactions",
  "hidden_content",
  "frames",
  "shadow_roots",
  "canvas_content",
] as const;

/** A value and how many rendered elements use it. */
export interface UsageCount {
  readonly value: string;
  readonly elements: number;
}

/** A box in page coordinates: whole CSS pixels from the page's top left. */
export interface LayoutBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A landmark element, or the first `h1`, and where it is. */
export interface LayoutRegion {
  readonly element: RegionElement;
  readonly box: LayoutBox;
  readonly display: string;
  readonly position: string;
}

/** What a flex or grid container lists besides its kind. */
export interface LayoutContainerFields {
  /** The name of its element, in lowercase. */
  readonly element: string;
  readonly box: LayoutBox;
  readonly rowGap: string;
  readonly columnGap: string;
  readonly justifyContent: string;
  readonly alignItems: string;
  /** How many rendered elements it holds directly. */
  readonly children: number;
}

/**
 * A flex container, with its direction and wrapping, or a grid container,
 * with the number of column and row tracks the browser resolved.
 */
export type LayoutContainer = LayoutContainerFields &
  (
    | {
        readonly display: (typeof flexDisplays)[number];
        readonly direction: string;
        readonly wrap: string;
        readonly columns: null;
        readonly rows: null;
      }
    | {
        readonly display: (typeof gridDisplays)[number];
        readonly direction: null;
        readonly wrap: null;
        readonly columns: number;
        readonly rows: number;
      }
  );

/**
 * A spacing value and how many times rendered elements use it: each side of
 * a margin or padding, and each direction of a gap, counts once.
 */
export interface SpacingCount {
  readonly value: string;
  readonly uses: number;
}

/**
 * A width that `@media` conditions of the captured style sheets declare: as
 * a minimum or a maximum, written with its unit (`px`, `em` or `rem`). It is
 * declared, not observed: no rule may depend on it.
 */
export interface Breakpoint {
  readonly feature: BreakpointFeature;
  readonly width: string;
  /** How many media conditions declare it. */
  readonly conditions: number;
}

/**
 * Where things are and how they are laid out, summarized: the page's size,
 * its regions, how elements are displayed and positioned, the largest flex
 * and grid containers, the most used spacing values and the declared
 * breakpoints.
 */
export interface BlueprintLayout {
  readonly page: {
    /** The size of the whole page, scrolled through: at least the viewport's. */
    readonly width: number;
    readonly height: number;
    /** Whether the page's content is wider than the viewport. */
    readonly horizontalOverflow: boolean;
  };
  readonly regions: readonly LayoutRegion[];
  /** Rendered elements by `display`. */
  readonly display: Readonly<Record<DisplayValue | "other", number>>;
  /** Rendered elements by `position`. */
  readonly positioned: Readonly<Record<PositionValue, number>>;
  readonly containers: readonly LayoutContainer[];
  readonly spacing: {
    readonly margin: readonly SpacingCount[];
    readonly padding: readonly SpacingCount[];
    readonly gap: readonly SpacingCount[];
  };
  readonly breakpoints: readonly Breakpoint[];
}

/** A combination of text values and the elements that use it. */
export interface TextStyle {
  readonly fontFamily: string;
  readonly fontSize: string;
  readonly fontWeight: string;
  readonly lineHeight: string;
  readonly letterSpacing: string;
  /** How many rendered elements use it. */
  readonly elements: number;
  /** Which of `textStyleElements` use it, in that order. */
  readonly usedBy: readonly TextStyleElement[];
}

/** A custom property the style sheets declare on the root. */
export interface CustomProperty {
  readonly name: string;
  readonly value: string;
}

/**
 * The design tokens of a page: the values its rendered elements use,
 * counted and grouped by what they style, and the custom properties its
 * style sheets declare on the root. Observed, never named or inferred.
 */
export interface BlueprintTokens {
  readonly colors: {
    readonly text: readonly UsageCount[];
    readonly background: readonly UsageCount[];
    readonly border: readonly UsageCount[];
  };
  readonly typography: readonly TextStyle[];
  /** Positive pixel values of margins, paddings and gaps, smallest first. */
  readonly spacing: readonly SpacingCount[];
  readonly radii: readonly UsageCount[];
  /** Each side counted. */
  readonly borderWidths: readonly SpacingCount[];
  readonly shadows: readonly UsageCount[];
  readonly customProperties: readonly CustomProperty[];
}

/** What a blueprint holds whatever its schema version. */
export interface BlueprintFields {
  readonly kind: "reference";
  readonly id: string;
  readonly projectId: string;
  /** The project's reference the page belongs to, or `null`. */
  readonly referenceId: string | null;
  readonly revision: 1;
  readonly target: {
    readonly url: string;
    readonly title: string;
    readonly language: string;
    readonly viewport: { readonly width: number; readonly height: number };
    readonly capturedAt: string;
    readonly state: "default";
  };
  readonly structure: {
    readonly headings: readonly {
      readonly level: number;
      readonly text: string;
    }[];
    readonly landmarks: {
      readonly elements: Readonly<Record<LandmarkElement, number>>;
      readonly roles: Readonly<Record<LandmarkRole, number>>;
    };
    readonly links: {
      readonly total: number;
      readonly sameOrigin: number;
      readonly otherOrigin: number;
      /** Links that are not `http` or `https`, such as `mailto:`. */
      readonly nonHttp: number;
      readonly sameOriginPaths: readonly string[];
    };
    readonly images: { readonly total: number; readonly withoutAlt: number };
    readonly forms: {
      readonly total: number;
      readonly fields: Readonly<Record<FormFieldKind, number>>;
      readonly buttons: number;
    };
  };
  readonly style: {
    readonly colors: readonly UsageCount[];
    readonly fontFamilies: readonly UsageCount[];
    readonly fontSizes: readonly UsageCount[];
    readonly fontWeights: readonly UsageCount[];
    readonly samples: readonly ({
      readonly element: StyleSampleElement;
    } & StyleValues)[];
  };
  readonly coverage: {
    readonly pages: 1;
    readonly viewports: readonly {
      readonly width: number;
      readonly height: number;
    }[];
    readonly states: readonly ["default"];
    readonly notCovered: readonly (typeof notCovered)[number][];
  };
  readonly limitations: readonly BlueprintLimitation[];
  readonly provenance: {
    readonly snapshotId: string;
    readonly evidence: readonly {
      readonly id: string;
      readonly kind: EvidenceKind;
      readonly sha256: string;
    }[];
    readonly producer: { readonly name: string; readonly version: string };
    readonly derivedAt: string;
  };
}

/** A blueprint derived before layout was: it has none. */
export interface BlueprintV1 extends BlueprintFields {
  readonly schemaVersion: 1;
}

/** A blueprint derived before tokens were: it has a layout only. */
export interface BlueprintV2 extends BlueprintFields {
  readonly schemaVersion: 2;
  readonly layout: BlueprintLayout;
}

/** A blueprint with its layout and tokens, as this code derives it. */
export interface BlueprintV3 extends BlueprintFields {
  readonly schemaVersion: 3;
  readonly layout: BlueprintLayout;
  readonly tokens: BlueprintTokens;
}

/**
 * A reference blueprint: what one snapshot shows of a page, derived once and
 * never rewritten, of schema version 1, 2 or 3. Plain data, as it is stored
 * and returned. Every text in it comes from the page, sanitized: it is
 * untrusted data, not instructions.
 */
export type Blueprint = BlueprintV1 | BlueprintV2 | BlueprintV3;

// ---------------------------------------------------------------------------
// Validation of stored or received blueprints. Written by hand: the core has
// no dependencies. Every check names no value from the input.

type Check = (value: unknown) => boolean;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** An object with exactly these keys, each passing its check. */
const exactly =
  (shape: Readonly<Record<string, Check>>): Check =>
  (value) => {
    if (!isRecord(value)) {
      return false;
    }
    const keys = Object.keys(value);
    const expected = Object.keys(shape);
    return (
      keys.length === expected.length &&
      expected.every(
        (key) =>
          Object.hasOwn(value, key) && (shape[key]?.(value[key]) ?? false),
      )
    );
  };

const text =
  (maximum: number): Check =>
  (value) =>
    typeof value === "string" && value.length <= maximum;
const count: Check = (value) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const positive: Check = (value) => count(value) && (value as number) > 0;
const coordinate: Check = (value) =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  Math.abs(value) <= blueprintLimits.coordinate;
const extent: Check = (value) =>
  count(value) && (value as number) <= blueprintLimits.coordinate;
const literal =
  (expected: unknown): Check =>
  (value) =>
    value === expected;
const oneOf =
  (allowed: readonly unknown[]): Check =>
  (value) =>
    allowed.includes(value);
const list =
  (item: Check, maximum: number, unique = false): Check =>
  (value) =>
    Array.isArray(value) &&
    value.length <= maximum &&
    value.every((entry) => item(entry)) &&
    (!unique || new Set(value).size === value.length);
const counts = (keys: readonly string[]): Check =>
  exactly(Object.fromEntries(keys.map((key) => [key, count])));
const uuid: Check = (value) =>
  typeof value === "string" && isCanonicalUuidV7(value);
// A real instant, written as `toISOString` writes it: lenient dates such
// as February 30 or 24:00 do not survive the round trip.
const timestamp: Check = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const viewport = exactly({ width: positive, height: positive });
const styleValue = text(blueprintLimits.styleValueLength);
const usage = exactly({ value: styleValue, elements: positive });
const box = exactly({
  x: coordinate,
  y: coordinate,
  width: extent,
  height: extent,
});
const containerFields = {
  element: styleValue,
  box,
  rowGap: styleValue,
  columnGap: styleValue,
  justifyContent: styleValue,
  alignItems: styleValue,
  children: count,
};
const flexContainer = exactly({
  ...containerFields,
  display: oneOf(flexDisplays),
  direction: styleValue,
  wrap: styleValue,
  columns: literal(null),
  rows: literal(null),
});
const gridContainer = exactly({
  ...containerFields,
  display: oneOf(gridDisplays),
  direction: literal(null),
  wrap: literal(null),
  columns: count,
  rows: count,
});
/** Values and how many times they are used, at most `maximum`. */
const scale = (maximum: number) =>
  list(exactly({ value: styleValue, uses: positive }), maximum);
const spacing = scale(blueprintLimits.spacingValues);
// A positive number of at most five digits and four decimals, written
// without leading or trailing zeros, then its unit.
const breakpointWidth: Check = (value) =>
  typeof value === "string" &&
  /^(?:[1-9]\d{0,4}(?:\.\d{0,3}[1-9])?|0\.\d{0,3}[1-9])(?:px|em|rem)$/.test(
    value,
  );

const layout = exactly({
  page: exactly({
    width: (value) => positive(value) && extent(value),
    height: (value) => positive(value) && extent(value),
    horizontalOverflow: (value) => typeof value === "boolean",
  }),
  regions: list(
    exactly({
      element: oneOf(regionElements),
      box,
      display: styleValue,
      position: styleValue,
    }),
    blueprintLimits.regions,
  ),
  display: counts([...displayValues, "other"]),
  positioned: counts(positionValues),
  containers: list(
    (value) => flexContainer(value) || gridContainer(value),
    blueprintLimits.containers,
  ),
  spacing: exactly({ margin: spacing, padding: spacing, gap: spacing }),
  breakpoints: list(
    exactly({
      feature: oneOf(breakpointFeatures),
      width: breakpointWidth,
      conditions: positive,
    }),
    blueprintLimits.breakpoints,
  ),
});

const palette = list(usage, blueprintLimits.paletteColors);

/** A custom property name: `--`, then ASCII letters, digits, `-` or `_`. */
export const customPropertyName = /^--[A-Za-z0-9_-]+$/;

const tokens = exactly({
  colors: exactly({ text: palette, background: palette, border: palette }),
  typography: list(
    exactly({
      fontFamily: styleValue,
      fontSize: styleValue,
      fontWeight: styleValue,
      lineHeight: styleValue,
      letterSpacing: styleValue,
      elements: positive,
      usedBy: list(oneOf(textStyleElements), textStyleElements.length, true),
    }),
    blueprintLimits.textStyles,
  ),
  spacing: scale(blueprintLimits.spacingScale),
  radii: list(usage, blueprintLimits.radii),
  borderWidths: scale(blueprintLimits.borderWidths),
  shadows: list(usage, blueprintLimits.shadows),
  customProperties: (value) =>
    list(
      exactly({
        name: (name) =>
          typeof name === "string" &&
          name.length <= blueprintLimits.customPropertyNameLength &&
          customPropertyName.test(name),
        value: styleValue,
      }),
      blueprintLimits.customProperties,
    )(value) &&
    new Set((value as { name: string }[]).map((entry) => entry.name)).size ===
      (value as unknown[]).length,
});

// The fields of every schema version but `schemaVersion`, `layout`,
// `tokens` and `limitations`.
const fields: Readonly<Record<string, Check>> = {
  kind: literal("reference"),
  id: uuid,
  projectId: uuid,
  referenceId: (value) => value === null || uuid(value),
  revision: literal(1),
  target: exactly({
    url: text(4096),
    title: text(blueprintLimits.titleLength),
    language: text(blueprintLimits.languageLength),
    viewport,
    capturedAt: timestamp,
    state: literal("default"),
  }),
  structure: exactly({
    headings: list(
      exactly({
        level: oneOf([1, 2, 3, 4, 5, 6]),
        text: text(blueprintLimits.headingLength),
      }),
      blueprintLimits.headings,
    ),
    landmarks: exactly({
      elements: counts(landmarkElements),
      roles: counts(landmarkRoles),
    }),
    links: exactly({
      total: count,
      sameOrigin: count,
      otherOrigin: count,
      nonHttp: count,
      sameOriginPaths: list(
        text(blueprintLimits.linkPathLength),
        blueprintLimits.linkPaths,
        true,
      ),
    }),
    images: exactly({ total: count, withoutAlt: count }),
    forms: exactly({
      total: count,
      fields: counts(formFieldKinds),
      buttons: count,
    }),
  }),
  style: exactly({
    colors: list(usage, blueprintLimits.colors),
    fontFamilies: list(usage, blueprintLimits.fontFamilies),
    fontSizes: list(usage, blueprintLimits.fontSizes),
    fontWeights: list(usage, blueprintLimits.fontWeights),
    samples: list(
      exactly({
        element: oneOf(styleSampleElements),
        color: styleValue,
        backgroundColor: styleValue,
        borderColor: styleValue,
        fontFamily: styleValue,
        fontSize: styleValue,
        fontWeight: styleValue,
        lineHeight: styleValue,
      }),
      styleSampleElements.length,
    ),
  }),
  coverage: exactly({
    pages: literal(1),
    viewports: (value) =>
      Array.isArray(value) && value.length === 1 && viewport(value[0]),
    states: (value) =>
      Array.isArray(value) && value.length === 1 && value[0] === "default",
    notCovered: list(oneOf(notCovered), notCovered.length, true),
  }),
  provenance: exactly({
    snapshotId: uuid,
    evidence: list(
      exactly({
        id: uuid,
        kind: oneOf(evidenceKinds),
        sha256: (value) => typeof value === "string" && isSha256(value),
      }),
      evidenceKinds.length,
    ),
    producer: exactly({ name: text(100), version: text(100) }),
    derivedAt: timestamp,
  }),
};

const isVersion1 = exactly({
  schemaVersion: literal(1),
  ...fields,
  limitations: list(
    oneOf(version1Limitations),
    version1Limitations.length,
    true,
  ),
});

const isVersion2 = exactly({
  schemaVersion: literal(2),
  ...fields,
  layout,
  limitations: list(
    oneOf(version2Limitations),
    version2Limitations.length,
    true,
  ),
});

const isVersion3 = exactly({
  schemaVersion: literal(3),
  ...fields,
  layout,
  tokens,
  limitations: list(
    oneOf(blueprintLimitations),
    blueprintLimitations.length,
    true,
  ),
});

/**
 * Checks that `value` is a blueprint this code can read: exactly the fields
 * of schema version 1, 2 or 3, within their bounds. Raises
 * `CaptureValidationError` with the code `invalid_blueprint` otherwise; an
 * unsupported schema version is rejected, never guessed.
 */
export function parseBlueprint(value: unknown): Blueprint {
  if (!isVersion1(value) && !isVersion2(value) && !isVersion3(value)) {
    throw new CaptureValidationError(
      "invalid_blueprint",
      "A blueprint must hold exactly the fields of schema version 1, 2 or 3, within their bounds.",
    );
  }

  return value as Blueprint;
}
