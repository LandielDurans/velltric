import { isCanonicalUuidV7 } from "../../workspace/index.js";
import { CaptureValidationError } from "./capture-validation-error.js";
import {
  type CaptureLimitation,
  captureLimitations,
  type EvidenceKind,
  evidenceKinds,
  isSha256,
} from "./snapshot.js";
import { reportedOrigins } from "./sanitize.js";
import { isSectionSelector } from "./section.js";

/** The blueprint schema version this code writes. */
export const blueprintSchemaVersion = 9;

/**
 * The blueprint schema versions this code reads. A stored blueprint keeps the
 * version it was derived with: version 1 has no layout, version 2 no tokens,
 * version 3 no accessibility, version 4 no components, version 5 no states,
 * version 6 no section, version 7 no motion, version 8 no network.
 */
export const blueprintSchemaVersions = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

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
  /**
   * Elements of the main document above which the accessibility tree is not
   * read: on such a page it takes seconds and tens of megabytes.
   */
  accessibilityElements: 50_000,
  /** Nodes of the accessibility tree read. */
  accessibleNodes: 50_000,
  /** Examples of each accessibility list. */
  accessibilityExamples: 20,
  /** Components listed, highest ranked first. */
  components: 20,
  /** Instances a repeated shape needs to be a component. */
  componentInstances: 3,
  /** Instance boxes listed for each component, in document order. */
  componentBoxes: 5,
  /** Class names listed for each component. */
  componentClasses: 3,
  /** Characters of one class name. */
  classNameLength: 32,
  /** Characters of a component's outline. */
  outlineLength: 200,
  /** Interactive elements a state is forced on, in document order. */
  stateTargets: 500,
  /** Groups of changed elements listed for each state, most elements first. */
  stateGroups: 30,
  /** Boxes listed for each group and for revealed elements, in document order. */
  stateBoxes: 5,
  /**
   * Bytes of JSON the groups listed for a state may take, so that the states
   * keep the blueprint within `contentBytes`: groups past it are left out.
   */
  stateBytes: 32 * 1024,
  /** Groups of elements listed for each kind of motion, most elements first. */
  motionGroups: 30,
  /** Boxes listed for each motion group, in document order. */
  motionBoxes: 5,
  /** Transitions or animations listed for one group, as its elements list them. */
  motionEntries: 20,
  /** Keyframes rules listed, most used first. */
  keyframes: 30,
  /** Steps listed for one keyframes rule, and offsets for one step, as declared. */
  keyframeSteps: 10,
  /** Declarations listed for one step of a keyframes rule, as declared. */
  keyframeDeclarations: 20,
  /** Running animations read from the browser. */
  runningAnimations: 2_000,
  /** Most used durations and easings listed. */
  motionScale: 10,
  /**
   * Largest duration or delay, in milliseconds either way, and largest
   * iteration count, a motion lists.
   */
  motionTime: 1_000_000_000,
  /**
   * Bytes of JSON each motion list may take, the transition groups, the
   * animation groups, the keyframes and the running groups, so that motion
   * keeps the blueprint within `contentBytes`: entries past it are left out.
   */
  motionBytes: 8 * 1024,
  /** Requests of a page read from the browser, from its navigation on. */
  networkRequests: 5_000,
  /** Origins listed, most bytes first. */
  networkOrigins: 20,
  /** Largest resources listed. */
  networkResources: 10,
  /** Characters of one resource's path. */
  networkPathLength: 200,
  /** Characters of one resource's MIME type. */
  mimeTypeLength: 100,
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

/** Roles of form controls in the accessibility tree. */
export const formControlRoles = [
  "textbox",
  "searchbox",
  "checkbox",
  "radio",
  "combobox",
  "listbox",
  "slider",
  "spinbutton",
  "switch",
] as const;
export type FormControlRole = (typeof formControlRoles)[number];

/** Computed roles counted in the accessibility tree, as Chromium names them. */
export const accessibilityRoles = [
  ...landmarkRoles,
  "heading",
  "link",
  "button",
  "image",
  ...formControlRoles,
  "dialog",
  "list",
  "table",
  "tablist",
  "tab",
  "menu",
  "menuitem",
] as const;
export type AccessibilityRole = (typeof accessibilityRoles)[number];

/** Roles whose nodes need an accessible name. */
export const namedRoles = [
  "link",
  "button",
  "image",
  ...formControlRoles,
  "dialog",
  "tab",
] as const;
export type NamedRole = (typeof namedRoles)[number];

/** Interactive roles: those of ARIA widgets and of targets. */
export const widgetRoles = [
  "link",
  "button",
  ...formControlRoles,
  "tab",
  "menuitem",
] as const;
export type WidgetRole = (typeof widgetRoles)[number];

/**
 * Where an accessible name came from: the node's contents, an attribute
 * (`aria-label`, `alt`, `title`, `value`), a related element (`<label>`,
 * `aria-labelledby`, a caption), a placeholder alone, or another source.
 */
export const nameSources = [
  "contents",
  "attribute",
  "related_element",
  "placeholder",
  "other",
] as const;
export type NameSource = (typeof nameSources)[number];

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
 * style summary (`StyleValues`), those of the layout (`LayoutValues`), those
 * only the tokens read (`TokenValues`), those only accessibility reads
 * (`AccessibilityValues`), then those only motion reads (`MotionValues`).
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
  "background-image",
  "opacity",
  "visibility",
  "color-scheme",
  "transition-property",
  "transition-duration",
  "transition-timing-function",
  "transition-delay",
  "animation-name",
  "animation-duration",
  "animation-timing-function",
  "animation-delay",
  "animation-iteration-count",
  "animation-direction",
  "animation-fill-mode",
  "animation-play-state",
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

/**
 * Computed values of one element that only accessibility reads, keyed like
 * `computedStyleProperties`.
 */
export interface AccessibilityValues {
  readonly backgroundImage: string;
  readonly opacity: string;
  readonly visibility: string;
  readonly colorScheme: string;
}

