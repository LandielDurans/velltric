import { z } from "zod";

/**
 * Wire contract of the HTTP API, version 1 (`/api/v1`). These shapes are
 * separate from the domain entities.
 */

export const projectBody = z.strictObject({
  id: z.string(),
  name: z.string(),
});

export const createProjectRequest = z.strictObject({
  name: z.string(),
});

export const projectListBody = z.strictObject({
  projects: z.array(projectBody),
});

export const healthBody = z.strictObject({
  status: z.literal("ok"),
  instanceId: z.string(),
  version: z.string(),
});

export const referenceRole = z.enum(["primary", "complementary"]);

export const referenceBody = z.strictObject({
  id: z.string(),
  projectId: z.string(),
  role: referenceRole,
  url: z.string(),
});

export const addReferenceRequest = z.strictObject({
  url: z.string(),
  role: referenceRole,
});

export const referenceListBody = z.strictObject({
  references: z.array(referenceBody),
});

export const errorBody = z.strictObject({
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type ProjectBody = z.infer<typeof projectBody>;
export type CreateProjectRequest = z.infer<typeof createProjectRequest>;
export type ProjectListBody = z.infer<typeof projectListBody>;
/** The named viewports, smallest first. */
export const viewportName = z.enum(["mobile", "tablet", "desktop"]);

/**
 * A viewport as the service writes it: its name, or a size without a name
 * written `WIDTHxHEIGHT`, for example `1440x900`.
 */
export const viewportLabel = z.union([
  viewportName,
  z.string().regex(/^[1-9][0-9]{2,3}x[1-9][0-9]{2,3}$/),
]);

/**
 * A viewport as a request names it; the service decides which exist and
 * answers `unsupported_viewport` for another.
 */
const requestedViewport = z.string().max(20);

/** Analysis profiles. */
export const scanProfile = z.enum(["quick", "deep", "custom"]);

/**
 * A section as a request names it: a CSS selector of 1 to 300 characters,
 * not all whitespace, without control characters. The browser decides
 * whether it is valid CSS, and the service answers `invalid_section` when
 * it is not.
 */
export const sectionSelector = z
  .string()
  .min(1)
  .max(300)
  .refine((selector) => {
    for (let at = 0; at < selector.length; at += 1) {
      const code = selector.charCodeAt(at);
      if (code < 0x20 || code === 0x7f) {
        return false;
      }
    }
    // Counted in UTF-16 units, as the core counts it, where `max` counts
    // code points.
    return selector.length <= 300 && selector.trim().length > 0;
  });

/**
 * What the service can do and its limits; never a project, URL, path or
 * credential.
 */
export const serviceStatusBody = z.strictObject({
  status: z.literal("ok"),
  instanceId: z.string(),
  version: z.string(),
  schemaVersion: z.number().int().positive(),
  capabilities: z.strictObject({
    scanProfiles: z.array(z.string()),
    /** The viewports of each profile that chooses its own. */
    profileViewports: z.strictObject({
      quick: z.array(viewportName),
      deep: z.array(viewportName),
    }),
    evidenceKinds: z.array(z.enum(["screenshot", "dom", "css"])),
    blueprintSchemaVersions: z.array(z.number().int().positive()),
    viewports: z.array(viewportName),
    events: z.boolean(),
  }),
  limits: z.strictObject({
    openSessions: z.number().int().positive(),
    sessionIdleSeconds: z.number().int().positive(),
    runningJobs: z.number().int().positive(),
    waitingJobs: z.number().int().positive(),
    jobSeconds: z.number().int().positive(),
    viewportsPerScan: z.number().int().positive(),
    /** Bounds of a viewport given by its size, in CSS pixels. */
    customViewport: z.strictObject({
      minWidth: z.number().int().positive(),
      maxWidth: z.number().int().positive(),
      minHeight: z.number().int().positive(),
      maxHeight: z.number().int().positive(),
    }),
    screenshotBytes: z.number().int().positive(),
    domBytes: z.number().int().positive(),
    cssBytes: z.number().int().positive(),
    blueprintBytes: z.number().int().positive(),
  }),
  /** What is stored: counts and bytes, never names or paths. */
  usage: z.strictObject({
    projects: z.number().int().min(0),
    snapshots: z.number().int().min(0),
    artifactFiles: z.number().int().min(0),
    artifactBytes: z.number().int().min(0),
    databaseBytes: z.number().int().min(0),
  }),
});

export type HealthBody = z.infer<typeof healthBody>;
export type ServiceStatusBody = z.infer<typeof serviceStatusBody>;
export type ErrorBody = z.infer<typeof errorBody>;
export type ReferenceBody = z.infer<typeof referenceBody>;
export type AddReferenceRequest = z.infer<typeof addReferenceRequest>;
export type ReferenceListBody = z.infer<typeof referenceListBody>;

export const scopeGrantBody = z.strictObject({
  id: z.string(),
  projectId: z.string(),
  origin: z.string(),
  pathPrefix: z.string(),
  allowPrivateNetwork: z.boolean(),
});

/**
 * Grants navigation within an exact origin and path prefix. Requires the admin
 * token. `pathPrefix` defaults to `/` and `allowPrivateNetwork` to `false`.
 */
export const grantScopeRequest = z.strictObject({
  origin: z.string(),
  pathPrefix: z.string().optional(),
  allowPrivateNetwork: z.boolean().optional(),
});

export const scopeGrantListBody = z.strictObject({
  grants: z.array(scopeGrantBody),
});

export const checkScopeRequest = z.strictObject({
  url: z.string(),
});

export const scopeDenialReason = z.enum([
  "invalid_url",
  "trailing_dot_host",
  "always_denied_destination",
  "no_matching_grant",
  "private_destination_not_granted",
  "unresolvable_host",
]);

/**
 * Decision on one URL. An allowed decision lists the addresses that were
 * checked; navigation must connect only to them.
 */
export const scopeDecisionBody = z.discriminatedUnion("allowed", [
  z.strictObject({
    allowed: z.literal(true),
    reason: z.literal("granted"),
    addresses: z.array(z.string()),
  }),
  z.strictObject({
    allowed: z.literal(false),
    reason: scopeDenialReason,
  }),
]);

export type ScopeGrantBody = z.infer<typeof scopeGrantBody>;
export type GrantScopeRequest = z.infer<typeof grantScopeRequest>;
export type ScopeGrantListBody = z.infer<typeof scopeGrantListBody>;
export type CheckScopeRequest = z.infer<typeof checkScopeRequest>;
export type ScopeDenialReason = z.infer<typeof scopeDenialReason>;
export type ScopeDecisionBody = z.infer<typeof scopeDecisionBody>;

/** An open browser session. Sessions are never persisted. */
export const sessionBody = z.strictObject({
  id: z.string(),
  projectId: z.string(),
  state: z.literal("open"),
});

export const sessionListBody = z.strictObject({
  sessions: z.array(sessionBody),
});

export const navigateRequest = z.strictObject({
  url: z.string(),
});

/**
 * The distinct origins (`scheme://host[:port]`, nothing more) of requests
 * the scope refused, at most 10; a host that looks like a token is
 * redacted. Requests without such an origin are only counted.
 */
const blockedOrigins = z
  .array(
    z
      .string()
      .max(300)
      .regex(/^https?:\/\/[a-z0-9.\-[\]:]+$/),
  )
  .max(10);

/**
 * Result of a navigation that stayed within the scope: the final URL without
 * query string or fragment, the HTTP status of the main document (`null`
 * without a response), whether a redirect happened, how many requests of
 * the page the scope refused, and their origins.
 */
export const navigationBody = z.strictObject({
  url: z.string(),
  status: z.number().int().nullable(),
  redirected: z.boolean(),
  blockedRequests: z.number().int().min(0),
  blockedOrigins: blockedOrigins,
});

export type SessionBody = z.infer<typeof sessionBody>;
export type SessionListBody = z.infer<typeof sessionListBody>;
export type NavigateRequest = z.infer<typeof navigateRequest>;
export type NavigationBody = z.infer<typeof navigationBody>;

export const captureLimitation = z.enum([
  "screenshot_clipped",
  "screenshot_too_large",
  "dom_too_large",
  "css_too_large",
  "frames_not_captured",
  "shadow_roots_not_captured",
  "canvas_not_captured",
  "blueprint_not_derived",
  "device_not_emulated",
]);

export const evidenceKind = z.enum(["screenshot", "dom", "css"]);

/** Metadata of stored, sanitized evidence; its content is fetched apart. */
export const evidenceBody = z.strictObject({
  id: z.string(),
  snapshotId: z.string(),
  projectId: z.string(),
  kind: evidenceKind,
  mediaType: z.string(),
  byteSize: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

/** One observation of a page, with the evidence that was stored. */
export const snapshotBody = z.strictObject({
  id: z.string(),
  projectId: z.string(),
  url: z.string(),
  viewport: z.strictObject({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  /** The section's selector, as recorded, or `null` for the whole page. */
  section: z.string().max(300).nullable(),
  capturedAt: z.iso.datetime(),
  complete: z.boolean(),
  limitations: z.array(captureLimitation),
  evidence: z.array(evidenceBody),
});

export const snapshotListBody = z.strictObject({
  snapshots: z.array(snapshotBody),
});

/** A capture: the snapshot, and its blueprint's identifier or `null`. */
export const captureBody = snapshotBody.extend({
  blueprintId: z.string().nullable(),
});

/**
 * Asks to capture the page loaded in a session, or with `section` only the
 * first element its selector matches. The body may be left out.
 */
export const captureRequest = z.strictObject({
  section: sectionSelector.optional(),
});

/**
 * Selects the blueprint of one of the project's snapshots, or the newest at
 * a viewport.
 */
export const blueprintQuery = z.strictObject({
  snapshotId: z.string().optional(),
  viewport: requestedViewport.optional(),
});

/** Selects the project whose job events a stream sends. */
export const eventsQuery = z.strictObject({ projectId: z.string() });

const count = z.number().int().min(0);
const viewportBody = z.strictObject({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
const counts = <const K extends string>(keys: readonly K[]) =>
  z.strictObject(
    Object.fromEntries(keys.map((key) => [key, count])) as Record<
      K,
      typeof count
    >,
  );
const styleValue = z.string().max(200);
const usageCount = z.strictObject({
  value: styleValue,
  elements: z.number().int().positive(),
});

/** Largest coordinate or size of a layout box, in CSS pixels. */
const coordinateLimit = 100_000_000;
const coordinate = z.number().int().min(-coordinateLimit).max(coordinateLimit);
const extent = count.max(coordinateLimit);
/** A box in page coordinates: whole CSS pixels from the page's top left. */
const layoutBox = z.strictObject({
  x: coordinate,
  y: coordinate,
  width: extent,
  height: extent,
});
const containerFields = {
  element: styleValue,
  box: layoutBox,
  rowGap: styleValue,
  columnGap: styleValue,
  justifyContent: styleValue,
  alignItems: styleValue,
  children: count,
};
const useCount = z.strictObject({
  value: styleValue,
  uses: z.number().int().positive(),
});
const spacingCounts = z.array(useCount).max(12);

/**
 * The layout of a page, in a blueprint of schema version 2: its size, its
 * regions, how its elements are displayed and positioned, its largest flex
 * and grid containers, its most used spacing values and the breakpoints its
 * style sheets declare.
 */
const blueprintLayout = z.strictObject({
  page: z.strictObject({
    width: z.number().int().positive().max(coordinateLimit),
    height: z.number().int().positive().max(coordinateLimit),
    horizontalOverflow: z.boolean(),
  }),
  regions: z
    .array(
      z.strictObject({
        element: z.enum([
          "header",
          "nav",
          "main",
          "aside",
          "footer",
          "section",
          "form",
          "h1",
        ]),
        box: layoutBox,
        display: styleValue,
        position: styleValue,
      }),
    )
    .max(30),
  display: counts([
    "block",
    "inline",
    "inline-block",
    "flex",
    "inline-flex",
    "grid",
    "inline-grid",
    "table",
    "other",
  ]),
  positioned: counts(["relative", "absolute", "fixed", "sticky"]),
  containers: z
    .array(
      z.union([
        z.strictObject({
          ...containerFields,
          display: z.enum(["flex", "inline-flex"]),
          direction: styleValue,
          wrap: styleValue,
          columns: z.null(),
          rows: z.null(),
        }),
        z.strictObject({
          ...containerFields,
          display: z.enum(["grid", "inline-grid"]),
          direction: z.null(),
          wrap: z.null(),
          columns: count,
          rows: count,
        }),
      ]),
    )
    .max(20),
  spacing: z.strictObject({
    margin: spacingCounts,
    padding: spacingCounts,
    gap: spacingCounts,
  }),
  breakpoints: z
    .array(
      z.strictObject({
        feature: z.enum(["min-width", "max-width"]),
        // A positive number of at most five digits and four decimals,
        // without leading or trailing zeros, then its unit.
        width: z
          .string()
          .regex(
            /^(?:[1-9]\d{0,4}(?:\.\d{0,3}[1-9])?|0\.\d{0,3}[1-9])(?:px|em|rem)$/,
          ),
        conditions: z.number().int().positive(),
      }),
    )
    .max(20),
});

/**
 * The design tokens of a page, in a blueprint of schema version 3: the
 * palette by role, the text styles, the spacing scale, radii, border widths,
 * shadows and the custom properties declared on the root.
 */
const blueprintTokens = z.strictObject({
  colors: z.strictObject({
    text: z.array(usageCount).max(16),
    background: z.array(usageCount).max(16),
    border: z.array(usageCount).max(16),
  }),
  typography: z
    .array(
      z.strictObject({
        fontFamily: styleValue,
        fontSize: styleValue,
        fontWeight: styleValue,
        lineHeight: styleValue,
        letterSpacing: styleValue,
        elements: z.number().int().positive(),
        usedBy: z
          .array(
            z.enum([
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
            ]),
          )
          .max(12),
      }),
    )
    .max(12),
  spacing: z.array(useCount).max(16),
  radii: z.array(usageCount).max(12),
  borderWidths: z.array(useCount).max(8),
  shadows: z.array(usageCount).max(8),
  customProperties: z
    .array(
      z.strictObject({
        name: z
          .string()
          .max(100)
          .regex(/^--[A-Za-z0-9_-]+$/),
        value: styleValue,
      }),
    )
    .max(100),
});

const formControlRoles = [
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
const accessibilityRoles = [
  "banner",
  "navigation",
  "main",
  "complementary",
  "contentinfo",
  "form",
  "region",
  "search",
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
const namedRoles = [
  "link",
  "button",
  "image",
  ...formControlRoles,
  "dialog",
  "tab",
] as const;
const widgetRoles = [
  "link",
  "button",
  ...formControlRoles,
  "tab",
  "menuitem",
] as const;
const accessibilityExamples = 20;
const hexColor = z.string().regex(/^#[0-9a-f]{6}$/);

/**
 * What the accessibility tree exposes of a page, in a blueprint of schema
 * version 4: roles, ARIA widgets on generic elements, names by role and
 * source, heading levels, estimated text contrast and small targets, with
 * examples. No accessible name is recorded.
 */
const blueprintAccessibility = z.strictObject({
  roles: counts(accessibilityRoles),
  genericWidgets: counts(widgetRoles),
  names: z.strictObject({
    named: counts(namedRoles),
    unnamed: counts(namedRoles),
    sources: counts([
      "contents",
      "attribute",
      "related_element",
      "placeholder",
      "other",
    ]),
    examples: z
      .array(
        z.strictObject({
          role: z.enum(namedRoles),
          element: styleValue,
          box: layoutBox.nullable(),
        }),
      )
      .max(accessibilityExamples),
  }),
  headings: z.strictObject({
    levels: z.array(count).length(6),
    skipped: count,
  }),
  contrast: z.strictObject({
    checked: count,
    unknown: count,
    below: z.strictObject({ normal: count, large: count }),
    examples: z
      .array(
        z.strictObject({
          element: styleValue,
          box: layoutBox,
          color: hexColor,
          background: hexColor,
          // From 1 to 21, with at most two decimals.
          ratio: z
            .number()
            .min(1)
            .max(21)
            .refine(
              (value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6,
            ),
          fontSize: styleValue,
          fontWeight: styleValue,
          large: z.boolean(),
        }),
      )
      .max(accessibilityExamples),
  }),
  targets: z.strictObject({
    small: counts(widgetRoles),
    examples: z
      .array(
        z.strictObject({
          role: z.enum(widgetRoles),
          element: styleValue,
          box: layoutBox,
        }),
      )
      .max(accessibilityExamples),
  }),
});

/** The least and greatest of a measure across a component's instances. */
const range = (measure: z.ZodNumber) =>
  z
    .strictObject({ min: measure, max: measure })
    .refine(({ min, max }) => min <= max);

/**
 * The structures a page repeats, in a blueprint of schema version 5: the
 * outermost shapes of at least two elements found at least three times,
 * ranked by instances times elements. Inferred from element names, not
 * components of the page's source; no text is recorded.
 */
const blueprintComponents = z.strictObject({
  found: count,
  items: z
    .array(
      z.strictObject({
        id: z.string().regex(/^component-[1-9]\d*$/),
        element: styleValue,
        role: z.enum(accessibilityRoles).nullable(),
        outline: z.string().max(200),
        classes: z
          .array(
            z
              .string()
              .regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/)
              .refine((name) => !/\d{3}/.test(name)),
          )
          .max(3),
        instances: z.number().int().min(3),
        elements: range(z.number().int().min(2)),
        parents: counts(["total", "grid", "flex", "other"]),
        width: range(extent),
        height: range(extent),
        boxes: z.array(layoutBox).max(5),
        styles: z.strictObject({
          backgroundColor: styleValue.nullable(),
          color: styleValue.nullable(),
          fontSize: styleValue.nullable(),
          fontWeight: styleValue.nullable(),
          padding: styleValue.nullable(),
          borderWidth: styleValue.nullable(),
          borderRadius: styleValue.nullable(),
          boxShadow: styleValue.nullable(),
        }),
      }),
    )
    .max(20),
});

/** Elements a state changes the same way. */
const stateGroup = z
  .strictObject({
    element: styleValue,
    role: z.enum(accessibilityRoles).nullable(),
    component: z
      .string()
      .regex(/^component-[1-9]\d*$/)
      .nullable(),
    elements: z.number().int().positive(),
    boxes: z.array(layoutBox).max(5),
    changes: z
      .array(
        z
          .strictObject({
            property: z.enum([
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
            ]),
            from: styleValue,
            to: styleValue,
          })
          .refine(({ from, to }) => from !== to),
      )
      .min(1)
      .max(14),
  })
  .refine(({ elements, boxes }) => boxes.length === Math.min(elements, 5));

/** What forcing one state shows: changed groups and revealed elements. */
const blueprintState = z
  .strictObject({
    changed: count,
    groups: z.array(stateGroup).max(30),
    revealed: z
      .strictObject({ elements: count, boxes: z.array(layoutBox).max(5) })
      .refine(({ elements, boxes }) => boxes.length === Math.min(elements, 5)),
  })
  .refine(
    ({ changed, groups }) =>
      groups.reduce((sum, group) => sum + group.elements, 0) <= changed,
  );

/**
 * The interactive elements of the page in states the browser forced on
 * them, with no input event and no script, in a blueprint of schema version
 * 6: `hover` on the targets and their ancestors, `focus` with
 * `focus-visible` on those that take focus. Each state gives the elements
 * whose visual properties change, grouped, and those it reveals; no text is
 * recorded.
 */
const blueprintStates = z
  .strictObject({
    targets: count.max(500),
    focusable: count,
    hover: blueprintState,
    focus: blueprintState,
  })
  .refine(({ targets, focusable }) => focusable <= targets);

/** Whole milliseconds, a delay negative when its motion starts part-way. */
const milliseconds = z.number().int().min(-1_000_000_000).max(1_000_000_000);
const duration = milliseconds.min(0);
const motionTiming = { duration, delay: milliseconds, easing: styleValue };
const playFields = {
  /** `null` for ever. */
  iterations: z.number().min(0).max(1_000_000_000).nullable(),
  direction: z.enum(["normal", "reverse", "alternate", "alternate-reverse"]),
  fillMode: z.enum(["none", "forwards", "backwards", "both", "auto"]),
  playState: z.enum(["running", "paused", "idle", "pending", "finished"]),
};
const motionGroupFields = {
  element: styleValue,
  component: z
    .string()
    .regex(/^component-[1-9]\d*$/)
    .nullable(),
  elements: z.number().int().positive(),
  boxes: z.array(layoutBox).max(5),
};
const motionBoxes = ({
  elements,
  boxes,
}: {
  elements: number;
  boxes: readonly unknown[];
}) => boxes.length === Math.min(elements, 5);
const groupsWithin = (
  groups: readonly { elements: number }[],
  elements: number,
) => groups.reduce((sum, group) => sum + group.elements, 0) <= elements;
const distinct = <T>(items: readonly T[], key: (item: T) => unknown) =>
  new Set(items.map(key)).size === items.length;

/** Elements that declare the same transitions, of a non-zero duration. */
const transitionGroup = z
  .strictObject({
    ...motionGroupFields,
    transitions: z
      .array(
        z.strictObject({
          property: styleValue,
          ...motionTiming,
          duration: duration.min(1),
        }),
      )
      .min(1)
      .max(20),
  })
  .refine(motionBoxes);

/** Elements that declare the same CSS animations. */
const animationGroup = z
  .strictObject({
    ...motionGroupFields,
    animations: z
      .array(
        z.strictObject({
          name: styleValue,
          ...motionTiming,
          ...playFields,
          /** `null` when the style sheets were too large to read. */
          declared: z.boolean().nullable(),
        }),
      )
      .min(1)
      .max(20),
  })
  .refine(motionBoxes);

/** Elements running Web Animations of the same timing. */
const webAnimationGroup = z
  .strictObject({
    ...motionGroupFields,
    timing: z.strictObject({ ...motionTiming, ...playFields }),
  })
  .refine(motionBoxes);

/** A `@keyframes` rule, the last declared, its values sanitized. */
const keyframesRule = z.strictObject({
  name: styleValue,
  steps: z
    .array(
      z.strictObject({
        offsets: z.array(z.number().min(0).max(100)).min(1).max(10),
        declarations: z
          .array(z.strictObject({ property: styleValue, value: styleValue }))
          .max(20),
      }),
    )
    .max(10),
});

/**
 * The page's motion, in a blueprint of schema version 8 or later: the transitions
 * and CSS animations its rendered elements declare, grouped, the keyframes
 * those name, the animations running when it was captured, `null` when
 * they were not read, the most used durations and easings, and how many
 * rules its sheets keep for reduced motion. Keyframes and reduced-motion
 * rules are `null`, and whether an animation's keyframes are declared
 * unknown, when the style sheets were too large to read. Read without
 * playing or recording the page; a Web Animation's identifier is not kept.
 */
const blueprintMotion = z
  .strictObject({
    transitions: z
      .strictObject({
        elements: count,
        groups: z.array(transitionGroup).max(30),
      })
      .refine(({ groups, elements }) => groupsWithin(groups, elements)),
    animations: z
      .strictObject({
        elements: count,
        groups: z.array(animationGroup).max(30),
      })
      .refine(({ groups, elements }) => groupsWithin(groups, elements)),
    keyframes: z
      .array(keyframesRule)
      .max(30)
      .refine((rules) => distinct(rules, (rule) => rule.name))
      .nullable(),
    running: z
      .strictObject({
        cssAnimations: count,
        cssTransitions: count,
        webAnimations: count,
        groups: z.array(webAnimationGroup).max(30),
      })
      .refine(
        ({ cssAnimations, cssTransitions, webAnimations, groups }) =>
          cssAnimations + cssTransitions + webAnimations <= 2_000 &&
          groupsWithin(groups, webAnimations),
      )
      .nullable(),
    durations: z
      .array(
        z.strictObject({
          milliseconds: duration.min(1),
          elements: z.number().int().positive(),
        }),
      )
      .max(10)
      .refine((items) => distinct(items, (item) => item.milliseconds)),
    easings: z
      .array(usageCount)
      .max(10)
      .refine((items) => distinct(items, (item) => item.value)),
    reducedMotion: z.strictObject({ rules: count }).nullable(),
  })
  // Without readable sheets, no keyframes, reduced-motion rules or declared
  // animations are known; with them, all are.
  .refine(
    ({ keyframes, reducedMotion, animations }) =>
      (keyframes === null) === (reducedMotion === null) &&
      animations.groups.every((group) =>
        group.animations.every(
          (animation) => (animation.declared === null) === (keyframes === null),
        ),
      ),
  );

const networkResourceType = [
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
/**
 * An `http` or `https` origin as navigations report it, in lowercase: its
 * shape only; the core checks that its token-like labels are redacted.
 */
const reportedOrigin = z
  .string()
  .max(300)
  .regex(/^https?:\/\/[a-z0-9.\-[\]:]+$/);
const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

/**
 * The requests the page made from its navigation to its capture, in a
 * blueprint of schema version 9: counted by resource type, with those the
 * scope refused, by status class and by protocol, with the bytes the
 * browser counted as transferred; the redirect hops; the `data:` and
 * `blob:` resources, apart; the origins loaded from, refused ones apart,
 * most bytes first; and the largest resources, each with its path without
 * query or fragment. Never a query, header, cookie, body, address or timing.
 */
const blueprintNetwork = z
  .strictObject({
    requests: count.max(5_000),
    bytes: count,
    inline: count,
    redirects: count,
    types: z.strictObject(
      Object.fromEntries(
        networkResourceType.map((type) => [
          type,
          z.strictObject({ requests: count, refused: count, bytes: count }),
        ]),
      ) as Record<
        (typeof networkResourceType)[number],
        z.ZodObject<{
          requests: typeof count;
          refused: typeof count;
          bytes: typeof count;
        }>
      >,
    ),
    statuses: counts([
      "2xx",
      "3xx",
      "4xx",
      "5xx",
      "other",
      "failed",
      "refused",
      "pending",
    ]),
    protocols: counts(["http/1.1", "h2", "h3", "other"]),
    origins: z
      .array(
        z.strictObject({
          origin: reportedOrigin,
          firstParty: z.boolean(),
          requests: z.number().int().positive(),
          bytes: count,
        }),
      )
      .max(20),
    largest: z
      .array(
        z.strictObject({
          type: z.enum(networkResourceType),
          origin: reportedOrigin,
          path: z.string().max(200).startsWith("/"),
          mimeType: z.string().max(100),
          status: z.number().int().min(100).max(599),
          bytes: z.number().int().positive(),
        }),
      )
      .max(10),
  })
  // Every request is of one type and one status, and every refused one is
  // counted by its type; origins and resources hold no more than the totals.
  .refine((network) => {
    const types = Object.values(network.types);
    return (
      sum(types.map((type) => type.requests)) === network.requests &&
      types.every((type) => type.refused <= type.requests) &&
      sum(types.map((type) => type.refused)) === network.statuses.refused &&
      sum(types.map((type) => type.bytes)) === network.bytes &&
      sum(Object.values(network.statuses)) === network.requests &&
      sum(Object.values(network.protocols)) <= network.requests &&
      network.redirects <= network.statuses["3xx"] &&
      distinct(network.origins, (origin) => origin.origin) &&
      network.origins.filter((origin) => origin.firstParty).length <= 1 &&
      sum(network.origins.map((origin) => origin.requests)) <=
        network.requests - network.statuses.refused &&
      sum(network.origins.map((origin) => origin.bytes)) <= network.bytes &&
      network.largest.every((resource) => resource.bytes <= network.bytes)
    );
  });

const version1Limitation = z.union([
  captureLimitation,
  z.enum(["headings_truncated", "links_truncated", "styles_truncated"]),
]);

const blueprintTarget = {
  url: z.string().max(4096),
  title: z.string().max(300),
  language: z.string().max(35),
  viewport: viewportBody,
  capturedAt: z.iso.datetime(),
  state: z.literal("default"),
};

// The fields of every schema version before `layout`.
const blueprintHead = {
  kind: z.literal("reference"),
  id: z.string(),
  projectId: z.string(),
  referenceId: z.string().nullable(),
  revision: z.literal(1),
  target: z.strictObject(blueprintTarget),
  structure: z.strictObject({
    headings: z
      .array(
        z.strictObject({
          level: z.number().int().min(1).max(6),
          text: z.string().max(200),
        }),
      )
      .max(200),
    landmarks: z.strictObject({
      elements: counts([
        "header",
        "nav",
        "main",
        "aside",
        "footer",
        "form",
        "section",
        "article",
      ]),
      roles: counts([
        "banner",
        "navigation",
        "main",
        "complementary",
        "contentinfo",
        "form",
        "region",
        "search",
      ]),
    }),
    links: z.strictObject({
      total: count,
      sameOrigin: count,
      otherOrigin: count,
      nonHttp: count,
      sameOriginPaths: z.array(z.string().max(512)).max(100),
    }),
    images: z.strictObject({ total: count, withoutAlt: count }),
    forms: z.strictObject({
      total: count,
      fields: counts([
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
      ]),
      buttons: count,
    }),
  }),
  style: z.strictObject({
    colors: z.array(usageCount).max(16),
    fontFamilies: z.array(usageCount).max(8),
    fontSizes: z.array(usageCount).max(12),
    fontWeights: z.array(usageCount).max(8),
    samples: z
      .array(
        z.strictObject({
          element: z.enum(["body", "h1", "a", "button"]),
          color: styleValue,
          backgroundColor: styleValue,
          borderColor: styleValue,
          fontFamily: styleValue,
          fontSize: styleValue,
          fontWeight: styleValue,
          lineHeight: styleValue,
        }),
      )
      .max(4),
  }),
};

const pageNotCovered = [
  "other_pages",
  "other_viewports",
  "other_states",
  "interactions",
  "hidden_content",
  "frames",
  "shadow_roots",
  "canvas_content",
] as const;

const blueprintCoverage = z.strictObject({
  pages: z.literal(1),
  viewports: z.array(viewportBody).length(1),
  states: z.tuple([z.literal("default")]),
  notCovered: z.array(z.enum(pageNotCovered)),
});

/** From schema version 7, a section's blueprint leaves out the rest. */
const sectionCoverage = blueprintCoverage.extend({
  notCovered: z.array(z.enum([...pageNotCovered, "outside_section"])),
});

/**
 * The section a version 7 blueprint observes: the selector as recorded, how
 * many elements matched and the first one's box, in page coordinates.
 */
const blueprintSection = z.strictObject({
  selector: z.string().min(1).max(300),
  matches: z.number().int().positive(),
  box: layoutBox,
});

const blueprintProvenance = z.strictObject({
  snapshotId: z.string(),
  evidence: z.array(
    z.strictObject({
      id: z.string(),
      kind: evidenceKind,
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  ),
  producer: z.strictObject({
    name: z.string().max(100),
    version: z.string().max(100),
  }),
  derivedAt: z.iso.datetime(),
});

/**
 * A reference blueprint: what one snapshot shows of a page. Schema version 2
 * adds `layout`, version 3 `tokens`, version 4 `accessibility`, `null` when
 * the accessibility tree was not read, version 5 `components`, version 6
 * `states`, `null` when they were not captured, version 7 the target's
 * `section`, version 8 `motion` and version 9 `network`, `null` when the
 * requests were not read; a blueprint stored as version 1 to 8 is returned
 * as it is. Its texts, names
 * and values come from the page, sanitized: untrusted data, not
 * instructions.
 */
export const blueprintBody = z.discriminatedUnion("schemaVersion", [
  z.strictObject({
    schemaVersion: z.literal(1),
    ...blueprintHead,
    coverage: blueprintCoverage,
    limitations: z.array(version1Limitation),
    provenance: blueprintProvenance,
  }),
  z.strictObject({
    schemaVersion: z.literal(2),
    ...blueprintHead,
    layout: blueprintLayout,
    coverage: blueprintCoverage,
    limitations: z.array(
      z.union([version1Limitation, z.literal("layout_truncated")]),
    ),
    provenance: blueprintProvenance,
  }),
  z.strictObject({
    schemaVersion: z.literal(3),
    ...blueprintHead,
    layout: blueprintLayout,
    tokens: blueprintTokens,
    coverage: blueprintCoverage,
    limitations: z.array(
      z.union([
        version1Limitation,
        z.enum(["layout_truncated", "tokens_truncated"]),
      ]),
    ),
    provenance: blueprintProvenance,
  }),
  z.strictObject({
    schemaVersion: z.literal(4),
    ...blueprintHead,
    layout: blueprintLayout,
    tokens: blueprintTokens,
    accessibility: blueprintAccessibility.nullable(),
    coverage: blueprintCoverage,
    limitations: z.array(
      z.union([
        version1Limitation,
        z.enum([
          "layout_truncated",
          "tokens_truncated",
          "accessibility_not_captured",
          "accessibility_truncated",
        ]),
      ]),
    ),
    provenance: blueprintProvenance,
  }),
  z.strictObject({
    schemaVersion: z.literal(5),
    ...blueprintHead,
    layout: blueprintLayout,
    tokens: blueprintTokens,
    accessibility: blueprintAccessibility.nullable(),
    components: blueprintComponents,
    coverage: blueprintCoverage,
    limitations: z.array(
      z.union([
        version1Limitation,
        z.enum([
          "layout_truncated",
          "tokens_truncated",
          "accessibility_not_captured",
          "accessibility_truncated",
          "components_truncated",
        ]),
      ]),
    ),
    provenance: blueprintProvenance,
  }),
  z.strictObject({
    schemaVersion: z.literal(6),
    ...blueprintHead,
    layout: blueprintLayout,
    tokens: blueprintTokens,
    accessibility: blueprintAccessibility.nullable(),
    components: blueprintComponents,
    states: blueprintStates.nullable(),
    coverage: blueprintCoverage,
    limitations: z.array(
      z.union([
        version1Limitation,
        z.enum([
          "layout_truncated",
          "tokens_truncated",
          "accessibility_not_captured",
          "accessibility_truncated",
          "components_truncated",
          "states_not_captured",
          "states_truncated",
        ]),
      ]),
    ),
    provenance: blueprintProvenance,
  }),
  z
    .strictObject({
      schemaVersion: z.literal(7),
      ...blueprintHead,
      target: z.strictObject({
        ...blueprintTarget,
        section: blueprintSection.nullable(),
      }),
      layout: blueprintLayout,
      tokens: blueprintTokens,
      accessibility: blueprintAccessibility.nullable(),
      components: blueprintComponents,
      states: blueprintStates.nullable(),
      coverage: sectionCoverage,
      limitations: z.array(
        z.union([
          version1Limitation,
          z.enum([
            "layout_truncated",
            "tokens_truncated",
            "accessibility_not_captured",
            "accessibility_truncated",
            "components_truncated",
            "states_not_captured",
            "states_truncated",
          ]),
        ]),
      ),
      provenance: blueprintProvenance,
    })
    // A section blueprint does not cover the rest of the page, and only it.
    .refine(
      ({ target, coverage }) =>
        (target.section === null) ===
        !coverage.notCovered.includes("outside_section"),
    ),
  z
    .strictObject({
      schemaVersion: z.literal(8),
      ...blueprintHead,
      target: z.strictObject({
        ...blueprintTarget,
        section: blueprintSection.nullable(),
      }),
      layout: blueprintLayout,
      tokens: blueprintTokens,
      accessibility: blueprintAccessibility.nullable(),
      components: blueprintComponents,
      states: blueprintStates.nullable(),
      motion: blueprintMotion,
      coverage: sectionCoverage,
      limitations: z.array(
        z.union([
          version1Limitation,
          z.enum([
            "layout_truncated",
            "tokens_truncated",
            "accessibility_not_captured",
            "accessibility_truncated",
            "components_truncated",
            "states_not_captured",
            "states_truncated",
            "motion_truncated",
            "running_animations_not_captured",
          ]),
        ]),
      ),
      provenance: blueprintProvenance,
    })
    // A section blueprint does not cover the rest of the page, and only it.
    .refine(
      ({ target, coverage }) =>
        (target.section === null) ===
        !coverage.notCovered.includes("outside_section"),
    ),
  z
    .strictObject({
      schemaVersion: z.literal(9),
      ...blueprintHead,
      target: z.strictObject({
        ...blueprintTarget,
        section: blueprintSection.nullable(),
      }),
      layout: blueprintLayout,
      tokens: blueprintTokens,
      accessibility: blueprintAccessibility.nullable(),
      components: blueprintComponents,
      states: blueprintStates.nullable(),
      motion: blueprintMotion,
      network: blueprintNetwork.nullable(),
      coverage: sectionCoverage,
      limitations: z.array(
        z.union([
          version1Limitation,
          z.enum([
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
          ]),
        ]),
      ),
      provenance: blueprintProvenance,
    })
    // A section blueprint does not cover the rest of the page, and only it.
    .refine(
      ({ target, coverage }) =>
        (target.section === null) ===
        !coverage.notCovered.includes("outside_section"),
    ),
]);

/**
 * A scan to run as a job. The profile defaults to "quick", or to "custom"
 * when viewports are given; only "custom" takes viewports, names or sizes.
 * With `section`, every capture is restricted to the first element its
 * selector matches.
 */
export const scanRequest = z.strictObject({
  projectId: z.string(),
  sessionId: z.string(),
  url: z.string(),
  profile: z.string().max(100).optional(),
  viewports: z.array(requestedViewport).max(10).optional(),
  section: sectionSelector.optional(),
});

export const jobState = z.enum([
  "queued",
  "running",
  "cancelling",
  "completed",
  "partial",
  "failed",
  "cancelled",
  "interrupted",
]);

export const jobErrorCode = z.enum([
  "navigation_blocked",
  "navigation_failed",
  "capture_not_in_scope",
  "capture_timeout",
  "session_not_found",
  "browser_unavailable",
  "job_timeout",
  "url_too_long",
  "invalid_section",
  "section_not_found",
  "job_failed",
]);

/** A job and its status. It never holds page content. */
export const jobBody = z.strictObject({
  id: z.string(),
  projectId: z.string(),
  sessionId: z.string(),
  kind: z.literal("scan"),
  profile: scanProfile,
  /** The viewports to observe, in the order they run. */
  viewports: z.array(viewportLabel).min(1).max(3),
  /** The section's selector, as recorded, or `null` for the whole page. */
  section: z.string().max(300).nullable(),
  state: jobState,
  stage: z.enum(["navigating", "capturing"]).nullable(),
  targetUrl: z.string(),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  result: z
    .strictObject({
      captures: z
        .array(
          z.strictObject({
            viewport: viewportLabel,
            url: z.string(),
            status: z.number().int().min(100).max(599).nullable(),
            blockedRequests: z.number().int().min(0),
            blockedOrigins: blockedOrigins,
            snapshotId: z.string(),
            blueprintId: z.string().nullable(),
          }),
        )
        .min(1)
        .max(3),
    })
    .nullable(),
  error: jobErrorCode.nullable(),
  /** Why a partial scan is partial. */
  limitations: z.array(
    z.enum([
      "screenshot_too_large",
      "dom_too_large",
      "css_too_large",
      "blueprint_not_derived",
      "viewport_failed",
      "viewport_cancelled",
    ]),
  ),
});

export const jobListBody = z.strictObject({ jobs: z.array(jobBody) });

export type ScanRequest = z.infer<typeof scanRequest>;
export type JobStateBody = z.infer<typeof jobState>;
export type JobBody = z.infer<typeof jobBody>;
export type JobListBody = z.infer<typeof jobListBody>;
export type CaptureBody = z.infer<typeof captureBody>;
export type CaptureRequest = z.infer<typeof captureRequest>;
export type BlueprintQuery = z.infer<typeof blueprintQuery>;
export type ViewportNameBody = z.infer<typeof viewportName>;
export type ViewportLabelBody = z.infer<typeof viewportLabel>;
export type ScanProfileBody = z.infer<typeof scanProfile>;
export type BlueprintBody = z.infer<typeof blueprintBody>;
export type CaptureLimitationBody = z.infer<typeof captureLimitation>;
export type EvidenceKindBody = z.infer<typeof evidenceKind>;
export type EvidenceBody = z.infer<typeof evidenceBody>;
export type SnapshotBody = z.infer<typeof snapshotBody>;
export type SnapshotListBody = z.infer<typeof snapshotListBody>;
