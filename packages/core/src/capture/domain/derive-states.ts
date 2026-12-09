import {
  type AccessibilityRole,
  accessibilityRoles,
  blueprintLimits,
  type BlueprintState,
  type BlueprintStates,
  type ElementState,
  elementStates,
  type LayoutBox,
  type StateChange,
  type StateChangeProperty,
  stateChangeProperties,
  type StateGroup,
  stateProperties,
  type StateProperty,
  widgetRoles,
} from "./blueprint.js";
import type { AccessibleNode } from "./derive-accessibility.js";
import { sidesShorthand } from "./derive-components.js";
import type { LaidOutElement } from "./derive-layout.js";
import { paletteColor, radiusValue } from "./derive-tokens.js";
import { encodeUtf8 } from "./sanitize.js";

/**
 * What the browser observed with one state forced: the elements it changed
 * and those it rendered that the default state does not.
 */
export interface StateObservation {
  /**
   * Rendered elements of the capture whose `stateProperties` differ in the
   * state, by their index among its styled elements, with their values
   * before and after, each in `stateProperties` order.
   */
  readonly changed: readonly {
    readonly styled: number;
    readonly before: readonly string[];
    readonly after: readonly string[];
  }[];
  /** The boxes of the elements rendered only in the state, in document order. */
  readonly revealed: readonly LaidOutElement["box"][];
}

/** What the browser observed forcing the states on interactive elements. */
export interface StatesCapture {
  /** Interactive elements the states were forced on, at most `stateTargets`. */
  readonly targets: number;
  /** Those of the targets that can take focus. */
  readonly focusable: number;
  /** Whether the page has more interactive elements than `stateTargets`. */
  readonly truncated: boolean;
  readonly hover: StateObservation;
  readonly focus: StateObservation;
}

/** How an element takes the forced states, if it is interactive. */
export type StateTarget = "focusable" | "hoverable";

const interactiveRoles: ReadonlySet<string> = new Set(widgetRoles);
const knownRoles: ReadonlySet<string> = new Set(accessibilityRoles);
const formControls = new Set(["button", "input", "select", "textarea"]);

/**
 * Whether a rendered element is a state target, and whether it can take
 * focus: a link with `href`, a button, a form field, a `summary`, an element
 * with `tabindex` or with an interactive ARIA role. A disabled control is
 * hovered, not focused; an interactive role alone does not make an element
 * focusable. `name` is the element's name in any case; `attribute` reads an
 * attribute by its lowercase name.
 */
export function stateTarget(
  name: string,
  attribute: (name: string) => string | undefined,
): StateTarget | undefined {
  const element = name.toLowerCase();
  if (element === "input" && attribute("type")?.toLowerCase() === "hidden") {
    return undefined;
  }
  if (formControls.has(element)) {
    return attribute("disabled") === undefined ? "focusable" : "hoverable";
  }
  if (
    ((element === "a" || element === "area") &&
      attribute("href") !== undefined) ||
    element === "summary" ||
    attribute("tabindex") !== undefined
  ) {
    return "focusable";
  }
  // The first token of `role` is the one browsers use.
  const role = attribute("role")?.trim().toLowerCase().split(/\s+/)[0];
  return role !== undefined && interactiveRoles.has(role)
    ? "hoverable"
    : undefined;
}

/** The values of one rendered element that states read. */
export type StateElement = Pick<LaidOutElement, "name" | "box">;

/** What states are derived from. */
export interface StatesSource {
  /** What the browser observed, or `undefined` when states were not captured. */
  readonly states: StatesCapture | undefined;
  /** Rendered elements in document order, within `styledElements`. */
  readonly elements: readonly StateElement[];
  /** The accessibility tree's nodes, or `undefined` when it was not read. */
  readonly nodes: readonly AccessibleNode[] | undefined;
  /** The listed components' instance roots, by element index. */
  readonly components: ReadonlyMap<number, string>;
  /** A computed value or name from the page, sanitized and bounded. */
  readonly clean: (raw: string) => string;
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

/**
 * Every `url(…)` of a computed image left empty: an address the page loads
 * is not recorded. Browsers write a computed URL quoted.
 */
const urls = /url\((?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)]*)\)/gi;

const at = (values: readonly string[], property: StateProperty) =>
  values[stateProperties.indexOf(property)] ?? "";

/** The values a state's changes compare, keyed by `stateChangeProperties`. */
function changeValues(
  values: readonly string[],
  clean: (raw: string) => string,
): Record<StateChangeProperty, string> {
  const value = (property: StateProperty) => clean(at(values, property));
  const color = (property: StateProperty) => paletteColor(value(property));
  return {
    color: color("color"),
    "background-color": color("background-color"),
    "background-image": clean(
      at(values, "background-image").replace(urls, "url()"),
    ),
    "border-color": color("border-color"),
    "border-width": clean(
      sidesShorthand(
        at(values, "border-top-width"),
        at(values, "border-right-width"),
        at(values, "border-bottom-width"),
        at(values, "border-left-width"),
      ),
    ),
    "border-radius": clean(
      radiusValue([
        at(values, "border-top-left-radius"),
        at(values, "border-top-right-radius"),
        at(values, "border-bottom-right-radius"),
        at(values, "border-bottom-left-radius"),
      ]) ?? "0px",
    ),
    "box-shadow": value("box-shadow"),
    opacity: value("opacity"),
    visibility: value("visibility"),
    "font-weight": value("font-weight"),
    "text-decoration-line": value("text-decoration-line"),
    "outline-style": value("outline-style"),
    "outline-color": color("outline-color"),
    "outline-width": value("outline-width"),
  };
}