/**
 * Computed values of one element that only motion reads, keyed like
 * `computedStyleProperties`: each a comma-separated list, as the browser
 * writes it.
 */
export interface MotionValues {
  readonly transitionProperty: string;
  readonly transitionDuration: string;
  readonly transitionTimingFunction: string;
  readonly transitionDelay: string;
  readonly animationName: string;
  readonly animationDuration: string;
  readonly animationTimingFunction: string;
  readonly animationDelay: string;
  readonly animationIterationCount: string;
  readonly animationDirection: string;
  readonly animationFillMode: string;
  readonly animationPlayState: string;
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
  | "tokens_truncated"
  | "accessibility_not_captured"
  | "accessibility_truncated"
  | "components_truncated"
  | "states_not_captured"
  | "states_truncated"
  | "motion_truncated"
  | "running_animations_not_captured"
  | "network_truncated"
  | "network_not_captured";

export const blueprintLimitations: readonly BlueprintLimitation[] = [
  ...captureLimitations,
  "headings_truncated",
  "links_truncated",
  "styles_truncated",
  "layout_truncated",
  "tokens_truncated",
  "accessibility_not_captured",
  "accessibility_truncated",
  "components_truncated",
  "states_not_captured",
  "states_truncated",
  "motion_truncated",
  "running_animations_not_captured",
  "network_truncated",
  "network_not_captured",
];

/** The limitations a blueprint of schema version 8 can hold. */
const version8Limitations: readonly BlueprintLimitation[] =
  blueprintLimitations.filter(
    (limitation) =>
      limitation !== "network_truncated" &&
      limitation !== "network_not_captured",
  );

/** The limitations a blueprint of schema version 6 or 7 can hold. */
const version7Limitations: readonly BlueprintLimitation[] =
  version8Limitations.filter(
    (limitation) =>
      limitation !== "motion_truncated" &&
      limitation !== "running_animations_not_captured",
  );

/** The limitations a blueprint of schema version 5 can hold. */
const version5Limitations: readonly BlueprintLimitation[] =
  version7Limitations.filter(
    (limitation) =>
      limitation !== "states_not_captured" && limitation !== "states_truncated",
  );

/** The limitations a blueprint of schema version 4 can hold. */
const version4Limitations: readonly BlueprintLimitation[] =
  version5Limitations.filter(
    (limitation) => limitation !== "components_truncated",
  );

/** The limitations a blueprint of schema version 3 can hold. */
const version3Limitations: readonly BlueprintLimitation[] =
  version4Limitations.filter(
    (limitation) =>
      limitation !== "accessibility_not_captured" &&
      limitation !== "accessibility_truncated",
  );

/** The limitations a blueprint of schema version 2 can hold. */
const version2Limitations: readonly BlueprintLimitation[] =
  version3Limitations.filter((limitation) => limitation !== "tokens_truncated");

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
  "outside_section",
] as const;

/** What a blueprint of schema version 1 to 6, never of a section, leaves out. */
const pageNotCovered = notCovered.filter(
  (entry) => entry !== "outside_section",
);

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

/** A node without an accessible name, and its element's box if it has one. */
export interface UnnamedNode {
  readonly role: NamedRole;
  /** The name of its element, in lowercase. */
  readonly element: string;
  readonly box: LayoutBox | null;
}

/** Text whose contrast with the background behind it is below the threshold. */
export interface ContrastExample {
  /** The name of the element whose own text it is, in lowercase. */
  readonly element: string;
  readonly box: LayoutBox;
  /** The text color and the background behind it, as `#rrggbb`. */
  readonly color: string;
  readonly background: string;
  /** The contrast ratio, rounded down to two decimals. */
  readonly ratio: number;
  readonly fontSize: string;
  readonly fontWeight: string;
  /** Whether the text is large, so that its threshold is 3:1. */
  readonly large: boolean;
}

/** An interactive node whose box is smaller than 24 × 24 CSS pixels. */
export interface SmallTarget {
  readonly role: WidgetRole;
  /** The name of its element, in lowercase. */
  readonly element: string;
  readonly box: LayoutBox;
}

/**
 * What the browser's accessibility tree exposes of a page, counted, with
 * estimated text contrast and target sizes. Observations, not a conformance
 * audit; accessible names themselves are never recorded.
 */
export interface BlueprintAccessibility {
  /** Nodes by computed role. */
  readonly roles: Readonly<Record<AccessibilityRole, number>>;
  /** Interactive roles given to `div` and `span` elements, by role. */
  readonly genericWidgets: Readonly<Record<WidgetRole, number>>;
  readonly names: {
    /** Nodes with an accessible name, by role. */
    readonly named: Readonly<Record<NamedRole, number>>;
    /** Nodes without one, by role. */
    readonly unnamed: Readonly<Record<NamedRole, number>>;
    /** Where the names of the named nodes came from. */
    readonly sources: Readonly<Record<NameSource, number>>;
    /** The first unnamed nodes, in document order. */
    readonly examples: readonly UnnamedNode[];
  };
  readonly headings: {
    /** Headings by level, 1 to 6; the last counts deeper levels too. */
    readonly levels: readonly number[];
    /** Headings more than one level below the heading before them. */
    readonly skipped: number;
  };
  readonly contrast: {
    /** Elements with text of their own whose contrast was estimated. */
    readonly checked: number;
    /** Elements with text of their own whose contrast could not be. */
    readonly unknown: number;
    /** Checked elements below 4.5:1, or 3:1 for large text. */
    readonly below: { readonly normal: number; readonly large: number };
    /** The lowest ratios below the threshold, lowest first. */
    readonly examples: readonly ContrastExample[];
  };
  readonly targets: {
    /** Interactive nodes smaller than 24 × 24, inline links apart, by role. */
    readonly small: Readonly<Record<WidgetRole, number>>;
    /** The first small targets, in document order. */
    readonly examples: readonly SmallTarget[];
  };
}

