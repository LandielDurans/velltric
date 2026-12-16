import {
  type AnimationDirection,
  animationDirections,
  type AnimationFillMode,
  animationFillModes,
  type AnimationGroup,
  type AnimationPlayState,
  animationPlayStates,
  blueprintLimits,
  type BlueprintKeyframes,
  type BlueprintMotion,
  type CssAnimation,
  type DurationCount,
  type LayoutBox,
  type MotionGroupFields,
  type MotionValues,
  type Transition,
  type TransitionGroup,
  type UsageCount,
  type WebAnimationGroup,
  type WebAnimationTiming,
} from "./blueprint.js";
import { animationName, declaredMotion } from "./declared-motion.js";
import type { LaidOutElement } from "./derive-layout.js";
import { encodeUtf8 } from "./sanitize.js";

/** The kinds of animation the browser records. */
export const runningAnimationTypes = [
  "CSSAnimation",
  "CSSTransition",
  "WebAnimation",
] as const;
export type RunningAnimationType = (typeof runningAnimationTypes)[number];

/**
 * An animation the browser was running on a rendered element when the page
 * was captured, as it records it: times in milliseconds, `iterations`
 * `null` for ever. Its identifier and name are not kept: a script names a
 * Web Animation as it likes.
 */
export interface RunningAnimation {
  readonly type: RunningAnimationType;
  /** The element it runs on, by its index among the capture's styled elements. */
  readonly styled: number;
  readonly duration: number;
  readonly delay: number;
  readonly iterations: number | null;
  readonly easing: string;
  readonly direction: string;
  readonly fill: string;
  readonly playState: string;
}

/** What the browser recorded of the running animations. */
export interface RunningCapture {
  /**
   * Those running on the capture's styled elements, at most
   * `blueprintLimits.runningAnimations`.
   */
  readonly animations: readonly RunningAnimation[];
  /** Whether the browser recorded more than were read. */
  readonly truncated: boolean;
}

/** The values of one rendered element that motion reads. */
export type MotionElement = Pick<LaidOutElement, "name" | "box"> & MotionValues;

/** What motion is derived from. */
export interface MotionSource {
  /** Rendered elements in document order, within `styledElements`. */
  readonly elements: readonly MotionElement[];
  /** The running animations, or `undefined` when they were not read. */
  readonly running: RunningCapture | undefined;
  /**
   * The style sheets, sanitized, with the media each applies to, or
   * `undefined` when they were too large to sanitize.
   */
  readonly css:
    readonly { readonly text: string; readonly media?: string }[] | undefined;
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

/** Whole milliseconds within `blueprintLimits.motionTime`; `undefined` if not finite. */
function millisecondsOf(value: number): number | undefined {
  if (!Number.isFinite(value)) {
    return undefined;
  }
  const limit = blueprintLimits.motionTime;
  return Math.max(-limit, Math.min(limit, Math.round(value))) || 0;
}

const time = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(s|ms)$/i;

/** A computed time, `0.2s` or `200ms`, in whole milliseconds. */
function timeOf(text: string): number | undefined {
  const match = time.exec(text.trim());
  if (match === null) {
    return undefined;
  }
  const value = Number.parseFloat(match[1] ?? "");
  return millisecondsOf(match[2]?.toLowerCase() === "s" ? value * 1000 : value);
}

/** An iteration count: `null` for `infinite`, `undefined` if not one. */
function iterationsOf(text: string): number | null | undefined {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === "infinite") {
    return null;
  }
  if (!/^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/.test(trimmed)) {
    return undefined;
  }
  const value = Number.parseFloat(trimmed);
  return Number.isFinite(value)
    ? Math.min(value, blueprintLimits.motionTime)
    : undefined;
}

/**
 * The items of a comma-separated computed list, as written: a comma inside
 * brackets or a string, such as that of `cubic-bezier(…)`, or escaped,
 * splits nothing.
 */
