import {
  type AccessibilityRole,
  accessibilityRoles,
  type BlueprintComponent,
  type BlueprintComponents,
  blueprintLimits,
  className,
  type ComponentStyles,
  type Extent,
  flexDisplays,
  gridDisplays,
  type LayoutBox,
  type LayoutValues,
  type StyleValues,
  type TokenValues,
} from "./blueprint.js";
import type { AccessibleNode } from "./derive-accessibility.js";
import type { LaidOutElement } from "./derive-layout.js";
import { paletteColor, radiusValue } from "./derive-tokens.js";

/** The values of one rendered element that components read. */
export interface ComponentElement
  extends
    Pick<StyleValues, "color" | "backgroundColor" | "fontSize" | "fontWeight">,
    Pick<LaidOutElement, "name" | "box" | "parent" | "display">,
    Pick<
      LayoutValues,
      "paddingTop" | "paddingRight" | "paddingBottom" | "paddingLeft"
    >,
    Omit<TokenValues, "letterSpacing"> {
  /** Its `class` attribute, as read; empty when it has none. */
  readonly classes: string;
}

/** What components are derived from. */
export interface ComponentSource {
  /** Rendered elements in document order, within `styledElements`. */
  readonly elements: readonly ComponentElement[];
  /**
   * The accessibility tree's nodes, joined to the elements, or `undefined`
   * when it was not read.
   */
  readonly nodes: readonly AccessibleNode[] | undefined;
  /** A computed value or name from the page, sanitized and bounded. */
  readonly clean: (raw: string) => string;
  /**
   * Whether the elements without a parent among them are SVG content, as a
   * section within an `svg` element is.
   */
  readonly withinSvg?: boolean;
}

/** The shape of an element: its name and its children's shapes. */
interface Shape {
  readonly name: string;
  /** The shapes of its children, a run of the same shape counted once. */
  readonly children: readonly number[];
  /** Whether each child is repeated in a row in some instance. */
  readonly repeated: boolean[];
  /** Elements in the shape, a run of the same child counted once. */
  readonly size: number;
  /** The elements of this shape, last first. */
  readonly instances: number[];
}

const flex: ReadonlySet<string> = new Set(flexDisplays);
const knownRoles: ReadonlySet<string> = new Set(accessibilityRoles);
const grid: ReadonlySet<string> = new Set(gridDisplays);

/** ASCII whitespace, which separates class names. */
const classSeparator = /[\t\n\f\r ]+/;

/** Three digits in a row: an identifier or a hash, more than a name. */
const digitRun = /\d{3}/;

/** A whole number of CSS pixels, within `blueprintLimits.coordinate`. */
function whole(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const limit = blueprintLimits.coordinate;
  return Math.max(-limit, Math.min(limit, Math.round(value))) || 0;
}

const size = (value: number) => Math.max(0, whole(value));

function boxOf(box: LaidOutElement["box"]): LayoutBox {
  return {
    x: whole(box.x),
    y: whole(box.y),
    width: size(box.width),
    height: size(box.height),
  };
}

/**
 * Four side values as their shorthand writes them, top first: one value when
 * they are equal, two when top and bottom and left and right are, three when
 * left and right are.
 */
export function sidesShorthand(
  top: string,
  right: string,
  bottom: string,
  left: string,
): string {
  if (left !== right) {
    return `${top} ${right} ${bottom} ${left}`;
  }
  if (bottom !== top) {
    return `${top} ${right} ${bottom}`;
  }
  return right === top ? top : `${top} ${right}`;
}

/** The least and greatest of `values`, which are not empty. */
function extentOf(values: readonly number[]): Extent {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return { min, max };
}

/** The value every item has, or `null` when they differ. */
function shared<T>(items: readonly T[], value: (item: T) => string) {
  let first: string | undefined;
  for (const item of items) {
    const current = value(item);
    if (first === undefined) {
      first = current;
    } else if (current !== first) {
      return null;
    }
  }
  return first ?? null;
}

/**
 * Marks ranges of positions and tells how many marks cover one, each in
 * logarithmic time: a Fenwick tree of differences.
 */
class Coverage {
  readonly #tree: number[];

  constructor(length: number) {
    this.#tree = new Array<number>(length + 1).fill(0);
  }

  #add(position: number, delta: number): void {
    for (let at = position + 1; at < this.#tree.length; at += at & -at) {
      this.#tree[at] = (this.#tree[at] ?? 0) + delta;
    }
  }

  /** Covers the positions from `start` up to, not including, `end`. */
  cover(start: number, end: number): void {
    this.#add(start, 1);
    this.#add(end, -1);
  }

  covered(position: number): boolean {
    let sum = 0;
    for (let at = position + 1; at > 0; at -= at & -at) {
      sum += this.#tree[at] ?? 0;
    }
    return sum > 0;
  }
}

