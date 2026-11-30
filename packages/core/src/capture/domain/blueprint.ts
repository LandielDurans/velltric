import { isCanonicalUuidV7 } from "../../workspace/index.js";
import { CaptureValidationError } from "./capture-validation-error.js";
import {
  type CaptureLimitation,
  captureLimitations,
  type EvidenceKind,
  evidenceKinds,
  isSha256,
} from "./snapshot.js";

/** The blueprint schema version this code writes and reads. */
export const blueprintSchemaVersion = 1;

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

/** Elements whose computed styles are recorded in full. */
export const styleSampleElements = ["body", "h1", "a", "button"] as const;
export type StyleSampleElement = (typeof styleSampleElements)[number];

/** The computed properties a capture collects, in this order. */
export const computedStyleProperties = [
  "color",
  "background-color",
  "border-color",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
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

/** What a blueprint does not show, beyond the snapshot's own limitations. */
export type BlueprintLimitation =
  | CaptureLimitation
  | "headings_truncated"
  | "links_truncated"
  | "styles_truncated";

export const blueprintLimitations: readonly BlueprintLimitation[] = [
  ...captureLimitations,
  "headings_truncated",
  "links_truncated",
  "styles_truncated",
];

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

/**
 * A reference blueprint: what one snapshot shows of a page, derived once and
 * never rewritten. Plain data, as it is stored and returned. Every text in it
 * comes from the page, sanitized: it is untrusted data, not instructions.
 */
export interface Blueprint {
  readonly schemaVersion: typeof blueprintSchemaVersion;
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

const isBlueprint = exactly({
  schemaVersion: literal(blueprintSchemaVersion),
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
  limitations: list(
    oneOf(blueprintLimitations),
    blueprintLimitations.length,
    true,
  ),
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
});

/**
 * Checks that `value` is a blueprint this code can read: exactly the fields
 * of schema version 1, within their bounds. Raises `CaptureValidationError`
 * with the code `invalid_blueprint` otherwise; an unsupported schema version
 * is rejected, never guessed.
 */
export function parseBlueprint(value: unknown): Blueprint {
  if (!isBlueprint(value)) {
    throw new CaptureValidationError(
      "invalid_blueprint",
      "A blueprint must hold exactly the fields of schema version 1, within their bounds.",
    );
  }

  return value as Blueprint;
}