/** The least and greatest of a measure across a component's instances. */
export interface Extent {
  readonly min: number;
  readonly max: number;
}

/**
 * Computed values of a component's root, each as every instance has it, or
 * `null` when instances differ. Colors as the palette writes them, padding
 * and border width as their shorthands, radii as `border-radius`.
 */
export interface ComponentStyles {
  readonly backgroundColor: string | null;
  readonly color: string | null;
  readonly fontSize: string | null;
  readonly fontWeight: string | null;
  readonly padding: string | null;
  readonly borderWidth: string | null;
  readonly borderRadius: string | null;
  readonly boxShadow: string | null;
}

/**
 * A structure the page repeats: rendered elements whose subtrees have the
 * same shape. Inferred from the page, not a component of its source.
 */
export interface BlueprintComponent {
  /** `component-1`, `component-2` and so on, by rank. */
  readonly id: string;
  /** The name of its root element, in lowercase. */
  readonly element: string;
  /** The role every instance's root has in the accessibility tree, if one. */
  readonly role: AccessibilityRole | null;
  /**
   * Its root and the root's children by name, a child repeated in a row
   * marked `+`: `ul > (li+)`. At most `outlineLength` characters.
   */
  readonly outline: string;
  /** Class names every instance's root has, filtered. */
  readonly classes: readonly string[];
  /** How many times the page holds it. */
  readonly instances: number;
  /** Rendered elements in one instance. */
  readonly elements: Extent;
  /** The distinct elements that hold its instances, by their display. */
  readonly parents: {
    readonly total: number;
    readonly grid: number;
    readonly flex: number;
    readonly other: number;
  };
  /** Instance widths and heights, in CSS pixels. */
  readonly width: Extent;
  readonly height: Extent;
  /** The first instances' boxes, in document order. */
  readonly boxes: readonly LayoutBox[];
  readonly styles: ComponentStyles;
}

/** The structures a page repeats, inferred, highest ranked first. */
export interface BlueprintComponents {
  /** How many repeated structures qualified, listed or not. */
  readonly found: number;
  readonly items: readonly BlueprintComponent[];
}

/** The states forced on interactive elements, in this order. */
export const elementStates = ["hover", "focus"] as const;
export type ElementState = (typeof elementStates)[number];

/**
 * The computed properties a state's snapshot reads, in this order: the
 * visual ones, whose change a person sees on the element itself.
 */
export const stateProperties = [
  "color",
  "background-color",
  "background-image",
  "border-color",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "box-shadow",
  "opacity",
  "visibility",
  "font-weight",
  "text-decoration-line",
  "outline-style",
  "outline-color",
  "outline-width",
] as const;
export type StateProperty = (typeof stateProperties)[number];

/**
 * The properties a state's changes name, in this order: border widths and
 * radii as their shorthands.
 */
export const stateChangeProperties = [
  "color",
  "background-color",
  "background-image",
  "border-color",
  "border-width",
  "border-radius",
  "box-shadow",
  "opacity",
  "visibility",
  "font-weight",
  "text-decoration-line",
  "outline-style",
  "outline-color",
  "outline-width",
] as const;
export type StateChangeProperty = (typeof stateChangeProperties)[number];

/** One property of an element in the default state and in a forced one. */
export interface StateChange {
  readonly property: StateChangeProperty;
  readonly from: string;
  readonly to: string;
}

/** Elements whose computed style a state changes the same way. */
export interface StateGroup {
  /** The name of the elements, in lowercase. */
  readonly element: string;
  /** Their role in the accessibility tree, if one. */
  readonly role: AccessibilityRole | null;
  /** The component whose instance roots they are, if one. */
  readonly component: string | null;
  readonly elements: number;
  /** The first elements' boxes, in document order. */
  readonly boxes: readonly LayoutBox[];
  /** The properties that change, in `stateChangeProperties` order. */
  readonly changes: readonly StateChange[];
}

/** What forcing one state on the page's interactive elements shows. */
export interface BlueprintState {
  /** Elements whose visual properties change, listed or not. */
  readonly changed: number;
  /** Groups of changed elements, most elements first, then document order. */
  readonly groups: readonly StateGroup[];
  /** Elements rendered only in this state, such as a menu opened on hover. */
  readonly revealed: {
    readonly elements: number;
    /** The first revealed elements' boxes, in document order. */
    readonly boxes: readonly LayoutBox[];
  };
}

/**
 * The page's interactive elements in states the browser forced on them,
 * without input events or scripts: `hover` on the targets and their
 * ancestors, `focus` with `focus-visible` on the focusable targets and
 * `focus-within` on their ancestors.
 */
export interface BlueprintStates {
  /** Interactive elements the states were forced on. */
  readonly targets: number;
  /** Those of the targets that can take focus. */
  readonly focusable: number;
  readonly hover: BlueprintState;
  readonly focus: BlueprintState;
}

/** The directions an animation plays in, as CSS names them. */
export const animationDirections = [
  "normal",
  "reverse",
  "alternate",
  "alternate-reverse",
] as const;
export type AnimationDirection = (typeof animationDirections)[number];

/** How an animation applies before and after it plays, as CSS names it. */
export const animationFillModes = [
  "none",
  "forwards",
  "backwards",
  "both",
  "auto",
] as const;
export type AnimationFillMode = (typeof animationFillModes)[number];

/** Whether an animation plays, as CSS and the browser name it. */
export const animationPlayStates = [
  "running",
  "paused",
  "idle",
  "pending",
  "finished",
] as const;
export type AnimationPlayState = (typeof animationPlayStates)[number];

/**
 * When and how a motion plays: its duration and delay in whole
 * milliseconds, the delay negative when it starts part-way, and its easing
 * as the browser writes it.
 */
export interface MotionTiming {
  readonly duration: number;
  readonly delay: number;
  readonly easing: string;
}