/**
 * Derives the components: structures the page repeats. The shape of a
 * rendered element is its name and its rendered children's shapes, in
 * order, a run of children of the same shape counted once; SVG content is a
 * leaf. A shape of at least two elements with at least
 * `componentInstances` instances is a component when one of its instances
 * lies outside every instance of a larger component. Components are ranked
 * by instances times elements, the elements of all their instances
 * together, then by their first instance, and at most
 * `blueprintLimits.components` are listed. Linear in the elements, apart
 * from logarithmic coverage checks.
 */
export function deriveComponents(source: ComponentSource): {
  components: BlueprintComponents;
  /** The listed components' instance roots, by element index, to their ids. */
  roots: ReadonlyMap<number, string>;
  /** Whether components beyond `blueprintLimits.components` were left out. */
  truncated: boolean;
} {
  const { elements, clean } = source;
  const count = elements.length;
  // An element whose parent does not come before it is taken as a root.
  const parentOf = (index: number) => {
    const parent = elements[index]?.parent ?? -1;
    return parent >= 0 && parent < index ? parent : -1;
  };

  const children: number[][] = elements.map(() => []);
  const inSvg: boolean[] = [];
  elements.forEach((element, index) => {
    const parent = parentOf(index);
    if (parent >= 0) {
      children[parent]?.push(index);
    }
    inSvg.push(
      parent >= 0
        ? inSvg[parent] === true || elements[parent]?.name === "svg"
        : source.withinSvg === true,
    );
  });

  const shapes: Shape[] = [];
  const interned = new Map<string, number>();
  const shapeOf: number[] = new Array<number>(count).fill(0);
  const subtree: number[] = new Array<number>(count).fill(1);
  const end: number[] = new Array<number>(count).fill(0);

  // Children come after their parent, so each is shaped first.
  for (let index = count - 1; index >= 0; index -= 1) {
    const element = elements[index];
    if (element === undefined) {
      continue;
    }
    const kids = children[index] ?? [];
    let elementsIn = 1;
    let last = index + 1;
    for (const kid of kids) {
      elementsIn += subtree[kid] ?? 1;
      last = Math.max(last, end[kid] ?? kid + 1);
    }
    subtree[index] = elementsIn;
    end[index] = last;

    const runs: number[] = [];
    const repeated: boolean[] = [];
    if (element.name !== "svg" && !inSvg[index]) {
      for (const kid of kids) {
        const kidShape = shapeOf[kid] ?? 0;
        if (runs.at(-1) === kidShape) {
          repeated[repeated.length - 1] = true;
        } else {
          runs.push(kidShape);
          repeated.push(false);
        }
      }
    }
    const key = `${element.name}\u0000${runs.join(",")}`;
    let id = interned.get(key);
    if (id === undefined) {
      id = shapes.length;
      interned.set(key, id);
      shapes.push({
        name: element.name,
        children: runs,
        repeated,
        size: 1 + runs.reduce((sum, run) => sum + (shapes[run]?.size ?? 0), 0),
        instances: [],
      });
    } else {
      const shape = shapes[id];
      repeated.forEach((again, at) => {
        if (again && shape !== undefined) {
          shape.repeated[at] = true;
        }
      });
    }
    shapeOf[index] = id;
    if (!inSvg[index]) {
      shapes[id]?.instances.push(index);
    }
  }

  // The outermost repeated shapes, largest first.
  const candidates = shapes
    .filter(
      (shape) =>
        shape.children.length > 0 &&
        shape.instances.length >= blueprintLimits.componentInstances,
    )
    .map((shape) => ({ shape, first: shape.instances.at(-1) ?? 0 }))
    .sort((a, b) => b.shape.size - a.shape.size || a.first - b.first);
  const coverage = new Coverage(count);
  const kept: { shape: Shape; first: number }[] = [];
  for (const candidate of candidates) {
    const { instances } = candidate.shape;
    if (instances.every((index) => coverage.covered(index))) {
      continue;
    }
    kept.push(candidate);
    for (const index of instances) {
      coverage.cover(index, end[index] ?? index + 1);
    }
  }
  // Instances times elements: the elements of every instance, together.
  const ranked = kept
    .map((candidate) => ({
      ...candidate,
      elements: candidate.shape.instances.reduce(
        (sum, index) => sum + (subtree[index] ?? 1),
        0,
      ),
    }))
    .sort((a, b) => b.elements - a.elements || a.first - b.first);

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

  const rootIds = new Map<number, string>();
  const items = ranked
    .slice(0, blueprintLimits.components)
    .map(({ shape }, rank): BlueprintComponent => {
      const id = `component-${String(rank + 1)}`;
      const instances = shape.instances.toReversed();
      for (const index of instances) {
        rootIds.set(index, id);
      }
      const roots = instances.flatMap((index) => {
        const element = elements[index];
        return element === undefined ? [] : [element];
      });
      const childNames = shape.children.map(
        (child, at) =>
          `${elementName(shapes[child]?.name ?? "")}${shape.repeated[at] === true ? "+" : ""}`,
      );
      let outline = `${elementName(shape.name)} > (${childNames.join(", ")})`;
      if (outline.length > blueprintLimits.outlineLength) {
        // Cut before a character, not inside a surrogate pair.
        const at = blueprintLimits.outlineLength - 1;
        const code = outline.charCodeAt(at);
        outline = `${outline.slice(0, code >= 0xdc00 && code <= 0xdfff ? at - 1 : at)}…`;
      }

      const parents = new Set<number>();
      for (const index of instances) {
        const parent = parentOf(index);
        if (parent >= 0) {
          parents.add(parent);
        }
      }
      const byDisplay = { grid: 0, flex: 0, other: 0 };
      for (const parent of parents) {
        const display = elements[parent]?.display ?? "";
        byDisplay[
          grid.has(display) ? "grid" : flex.has(display) ? "flex" : "other"
        ] += 1;
      }

      const role = shared(instances, (index) => roles.get(index) ?? "");
      const styles: ComponentStyles = {
        backgroundColor: shared(roots, (root) =>
          paletteColor(clean(root.backgroundColor)),
        ),
        color: shared(roots, (root) => paletteColor(clean(root.color))),
        fontSize: shared(roots, (root) => clean(root.fontSize)),
        fontWeight: shared(roots, (root) => clean(root.fontWeight)),
        padding: shared(roots, (root) =>
          clean(
            sidesShorthand(
              root.paddingTop,
              root.paddingRight,
              root.paddingBottom,
              root.paddingLeft,
            ),
          ),
        ),
        borderWidth: shared(roots, (root) =>
          clean(
            sidesShorthand(
              root.borderTopWidth,
              root.borderRightWidth,
              root.borderBottomWidth,
              root.borderLeftWidth,
            ),
          ),
        ),
        borderRadius: shared(roots, (root) =>
          clean(
            radiusValue([
              root.borderTopLeftRadius,
              root.borderTopRightRadius,
              root.borderBottomRightRadius,
              root.borderBottomLeftRadius,
            ]) ?? "0px",
          ),
        ),
        boxShadow: shared(roots, (root) => clean(root.boxShadow)),
      };

      return {
        id,
        element: elementName(shape.name),
        role: role === null || role === "" ? null : (role as AccessibilityRole),
        outline,
        classes: sharedClasses(roots, clean),
        instances: instances.length,
        elements: extentOf(instances.map((index) => subtree[index] ?? 1)),
        parents: { total: parents.size, ...byDisplay },
        width: extentOf(roots.map((root) => size(root.box.width))),
        height: extentOf(roots.map((root) => size(root.box.height))),
        boxes: roots
          .slice(0, blueprintLimits.componentBoxes)
          .map((root) => boxOf(root.box)),
        styles,
      };
    });

  return {
    components: { found: kept.length, items },
    roots: rootIds,
    truncated: kept.length > blueprintLimits.components,
  };
}

/**
 * The class names every root has, in the first root's order, at most
 * `componentClasses`: each a letter, then letters, digits, `-` or `_`, at
 * most `classNameLength` characters, with no run of three digits, and left
 * as it was by `clean`.
 */
function sharedClasses(
  roots: readonly ComponentElement[],
  clean: (raw: string) => string,
): string[] {
  const [first, ...rest] = roots;
  if (first === undefined) {
    return [];
  }
  const candidates = [
    ...new Set(
      first.classes
        .split(classSeparator)
        .filter(
          (name) =>
            className.test(name) &&
            !digitRun.test(name) &&
            clean(name) === name,
        ),
    ),
  ];
  if (candidates.length === 0) {
    return [];
  }
  const kept = new Set(candidates);
  for (const root of rest) {
    const names = new Set(root.classes.split(classSeparator));
    for (const name of kept) {
      if (!names.has(name)) {
        kept.delete(name);
      }
    }
    if (kept.size === 0) {
      return [];
    }
  }
  return [...kept].slice(0, blueprintLimits.componentClasses);
}