export function listItems(value: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let quote = "";
  let from = 0;
  for (let index = 0; index < value.length; index += 1) {
    const character = value.charAt(index);
    if (character === "\\") {
      // What a backslash escapes is part of the item, a comma or quote too.
      index += 1;
    } else if (quote !== "") {
      if (character === quote) {
        quote = "";
      }
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === "(" || character === "[") {
      depth += 1;
    } else if ((character === ")" || character === "]") && depth > 0) {
      depth -= 1;
    } else if (character === "," && depth === 0) {
      items.push(value.slice(from, index).trim());
      from = index + 1;
    }
  }
  items.push(value.slice(from).trim());
  return items;
}

const oneOf = <T extends string>(
  allowed: readonly T[],
  value: string,
): T | undefined => {
  const lower = value.trim().toLowerCase();
  return (allowed as readonly string[]).includes(lower)
    ? (lower as T)
    : undefined;
};

/** The item of a list for the `index`th entry: lists repeat as CSS repeats them. */
const cycled = (items: readonly string[], index: number) =>
  items.length === 0 ? "" : (items[index % items.length] ?? "");

/**
 * Every `url(…)` and `src(…)` left empty, and every string: an address or a
 * text the page holds is not recorded.
 */
const addresses =
  /\b(url|src)\((?:\s*"(?:[^"\\]|\\.)*"\s*|\s*'(?:[^'\\]|\\.)*'\s*|[^)]*)\)/gi;
const strings = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g;
const withoutAddresses = (value: string) =>
  value.replace(addresses, "$1()").replace(strings, '""');

/** The `limit` most used values, most used first, then by value. */
function mostUsed<K extends string | number>(
  counts: ReadonlyMap<K, number>,
  limit: number,
): [K, number][] {
  return [...counts]
    .toSorted(([a, countA], [b, countB]) =>
      countA === countB ? (a < b ? -1 : a > b ? 1 : 0) : countB - countA,
    )
    .slice(0, limit);
}

/** Group members by key, then the groups ranked: most members first, then first member. */
class Groups<T> {
  readonly #groups = new Map<string, { value: T; members: number[] }>();

  add(key: string, value: T, member: number): void {
    const entry = this.#groups.get(key);
    if (entry === undefined) {
      this.#groups.set(key, { value, members: [member] });
    } else if (entry.members.at(-1) !== member) {
      entry.members.push(member);
    }
  }

  ranked(): { value: T; members: number[] }[] {
    return [...this.#groups.values()].toSorted(
      (a, b) =>
        b.members.length - a.members.length ||
        (a.members[0] ?? 0) - (b.members[0] ?? 0),
    );
  }
}

/**
 * At most `blueprintLimits.motionGroups` items, in order, no more than
 * `blueprintLimits.motionBytes` of them in JSON, and whether any was left
 * out: an item past the bytes left is skipped, and a smaller one after it
 * may still be listed.
 */
function bounded<T>(
  items: readonly T[],
  limit: number,
): { listed: T[]; truncated: boolean } {
  const listed: T[] = [];
  let bytes = 0;
  let truncated = false;
  for (const item of items) {
    if (listed.length === limit) {
      return { listed, truncated: true };
    }
    const size = encodeUtf8(JSON.stringify(item)).length;
    if (bytes + size > blueprintLimits.motionBytes) {
      truncated = true;
      continue;
    }
    bytes += size;
    listed.push(item);
  }
  return { listed, truncated };
}

/**
 * Derives the motion: the transitions and animations the rendered elements
 * declare, each element's grouped with those of elements of the same name
 * and component that declare the same; the keyframes they name; the
 * animations running when the page was captured, by kind, with the Web
 * Animations grouped by element, component and timing; the most used
 * durations and easings, each counted once per element, across its
 * transitions, animations and Web Animations; and the reduced-motion rules. A transition of no
 * duration, or an entry the browser wrote in a way not read, is left out.
 * Groups are ranked by elements, then by their first element, at most
 * `blueprintLimits.motionGroups` of each kind. Linear in the elements and
 * the sheets, apart from ranking.
 */