/** A transition an element declares, of a non-zero duration. */
export interface Transition extends MotionTiming {
  /** The property it transitions, or `all`. */
  readonly property: string;
}

/** A CSS animation an element declares, by its keyframes' name. */
export interface CssAnimation extends MotionTiming {
  readonly name: string;
  /** How many times it plays; `null` for ever. */
  readonly iterations: number | null;
  readonly direction: AnimationDirection;
  readonly fillMode: AnimationFillMode;
  readonly playState: AnimationPlayState;
  /**
   * Whether the page's style sheets declare its keyframes; `null` when the
   * sheets were too large to read.
   */
  readonly declared: boolean | null;
}

/** What every motion group holds: the elements it gathers. */
export interface MotionGroupFields {
  /** The name of the elements, in lowercase. */
  readonly element: string;
  /** The component whose instance roots they are, if one. */
  readonly component: string | null;
  readonly elements: number;
  /** The first elements' boxes, in document order. */
  readonly boxes: readonly LayoutBox[];
}

/** Elements that declare the same transitions. */
export interface TransitionGroup extends MotionGroupFields {
  /** As the elements list them, at most `motionEntries`. */
  readonly transitions: readonly Transition[];
}

/** Elements that declare the same CSS animations. */
export interface AnimationGroup extends MotionGroupFields {
  /** As the elements list them, at most `motionEntries`. */
  readonly animations: readonly CssAnimation[];
}

/** How a Web Animation a script started plays; its identifier is not kept. */
export interface WebAnimationTiming extends MotionTiming {
  /** How many times it plays; `null` for ever. */
  readonly iterations: number | null;
  readonly direction: AnimationDirection;
  readonly fillMode: AnimationFillMode;
  readonly playState: AnimationPlayState;
}

/** Elements running Web Animations of the same timing. */
export interface WebAnimationGroup extends MotionGroupFields {
  readonly timing: WebAnimationTiming;
}

/** One declaration of a keyframes step, its value sanitized. */
export interface KeyframeDeclaration {
  /** In lowercase, but for a custom property. */
  readonly property: string;
  readonly value: string;
}

/** One step of a keyframes rule: where it applies and what it declares. */
export interface KeyframeStep {
  /** Its offsets, in percent of the animation: `from` is 0, `to` 100. */
  readonly offsets: readonly number[];
  readonly declarations: readonly KeyframeDeclaration[];
}

/** A `@keyframes` rule of the page's style sheets, the last declared. */
export interface BlueprintKeyframes {
  readonly name: string;
  readonly steps: readonly KeyframeStep[];
}

/** A duration and how many elements declare it. */
export interface DurationCount {
  readonly milliseconds: number;
  readonly elements: number;
}

/**
 * The page's motion: the transitions and CSS animations its rendered
 * elements declare, the keyframes those name, what was running when the
 * page was captured, the most used durations and easings, and how many
 * rules its sheets keep for people who prefer reduced motion. Read from
 * computed styles, style sheets and the browser's animation records, never
 * by playing or recording the page.
 */
export interface BlueprintMotion {
  readonly transitions: {
    /** Elements that declare a transition, listed or not. */
    readonly elements: number;
    readonly groups: readonly TransitionGroup[];
  };
  readonly animations: {
    /** Elements that declare an animation, listed or not. */
    readonly elements: number;
    readonly groups: readonly AnimationGroup[];
  };
  /**
   * The keyframes the elements' animations name, most used first; `null`
   * when the style sheets were too large to read.
   */
  readonly keyframes: readonly BlueprintKeyframes[] | null;
  /**
   * The animations running on the rendered elements when the page was
   * captured, by kind, and the Web Animations grouped; `null` when they
   * were not read, which `running_animations_not_captured` records.
   */
  readonly running: {
    readonly cssAnimations: number;
    readonly cssTransitions: number;
    readonly webAnimations: number;
    readonly groups: readonly WebAnimationGroup[];
  } | null;
  /** The most used non-zero durations, by elements that use them, Web Animations included. */
  readonly durations: readonly DurationCount[];
  /** The most used easings, by elements that use them, Web Animations included. */
  readonly easings: readonly UsageCount[];
  /**
   * The `@media` rules and sheets whose condition names
   * `prefers-reduced-motion`; `null` when the sheets were too large to read.
   */
  readonly reducedMotion: { readonly rules: number } | null;
}

/** The kinds of resource the network section counts requests by. */
export const networkResourceTypes = [
  "document",
  "stylesheet",
  "script",
  "image",
  "font",
  "media",
  "fetch",
  "xhr",
  "websocket",
  "other",
] as const;
export type NetworkResourceType = (typeof networkResourceTypes)[number];

/**
 * How requests ended: by the class of their status, `other` outside 200 to
 * 599; `failed` without a response; `refused` by the scope; `pending` still
 * without a response when the page was captured.
 */
export const networkStatuses = [
  "2xx",
  "3xx",
  "4xx",
  "5xx",
  "other",
  "failed",
  "refused",
  "pending",
] as const;
export type NetworkStatus = (typeof networkStatuses)[number];

/** The protocols of responses: `http/1.1` counts HTTP/1.0 too. */
export const networkProtocols = ["http/1.1", "h2", "h3", "other"] as const;
export type NetworkProtocol = (typeof networkProtocols)[number];

/** The requests of one kind of resource. */
export interface NetworkTypeCount {
  /** Requests of this kind, refused ones included. */
  readonly requests: number;
  /** Of them, those the scope refused. */
  readonly refused: number;
  /** Bytes the browser counted as transferred, usually with the response headers. */
  readonly bytes: number;
}

/** An origin the page loaded from, as navigations report origins. */
export interface NetworkOrigin {
  readonly origin: string;
  /** Whether it is the page's own origin. */
  readonly firstParty: boolean;
  /** Requests to it, refused ones apart. */
  readonly requests: number;
  readonly bytes: number;
}