/**
 * The properties that change between `before` and `after`, in
 * `stateChangeProperties` order. A border color counts only where a border
 * is drawn, and an outline's color and width only where an outline is: a
 * text color change moves both through `currentcolor` without showing.
 */
function changesOf(
  before: Record<StateChangeProperty, string>,
  after: Record<StateChangeProperty, string>,
): StateChange[] {
  const noBorder =
    before["border-width"] === "0px" && after["border-width"] === "0px";
  const noOutline =
    before["outline-style"] === "none" && after["outline-style"] === "none";
  return stateChangeProperties.flatMap((property) => {
    const from = before[property];
    const to = after[property];
    if (
      from === to ||
      (noBorder && property === "border-color") ||
      (noOutline &&
        (property === "outline-color" || property === "outline-width"))
    ) {
      return [];
    }
    return [{ property, from, to }];
  });
}

/**
 * Derives the states: for each, the elements whose visual properties it
 * changes, grouped by element name, role, component and changes, at most
 * `blueprintLimits.stateGroups` groups ranked by elements, then by their
 * first element, and no more than `blueprintLimits.stateBytes` of them in
 * JSON; and the elements it reveals. `null` when the states were
 * not captured. Linear in the observed elements, apart from ranking groups.
 */
export function deriveStates(source: StatesSource): {
  states: BlueprintStates | null;
  /** Whether targets or groups beyond their bounds were left out. */
  truncated: boolean;
} {
  const captured = source.states;
  if (captured === undefined) {
    return { states: null, truncated: false };
  }
  const { elements, clean } = source;
  // Cleaned before it is lowercased, so that a secret is still redacted.
  const elementName = (name: string) =>
    clean(name).replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const roles = new Map<number, AccessibilityRole>();
  for (const node of source.nodes ?? []) {
    if (
      node.styled >= 0 &&
      !roles.has(node.styled) &&
      knownRoles.has(node.role)
    ) {
      roles.set(node.styled, node.role as AccessibilityRole);
    }
  }

  let truncated = captured.truncated;
  const derive = (observation: StateObservation): BlueprintState => {
    const groups = new Map<
      string,
      { group: Omit<StateGroup, "elements" | "boxes">; members: number[] }
    >();
    const seen = new Set<number>();
    for (const { styled, before, after } of observation.changed) {
      const element = elements[styled];
      if (
        element === undefined ||
        seen.has(styled) ||
        before.length !== stateProperties.length ||
        after.length !== stateProperties.length
      ) {
        continue;
      }
      seen.add(styled);
      const changes = changesOf(
        changeValues(before, clean),
        changeValues(after, clean),
      );
      if (changes.length === 0) {
        continue;
      }
      const group = {
        element: elementName(element.name),
        role: roles.get(styled) ?? null,
        component: source.components.get(styled) ?? null,
        changes,
      };
      const key = JSON.stringify(group);
      const entry = groups.get(key);
      if (entry === undefined) {
        groups.set(key, { group, members: [styled] });
      } else {
        entry.members.push(styled);
      }
    }

    const ranked = [...groups.values()]
      .map(({ group, members }) => ({
        group,
        members: members.toSorted((a, b) => a - b),
      }))
      .toSorted(
        (a, b) =>
          b.members.length - a.members.length ||
          (a.members[0] ?? 0) - (b.members[0] ?? 0),
      );
    const boxesOf = (members: readonly number[]) =>
      members.slice(0, blueprintLimits.stateBoxes).flatMap((index) => {
        const element = elements[index];
        return element === undefined ? [] : [boxOf(element.box)];
      });

    const listed: StateGroup[] = [];
    let bytes = 0;
    for (const { group, members } of ranked) {
      if (listed.length === blueprintLimits.stateGroups) {
        truncated = true;
        break;
      }
      const item: StateGroup = {
        element: group.element,
        role: group.role,
        component: group.component,
        elements: members.length,
        boxes: boxesOf(members),
        changes: group.changes,
      };
      bytes += encodeUtf8(JSON.stringify(item)).length;
      if (bytes > blueprintLimits.stateBytes) {
        truncated = true;
        break;
      }
      listed.push(item);
    }

    return {
      changed: ranked.reduce((sum, entry) => sum + entry.members.length, 0),
      groups: listed,
      revealed: {
        elements: observation.revealed.length,
        boxes: observation.revealed
          .slice(0, blueprintLimits.stateBoxes)
          .map(boxOf),
      },
    };
  };

  const derived = Object.fromEntries(
    elementStates.map((state) => [state, derive(captured[state])]),
  ) as Record<ElementState, BlueprintState>;
  const targets = Math.min(
    Math.max(0, whole(captured.targets)),
    blueprintLimits.stateTargets,
  );
  return {
    states: {
      targets,
      focusable: Math.min(Math.max(0, whole(captured.focusable)), targets),
      hover: derived.hover,
      focus: derived.focus,
    },
    truncated,
  };
}