export function deriveMotion(source: MotionSource): {
  motion: BlueprintMotion;
  /** Whether entries, groups, keyframes or animations past their bounds were left out. */
  truncated: boolean;
} {
  const { elements, clean } = source;
  let truncated = false;
  // Cleaned before it is lowercased, so that a secret is still redacted.
  const elementName = (name: string) =>
    clean(name).replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const sheets = source.css?.filter((sheet) => sheet.media !== "not all");

  // Elements share their computed lists, so each distinct set is read once.
  const transitionsRead = new Map<string, Transition[]>();
  const transitionsOf = (element: MotionElement) => {
    const key = JSON.stringify([
      element.transitionProperty,
      element.transitionDuration,
      element.transitionTimingFunction,
      element.transitionDelay,
    ]);
    const known = transitionsRead.get(key);
    if (known !== undefined) {
      return known;
    }
    const read: Transition[] = [];
    const durations = listItems(element.transitionDuration);
    const easings = listItems(element.transitionTimingFunction);
    const delays = listItems(element.transitionDelay);
    listItems(element.transitionProperty).forEach((property, index) => {
      // One past the bound tells that it was reached.
      if (read.length > blueprintLimits.motionEntries) {
        return;
      }
      const duration = timeOf(cycled(durations, index));
      const delay = timeOf(cycled(delays, index));
      const easing = cycled(easings, index);
      if (
        property === "" ||
        property.toLowerCase() === "none" ||
        duration === undefined ||
        duration <= 0 ||
        delay === undefined ||
        easing === ""
      ) {
        return;
      }
      read.push({
        property: clean(property),
        duration,
        delay,
        easing: clean(easing),
      });
    });
    transitionsRead.set(key, read);
    return read;
  };

  /** An animation as read, its name as matched against keyframes. */
  type ReadAnimation = Omit<CssAnimation, "declared"> & {
    readonly matched: string | undefined;
  };
  const animationsRead = new Map<string, ReadAnimation[]>();
  const animationsOf = (element: MotionElement) => {
    const key = JSON.stringify([
      element.animationName,
      element.animationDuration,
      element.animationTimingFunction,
      element.animationDelay,
      element.animationIterationCount,
      element.animationDirection,
      element.animationFillMode,
      element.animationPlayState,
    ]);
    const known = animationsRead.get(key);
    if (known !== undefined) {
      return known;
    }
    const read: ReadAnimation[] = [];
    const durations = listItems(element.animationDuration);
    const easings = listItems(element.animationTimingFunction);
    const delays = listItems(element.animationDelay);
    const counts = listItems(element.animationIterationCount);
    const directions = listItems(element.animationDirection);
    const fills = listItems(element.animationFillMode);
    const plays = listItems(element.animationPlayState);
    listItems(element.animationName).forEach((name, index) => {
      if (read.length > blueprintLimits.motionEntries) {
        return;
      }
      const duration = timeOf(cycled(durations, index));
      const delay = timeOf(cycled(delays, index));
      const easing = cycled(easings, index);
      const iterations = iterationsOf(cycled(counts, index));
      const direction = oneOf<AnimationDirection>(
        animationDirections,
        cycled(directions, index),
      );
      const fillMode = oneOf<AnimationFillMode>(
        animationFillModes,
        cycled(fills, index),
      );
      const playState = oneOf<AnimationPlayState>(
        animationPlayStates,
        cycled(plays, index),
      );
      if (
        name === "" ||
        name.toLowerCase() === "none" ||
        duration === undefined ||
        duration < 0 ||
        delay === undefined ||
        easing === "" ||
        iterations === undefined ||
        direction === undefined ||
        fillMode === undefined ||
        playState === undefined
      ) {
        return;
      }
      const matched = animationName(name);
      read.push({
        name: clean(matched ?? name),
        duration,
        delay,
        easing: clean(easing),
        iterations,
        direction,
        fillMode,
        playState,
        matched,
      });
    });
    animationsRead.set(key, read);
    return read;
  };

  // Each element's entries, at most `motionEntries` of each kind.
  const read = elements.map((element) => {
    const transitions = transitionsOf(element);
    const animations = animationsOf(element);
    if (
      transitions.length > blueprintLimits.motionEntries ||
      animations.length > blueprintLimits.motionEntries
    ) {
      truncated = true;
    }
    return {
      transitions: transitions.slice(0, blueprintLimits.motionEntries),
      animations: animations.slice(0, blueprintLimits.motionEntries),
    };
  });

  // The keyframes the animations name, by how many elements name them.
  const named = new Map<string, number>();
  for (const { animations } of read) {
    for (const name of new Set(animations.map((entry) => entry.matched))) {
      if (name !== undefined) {
        named.set(name, (named.get(name) ?? 0) + 1);
      }
    }
  }
  const declared =
    sheets === undefined
      ? undefined
      : declaredMotion(
          sheets.map((sheet) => sheet.text),
          new Set(named.keys()),
        );

  const boxesOf = (members: readonly number[]) =>
    members.slice(0, blueprintLimits.motionBoxes).flatMap((index) => {
      const element = elements[index];
      return element === undefined ? [] : [boxOf(element.box)];
    });
  const groupFields = (
    value: { element: string; component: string | null },
    members: readonly number[],
  ): MotionGroupFields => ({
    element: value.element,
    component: value.component,
    elements: members.length,
    boxes: boxesOf(members),
  });

  const transitionGroups = new Groups<{
    element: string;
    component: string | null;
    transitions: readonly Transition[];
  }>();
  const animationGroups = new Groups<{
    element: string;
    component: string | null;
    animations: readonly CssAnimation[];
  }>();
  // Each element's distinct timings, Web Animations' included, for the scales.
  const timingsOf = new Map<
    number,
    { durations: Set<number>; easings: Set<string> }
  >();
  const addTiming = (index: number, duration: number, easing: string) => {
    let timings = timingsOf.get(index);
    if (timings === undefined) {
      timings = { durations: new Set(), easings: new Set() };
      timingsOf.set(index, timings);
    }
    if (duration > 0) {
      timings.durations.add(duration);
    }
    timings.easings.add(easing);
  };
  let transitioned = 0;
  let animated = 0;
  read.forEach(({ transitions, animations }, index) => {
    const element = elements[index];
    if (
      element === undefined ||
      (transitions.length === 0 && animations.length === 0)
    ) {
      return;
    }
    const name = elementName(element.name);
    const component = source.components.get(index) ?? null;
    if (transitions.length > 0) {
      transitioned += 1;
      const value = { element: name, component, transitions };
      transitionGroups.add(JSON.stringify(value), value, index);
    }
    if (animations.length > 0) {
      animated += 1;
      const value = {
        element: name,
        component,
        animations: animations.map(
          ({ matched, ...animation }): CssAnimation => ({
            ...animation,
            declared:
              declared === undefined
                ? null
                : matched !== undefined && declared.keyframes.has(matched),
          }),
        ),
      };
      animationGroups.add(JSON.stringify(value), value, index);
    }
    for (const entry of [...transitions, ...animations]) {
      addTiming(index, entry.duration, entry.easing);
    }
  });

  const transitionsListed = bounded(
    transitionGroups.ranked().map(({ value, members }): TransitionGroup => ({
      ...groupFields(value, members),
      transitions: value.transitions,
    })),
    blueprintLimits.motionGroups,
  );
  const animationsListed = bounded(
    animationGroups.ranked().map(({ value, members }): AnimationGroup => ({
      ...groupFields(value, members),
      animations: value.animations,
    })),
    blueprintLimits.motionGroups,
  );

  // Most named first; names that clean alike are listed once.
  let keyframes: BlueprintKeyframes[] | null = null;
  if (declared !== undefined) {
    const items: BlueprintKeyframes[] = [];
    const listedNames = new Set<string>();
    for (const [name] of mostUsed(named, named.size)) {
      const rule = declared.keyframes.get(name);
      const cleanName = clean(name);
      if (rule === undefined || listedNames.has(cleanName)) {
        continue;
      }
      listedNames.add(cleanName);
      truncated ||= rule.truncated;
      items.push({
        name: cleanName,
        steps: rule.steps.map((step) => ({
          offsets: step.offsets,
          declarations: step.declarations.map((declaration) => ({
            property: clean(declaration.property),
            value: clean(withoutAddresses(declaration.value)),
          })),
        })),
      });
    }
    const listed = bounded(items, blueprintLimits.keyframes);
    truncated ||= listed.truncated;
    keyframes = listed.listed;
  }

  let running: BlueprintMotion["running"] = null;
  if (source.running !== undefined) {
    truncated ||= source.running.truncated;
    const animations = source.running.animations.slice(
      0,
      blueprintLimits.runningAnimations,
    );
    const kinds = { CSSAnimation: 0, CSSTransition: 0, WebAnimation: 0 };
    const webGroups = new Groups<{
      element: string;
      component: string | null;
      timing: WebAnimationTiming;
    }>();
    // Grouped in element order, so that each group's members are sorted.
    const byElement = animations
      .map((animation, at) => ({ animation, at }))
      .toSorted(
        (a, b) => a.animation.styled - b.animation.styled || a.at - b.at,
      );
    for (const { animation } of byElement) {
      kinds[animation.type] += 1;
      const element = elements[animation.styled];
      const duration = millisecondsOf(animation.duration);
      const delay = millisecondsOf(animation.delay);
      const iterations =
        animation.iterations === null
          ? null
          : Number.isFinite(animation.iterations) && animation.iterations >= 0
            ? Math.min(animation.iterations, blueprintLimits.motionTime)
            : undefined;
      const direction = oneOf<AnimationDirection>(
        animationDirections,
        animation.direction,
      );
      const fillMode = oneOf<AnimationFillMode>(
        animationFillModes,
        animation.fill,
      );
      const playState = oneOf<AnimationPlayState>(
        animationPlayStates,
        animation.playState,
      );
      if (
        animation.type !== "WebAnimation" ||
        element === undefined ||
        duration === undefined ||
        duration < 0 ||
        delay === undefined ||
        iterations === undefined ||
        direction === undefined ||
        fillMode === undefined ||
        playState === undefined
      ) {
        continue;
      }
      const value = {
        element: elementName(element.name),
        component: source.components.get(animation.styled) ?? null,
        timing: {
          duration,
          delay,
          easing: clean(animation.easing),
          iterations,
          direction,
          fillMode,
          playState,
        },
      };
      webGroups.add(JSON.stringify(value), value, animation.styled);
      addTiming(animation.styled, duration, value.timing.easing);
    }
    const listed = bounded(
      webGroups.ranked().map(({ value, members }): WebAnimationGroup => ({
        ...groupFields(value, members),
        timing: value.timing,
      })),
      blueprintLimits.motionGroups,
    );
    truncated ||= listed.truncated;
    running = {
      cssAnimations: kinds.CSSAnimation,
      cssTransitions: kinds.CSSTransition,
      webAnimations: kinds.WebAnimation,
      groups: listed.listed,
    };
  }

  const durations = new Map<number, number>();
  const easings = new Map<string, number>();
  for (const timings of timingsOf.values()) {
    for (const duration of timings.durations) {
      durations.set(duration, (durations.get(duration) ?? 0) + 1);
    }
    for (const easing of timings.easings) {
      easings.set(easing, (easings.get(easing) ?? 0) + 1);
    }
  }
  const easingCounts: UsageCount[] = mostUsed(
    easings,
    blueprintLimits.motionScale,
  ).map(([value, count]) => ({ value, elements: count }));
  const durationCounts: DurationCount[] = mostUsed(
    durations,
    blueprintLimits.motionScale,
  ).map(([milliseconds, count]) => ({ milliseconds, elements: count }));

  return {
    motion: {
      transitions: { elements: transitioned, groups: transitionsListed.listed },
      animations: { elements: animated, groups: animationsListed.listed },
      keyframes,
      running,
      durations: durationCounts,
      easings: easingCounts,
      reducedMotion:
        sheets === undefined || declared === undefined
          ? null
          : {
              rules:
                declared.reducedMotion +
                sheets.filter((sheet) =>
                  /prefers-reduced-motion/i.test(sheet.media ?? ""),
                ).length,
            },
    },
    truncated:
      truncated || transitionsListed.truncated || animationsListed.truncated,
  };
}