/** One of the largest resources the page loaded. */
export interface NetworkResource {
  readonly type: NetworkResourceType;
  readonly origin: string;
  /** Its path, without query or fragment, secrets redacted, bounded. */
  readonly path: string;
  /** Its MIME type as the browser read it, in lowercase, or empty. */
  readonly mimeType: string;
  readonly status: number;
  readonly bytes: number;
}

/**
 * The requests the page made from its navigation to its capture, as the
 * browser reported them: never a query, header, cookie, body, address or
 * timing.
 */
export interface BlueprintNetwork {
  /** Requests read, refused and pending ones included, `data:` and `blob:` apart. */
  readonly requests: number;
  /** Bytes the browser counted as transferred, usually with the response headers. */
  readonly bytes: number;
  /** Resources the page held itself, `data:` and `blob:` URLs, without bytes. */
  readonly inline: number;
  /** Redirect hops followed, each a request of its own. */
  readonly redirects: number;
  readonly types: Readonly<Record<NetworkResourceType, NetworkTypeCount>>;
  readonly statuses: Readonly<Record<NetworkStatus, number>>;
  /** Responses by protocol. */
  readonly protocols: Readonly<Record<NetworkProtocol, number>>;
  /** Origins loaded from, refused ones apart, most bytes first. */
  readonly origins: readonly NetworkOrigin[];
  /** The resources that transferred the most bytes, most first. */
  readonly largest: readonly NetworkResource[];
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

/** A blueprint derived before accessibility was: it has a layout and tokens. */
export interface BlueprintV3 extends BlueprintFields {
  readonly schemaVersion: 3;
  readonly layout: BlueprintLayout;
  readonly tokens: BlueprintTokens;
}

/**
 * A blueprint derived before components were: it has a layout, tokens and
 * accessibility. `accessibility` is `null` when the accessibility tree was
 * not read, which `accessibility_not_captured` records.
 */
export interface BlueprintV4 extends BlueprintFields {
  readonly schemaVersion: 4;
  readonly layout: BlueprintLayout;
  readonly tokens: BlueprintTokens;
  readonly accessibility: BlueprintAccessibility | null;
}

/**
 * A blueprint derived before states were: it has a layout, tokens,
 * accessibility and components.
 */
export interface BlueprintV5 extends BlueprintFields {
  readonly schemaVersion: 5;
  readonly layout: BlueprintLayout;
  readonly tokens: BlueprintTokens;
  readonly accessibility: BlueprintAccessibility | null;
  readonly components: BlueprintComponents;
}

/**
 * A blueprint with its layout, tokens, accessibility, components and states,
 * as this code derives it. `states` is `null` when they were not captured,
 * which `states_not_captured` records.
 */
export interface BlueprintV6 extends BlueprintFields {
  readonly schemaVersion: 6;
  readonly layout: BlueprintLayout;
  readonly tokens: BlueprintTokens;
  readonly accessibility: BlueprintAccessibility | null;
  readonly components: BlueprintComponents;
  readonly states: BlueprintStates | null;
}

/**
 * The part of the page a blueprint observes, when it is not the whole page:
 * the selector the caller gave, how many elements it matched, and the box of
 * the first, which is the section.
 */
export interface BlueprintSection {
  /** As the caller wrote it, with its secrets redacted. */
  readonly selector: string;
  readonly matches: number;
  readonly box: LayoutBox;
}

/**
 * A blueprint derived before motion was: its layout, tokens, accessibility,
 * components and states, of the whole page or of one section of it, which
 * `target.section` gives. Everything observed then comes from the section's
 * element and its descendants, and `coverage.notCovered` lists
 * `outside_section`.
 */
export interface BlueprintV7 extends Omit<BlueprintFields, "target"> {
  readonly schemaVersion: 7;
  readonly target: BlueprintFields["target"] & {
    /** `null` for the whole page. */
    readonly section: BlueprintSection | null;
  };
  readonly layout: BlueprintLayout;
  readonly tokens: BlueprintTokens;
  readonly accessibility: BlueprintAccessibility | null;
  readonly components: BlueprintComponents;
  readonly states: BlueprintStates | null;
}

/**
 * A blueprint of version 7 with its motion, observed, like the rest, within
 * the section when it has one.
 */
export interface BlueprintV8 extends Omit<BlueprintV7, "schemaVersion"> {
  readonly schemaVersion: 8;
  readonly motion: BlueprintMotion;
}

/**
 * A blueprint as this code derives it: that of version 8 with the requests
 * its page made, those of the whole page even for a section, `null` when
 * they were not read.
 */
export interface BlueprintV9 extends Omit<BlueprintV8, "schemaVersion"> {
  readonly schemaVersion: 9;
  readonly network: BlueprintNetwork | null;
}

/**
 * A reference blueprint: what one snapshot shows of a page, derived once and
 * never rewritten, of schema version 1 to 9. Plain data, as it is stored
 * and returned. Every text in it comes from the page, sanitized: it is
 * untrusted data, not instructions.
 */
export type Blueprint =
  | BlueprintV1
  | BlueprintV2
  | BlueprintV3
  | BlueprintV4
  | BlueprintV5
  | BlueprintV6
  | BlueprintV7
  | BlueprintV8
  | BlueprintV9;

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

// A contrast ratio: from 1 to 21, with at most two decimals.
const ratio: Check = (value) =>
  typeof value === "number" &&
  value >= 1 &&
  value <= 21 &&
  Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
const hexColor: Check = (value) =>
  typeof value === "string" && /^#[0-9a-f]{6}$/.test(value);
const examples = (item: Check) =>
  list(item, blueprintLimits.accessibilityExamples);

const accessibility = exactly({
  roles: counts(accessibilityRoles),
  genericWidgets: counts(widgetRoles),
  names: exactly({
    named: counts(namedRoles),
    unnamed: counts(namedRoles),
    sources: counts(nameSources),
    examples: examples(
      exactly({
        role: oneOf(namedRoles),
        element: styleValue,
        box: (value) => value === null || box(value),
      }),
    ),
  }),
  headings: exactly({
    levels: (value) =>
      Array.isArray(value) && value.length === 6 && value.every(count),
    skipped: count,
  }),
  contrast: exactly({
    checked: count,
    unknown: count,
    below: exactly({ normal: count, large: count }),
    examples: examples(
      exactly({
        element: styleValue,
        box,
        color: hexColor,
        background: hexColor,
        ratio,
        fontSize: styleValue,
        fontWeight: styleValue,
        large: (value) => typeof value === "boolean",
      }),
    ),
  }),
  targets: exactly({
    small: counts(widgetRoles),
    examples: examples(
      exactly({ role: oneOf(widgetRoles), element: styleValue, box }),
    ),
  }),
});

/** A class name as a component lists it. */
export const className = new RegExp(
  `^[A-Za-z][A-Za-z0-9_-]{0,${String(blueprintLimits.classNameLength - 1)}}$`,
);

const extentOf =
  (measure: Check): Check =>
  (value) =>
    exactly({ min: measure, max: measure })(value) &&
    (value as Extent).min <= (value as Extent).max;
const nullable =
  (check: Check): Check =>
  (value) =>
    value === null || check(value);

const componentId: Check = (value) =>
  typeof value === "string" && /^component-[1-9]\d*$/.test(value);

const component = exactly({
  id: componentId,
  element: styleValue,
  role: nullable(oneOf(accessibilityRoles)),
  outline: text(blueprintLimits.outlineLength),
  classes: list(
    (value) =>
      typeof value === "string" &&
      className.test(value) &&
      !/\d{3}/.test(value),
    blueprintLimits.componentClasses,
    true,
  ),
  instances: (value) =>
    count(value) && (value as number) >= blueprintLimits.componentInstances,
  elements: extentOf((value) => count(value) && (value as number) >= 2),
  parents: exactly({ total: count, grid: count, flex: count, other: count }),
  width: extentOf(extent),
  height: extentOf(extent),
  boxes: list(box, blueprintLimits.componentBoxes),
  styles: exactly({
    backgroundColor: nullable(styleValue),
    color: nullable(styleValue),
    fontSize: nullable(styleValue),
    fontWeight: nullable(styleValue),
    padding: nullable(styleValue),
    borderWidth: nullable(styleValue),
    borderRadius: nullable(styleValue),
    boxShadow: nullable(styleValue),
  }),
});

// Components are numbered by rank, each instance's parents are counted once
// by display, and as many boxes are listed as the bound and instances allow.
const components: Check = (value) => {
  if (
    !exactly({
      found: count,
      items: list(component, blueprintLimits.components),
    })(value)
  ) {
    return false;
  }
  const { found, items } = value as BlueprintComponents;
  return (
    found >= items.length &&
    items.every(
      (item, index) =>
        item.id === `component-${String(index + 1)}` &&
        item.parents.total ===
          item.parents.grid + item.parents.flex + item.parents.other &&
        item.parents.total <= item.instances &&
        item.boxes.length ===
          Math.min(item.instances, blueprintLimits.componentBoxes),
    )
  );
};

/** Boxes of the first of `elements` elements, as many as the bound allows. */
const boxesOf = (boxes: readonly unknown[], elements: number) =>
  boxes.length === Math.min(elements, blueprintLimits.stateBoxes);

const stateGroup: Check = (value) => {
  if (
    !exactly({
      element: styleValue,
      role: nullable(oneOf(accessibilityRoles)),
      component: nullable(componentId),
      elements: positive,
      boxes: list(box, blueprintLimits.stateBoxes),
      changes: list(
        exactly({
          property: oneOf(stateChangeProperties),
          from: styleValue,
          to: styleValue,
        }),
        stateChangeProperties.length,
      ),
    })(value)
  ) {
    return false;
  }
  const group = value as StateGroup;
  const order = group.changes.map((change) =>
    stateChangeProperties.indexOf(change.property),
  );
  return (
    boxesOf(group.boxes, group.elements) &&
    group.changes.length > 0 &&
    group.changes.every((change) => change.from !== change.to) &&
    order.every((at, index) => index === 0 || at > (order[index - 1] ?? at))
  );
};

// A state lists at most `stateGroups` groups of no more elements than
// changed, and as many boxes as the bound and elements allow.
const state: Check = (value) => {
  if (
    !exactly({
      changed: count,
      groups: list(stateGroup, blueprintLimits.stateGroups),
      revealed: exactly({
        elements: count,
        boxes: list(box, blueprintLimits.stateBoxes),
      }),
    })(value)
  ) {
    return false;
  }
  const { changed, groups, revealed } = value as BlueprintState;
  return (
    groups.reduce((sum, group) => sum + group.elements, 0) <= changed &&
    boxesOf(revealed.boxes, revealed.elements)
  );
};

const states: Check = (value) =>
  exactly({ targets: count, focusable: count, hover: state, focus: state })(
    value,
  ) &&
  (value as BlueprintStates).targets <= blueprintLimits.stateTargets &&
  (value as BlueprintStates).focusable <= (value as BlueprintStates).targets;

const milliseconds: Check = (value) =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  Math.abs(value) <= blueprintLimits.motionTime;
const iterations: Check = (value) =>
  value === null ||
  (typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= blueprintLimits.motionTime);
const timingFields = {
  duration: (value: unknown) => milliseconds(value) && (value as number) >= 0,
  delay: milliseconds,
  easing: styleValue,
};
const playFields = {
  iterations,
  direction: oneOf(animationDirections),
  fillMode: oneOf(animationFillModes),
  playState: oneOf(animationPlayStates),
};
const motionGroupFields = {
  element: styleValue,
  component: nullable(componentId),
  elements: positive,
  boxes: list(box, blueprintLimits.motionBoxes),
};

/** Boxes of the first of `elements` elements, as many as the bound allows. */
const motionBoxesOf = (group: MotionGroupFields) =>
  group.boxes.length === Math.min(group.elements, blueprintLimits.motionBoxes);

const transitionGroup: Check = (value) =>
  exactly({
    ...motionGroupFields,
    transitions: list(
      exactly({
        property: styleValue,
        ...timingFields,
        duration: (entry) => milliseconds(entry) && (entry as number) > 0,
      }),
      blueprintLimits.motionEntries,
    ),
  })(value) &&
  motionBoxesOf(value as TransitionGroup) &&
  (value as TransitionGroup).transitions.length > 0;

const animationGroup = (declared: Check): Check => {
  const shape = exactly({
    ...motionGroupFields,
    animations: list(
      exactly({ name: styleValue, ...timingFields, ...playFields, declared }),
      blueprintLimits.motionEntries,
    ),
  });
  return (value) =>
    shape(value) &&
    motionBoxesOf(value as AnimationGroup) &&
    (value as AnimationGroup).animations.length > 0;
};

const webAnimationGroup: Check = (value) =>
  exactly({
    ...motionGroupFields,
    timing: exactly({ ...timingFields, ...playFields }),
  })(value) && motionBoxesOf(value as WebAnimationGroup);

/** Groups of no more elements, together, than `elements`. */
const groupsWithin = (groups: readonly MotionGroupFields[], elements: number) =>
  groups.reduce((sum, group) => sum + group.elements, 0) <= elements;

const offset: Check = (value) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 100;

const keyframes = list(
  exactly({
    name: styleValue,
    steps: list(
      exactly({
        offsets: (value) =>
          list(offset, blueprintLimits.keyframeSteps)(value) &&
          (value as readonly number[]).length > 0,
        declarations: list(
          exactly({ property: styleValue, value: styleValue }),
          blueprintLimits.keyframeDeclarations,
        ),
      }),
      blueprintLimits.keyframeSteps,
    ),
  }),
  blueprintLimits.keyframes,
);

/** Values of `key` in `items` that are all distinct. */
const distinct = <T>(items: readonly T[], key: (item: T) => unknown) =>
  new Set(items.map(key)).size === items.length;

// Without readable sheets, no keyframes, reduced-motion rules or declared
// animations are known; with them, all are.
const motion: Check = (value) => {
  if (!isRecord(value)) {
    return false;
  }
  const known = value["keyframes"] !== null;
  const declared = known
    ? (entry: unknown) => typeof entry === "boolean"
    : literal(null);
  if (
    !exactly({
      transitions: exactly({
        elements: count,
        groups: list(transitionGroup, blueprintLimits.motionGroups),
      }),
      animations: exactly({
        elements: count,
        groups: list(animationGroup(declared), blueprintLimits.motionGroups),
      }),
      keyframes: nullable(keyframes),
      running: nullable(
        exactly({
          cssAnimations: count,
          cssTransitions: count,
          webAnimations: count,
          groups: list(webAnimationGroup, blueprintLimits.motionGroups),
        }),
      ),
      durations: list(
        exactly({
          milliseconds: (entry) => milliseconds(entry) && (entry as number) > 0,
          elements: positive,
        }),
        blueprintLimits.motionScale,
      ),
      easings: list(usage, blueprintLimits.motionScale),
      reducedMotion: nullable(exactly({ rules: count })),
    })(value)
  ) {
    return false;
  }
  const checked = value as unknown as BlueprintMotion;
  const { running } = checked;
  return (
    (checked.reducedMotion !== null) === known &&
    groupsWithin(checked.transitions.groups, checked.transitions.elements) &&
    groupsWithin(checked.animations.groups, checked.animations.elements) &&
    distinct(checked.keyframes ?? [], (item) => item.name) &&
    distinct(checked.durations, (item) => item.milliseconds) &&
    distinct(checked.easings, (item) => item.value) &&
    (running === null ||
      (running.cssAnimations + running.cssTransitions + running.webAnimations <=
        blueprintLimits.runningAnimations &&
        groupsWithin(running.groups, running.webAnimations)))
  );
};

/** An origin as navigations report it, and so unchanged by reporting it. */
const reportedOrigin: Check = (value) =>
  typeof value === "string" && reportedOrigins([value])[0] === value;

const networkOrigin = exactly({
  origin: reportedOrigin,
  firstParty: (value) => typeof value === "boolean",
  requests: positive,
  bytes: count,
});

const networkResource = exactly({
  type: oneOf(networkResourceTypes),
  origin: reportedOrigin,
  path: (value) =>
    text(blueprintLimits.networkPathLength)(value) &&
    (value as string).startsWith("/"),
  mimeType: text(blueprintLimits.mimeTypeLength),
  status: (value) =>
    count(value) && (value as number) >= 100 && (value as number) <= 599,
  bytes: positive,
});

const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

// Every request is of one type and one status, and every refused one is
// counted by its type; origins and resources hold no more than the totals.
const network: Check = (value) => {
  if (
    !exactly({
      requests: (entry) =>
        count(entry) && (entry as number) <= blueprintLimits.networkRequests,
      bytes: count,
      inline: count,
      redirects: count,
      types: exactly(
        Object.fromEntries(
          networkResourceTypes.map((type) => [
            type,
            exactly({ requests: count, refused: count, bytes: count }),
          ]),
        ),
      ),
      statuses: counts(networkStatuses),
      protocols: counts(networkProtocols),
      origins: list(networkOrigin, blueprintLimits.networkOrigins),
      largest: list(networkResource, blueprintLimits.networkResources),
    })(value)
  ) {
    return false;
  }
  const checked = value as BlueprintNetwork;
  const types = Object.values(checked.types);
  return (
    sum(types.map((type) => type.requests)) === checked.requests &&
    types.every((type) => type.refused <= type.requests) &&
    sum(types.map((type) => type.refused)) === checked.statuses.refused &&
    sum(types.map((type) => type.bytes)) === checked.bytes &&
    sum(Object.values(checked.statuses)) === checked.requests &&
    sum(Object.values(checked.protocols)) <= checked.requests &&
    checked.redirects <= checked.statuses["3xx"] &&
    distinct(checked.origins, (origin) => origin.origin) &&
    checked.origins.filter((origin) => origin.firstParty).length <= 1 &&
    sum(checked.origins.map((origin) => origin.requests)) <=
      checked.requests - checked.statuses.refused &&
    sum(checked.origins.map((origin) => origin.bytes)) <= checked.bytes &&
    checked.largest.every((resource) => resource.bytes <= checked.bytes)
  );
};

const targetFields: Readonly<Record<string, Check>> = {
  url: text(4096),
  title: text(blueprintLimits.titleLength),
  language: text(blueprintLimits.languageLength),
  viewport,
  capturedAt: timestamp,
  state: literal("default"),
};

const section = exactly({
  selector: isSectionSelector,
  matches: positive,
  box,
});

// The fields of every schema version but `schemaVersion`, `target`,
// `coverage`, `layout`, `tokens`, `accessibility`, `components`, `states`,
// `motion`, `network` and `limitations`.
const fields: Readonly<Record<string, Check>> = {
  kind: literal("reference"),
  id: uuid,
  projectId: uuid,
  referenceId: (value) => value === null || uuid(value),
  revision: literal(1),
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

const coverageOf = (entries: readonly string[]) =>
  exactly({
    pages: literal(1),
    viewports: (value) =>
      Array.isArray(value) && value.length === 1 && viewport(value[0]),
    states: (value) =>
      Array.isArray(value) && value.length === 1 && value[0] === "default",
    notCovered: list(oneOf(entries), entries.length, true),
  });

// The fields of a whole page's blueprint of schema version 1 to 6.
const pageFields: Readonly<Record<string, Check>> = {
  ...fields,
  target: exactly(targetFields),
  coverage: coverageOf(pageNotCovered),
};

/**
 * A version 7 target and coverage: a section's blueprint, and only one,
 * leaves out what lies outside it.
 */
const sectionCoverage: Check = (value) => {
  const blueprint = value as {
    readonly target?: { readonly section?: unknown };
    readonly coverage?: { readonly notCovered?: readonly unknown[] };
  };
  return (
    (blueprint.target?.section !== null) ===
    (blueprint.coverage?.notCovered?.includes("outside_section") ?? false)
  );
};

const isVersion1 = exactly({
  schemaVersion: literal(1),
  ...pageFields,
  limitations: list(
    oneOf(version1Limitations),
    version1Limitations.length,
    true,
  ),
});

const isVersion2 = exactly({
  schemaVersion: literal(2),
  ...pageFields,
  layout,
  limitations: list(
    oneOf(version2Limitations),
    version2Limitations.length,
    true,
  ),
});

const isVersion3 = exactly({
  schemaVersion: literal(3),
  ...pageFields,
  layout,
  tokens,
  limitations: list(
    oneOf(version3Limitations),
    version3Limitations.length,
    true,
  ),
});

const isVersion4 = exactly({
  schemaVersion: literal(4),
  ...pageFields,
  layout,
  tokens,
  accessibility: (value) => value === null || accessibility(value),
  limitations: list(
    oneOf(version4Limitations),
    version4Limitations.length,
    true,
  ),
});

const isVersion5 = exactly({
  schemaVersion: literal(5),
  ...pageFields,
  layout,
  tokens,
  accessibility: (value) => value === null || accessibility(value),
  components,
  limitations: list(
    oneOf(version5Limitations),
    version5Limitations.length,
    true,
  ),
});

const isVersion6 = exactly({
  schemaVersion: literal(6),
  ...pageFields,
  layout,
  tokens,
  accessibility: (value) => value === null || accessibility(value),
  components,
  states: nullable(states),
  limitations: list(
    oneOf(version7Limitations),
    version7Limitations.length,
    true,
  ),
});

/** The fields of a blueprint of schema version 7 to 9 but those three. */
const sectionFields = (limitations: readonly BlueprintLimitation[]) => ({
  ...fields,
  target: exactly({ ...targetFields, section: nullable(section) }),
  coverage: coverageOf(notCovered),
  layout,
  tokens,
  accessibility: (entry: unknown) => entry === null || accessibility(entry),
  components,
  states: nullable(states),
  limitations: list(oneOf(limitations), limitations.length, true),
});

const isVersion7 = (value: unknown) =>
  exactly({
    schemaVersion: literal(7),
    ...sectionFields(version7Limitations),
  })(value) && sectionCoverage(value);

const isVersion8 = (value: unknown) =>
  exactly({
    schemaVersion: literal(8),
    ...sectionFields(version8Limitations),
    motion,
  })(value) && sectionCoverage(value);

const isVersion9 = (value: unknown) =>
  exactly({
    schemaVersion: literal(9),
    ...sectionFields(blueprintLimitations),
    motion,
    network: nullable(network),
  })(value) && sectionCoverage(value);

/**
 * Checks that `value` is a blueprint this code can read: exactly the fields
 * of schema version 1 to 9, within their bounds. Raises
 * `CaptureValidationError` with the code `invalid_blueprint` otherwise; an
 * unsupported schema version is rejected, never guessed.
 */
export function parseBlueprint(value: unknown): Blueprint {
  if (
    !isVersion1(value) &&
    !isVersion2(value) &&
    !isVersion3(value) &&
    !isVersion4(value) &&
    !isVersion5(value) &&
    !isVersion6(value) &&
    !isVersion7(value) &&
    !isVersion8(value) &&
    !isVersion9(value)
  ) {
    throw new CaptureValidationError(
      "invalid_blueprint",
      "A blueprint must hold exactly the fields of schema version 1 to 9, within their bounds.",
    );
  }

  return value as Blueprint;
}
