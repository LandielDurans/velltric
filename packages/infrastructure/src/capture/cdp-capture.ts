import {
  type AccessibleNode,
  accessibilityRoles,
  blueprintLimits,
  type CaptureLimitation,
  CaptureTimeoutError,
  computedStyleProperties,
  desktopViewport,
  type DomNode,
  InvalidSectionError,
  type NameSource,
  type RawCapture,
  type RawSection,
  SectionNotFoundError,
  type StyledElement,
  type Viewport,
} from "@velltric/core";
import type { CDPSession } from "playwright-core";

import {
  readRunningAnimations,
  runningMargin,
  runningTimeout,
} from "./cdp-animations.js";
import { observeStates, statesMargin, statesTimeout } from "./cdp-states.js";

/** Longest a capture may take, in milliseconds. */
export const captureTimeout = 60_000;

/** Tallest and widest screenshot, in CSS pixels. */
export const screenshotLimit = 16_384;

/** Longest the accessibility tree may take to read, in milliseconds. */
export const accessibilityTimeout = 10_000;

/**
 * Time the capture keeps for itself after reading the accessibility tree, in
 * milliseconds: the tree is not read when less than this is left.
 */
export const accessibilityMargin = 1_000;

/** The part of `DOMSnapshot.captureSnapshot` this adapter reads. */
export interface DomSnapshot {
  readonly documents: readonly {
    readonly nodes: {
      readonly parentIndex?: readonly number[];
      readonly nodeType?: readonly number[];
      readonly nodeName?: readonly number[];
      readonly nodeValue?: readonly number[];
      readonly backendNodeId?: readonly number[];
      readonly attributes?: readonly (readonly number[])[];
      readonly shadowRootType?: { readonly index: readonly number[] };
    };
    /** Rendered nodes: their computed styles, as string indices, and boxes. */
    readonly layout?: {
      readonly nodeIndex?: readonly number[];
      readonly styles?: readonly (readonly number[])[];
      readonly bounds?: readonly (readonly number[])[];
    };
    /** The size of the document's scrollable area, in CSS pixels. */
    readonly contentWidth?: number;
    readonly contentHeight?: number;
  }[];
  readonly strings: readonly string[];
}

/** An element of the main document, outside shadow trees. */
export interface LightElement {
  /** Its index in the snapshot, which lists nodes in document order. */
  readonly position: number;
  /** Its name, as the snapshot writes it: uppercase for HTML. */
  readonly name: string;
  /** Its `media` attribute, as written, if it has one. */
  readonly media: string | undefined;
}

type Built =
  | { kind: "document"; children: Built[] }
  | { kind: "doctype" }
  | {
      kind: "element";
      name: string;
      attributes: [string, string][];
      children: Built[];
    }
  | { kind: "text"; value: string }
  | { kind: "comment" };

/**
 * Turns the main document of a DOM snapshot into a tree. Nodes of shadow
 * trees, and everything under them, are left out and reported, and so are
 * node types a document cannot serialize. Pseudo-elements are kept as
 * elements named like `::before`; the sanitizer drops them, since HTML
 * cannot carry such names.
 */
export function domTreeOf(
  snapshot: DomSnapshot,
  sectionIndex?: number,
): {
  document: DomNode;
  /** The element at `sectionIndex`, as built in `document`, if any. */
  section: DomNode | undefined;
  shadowRootsSkipped: boolean;
  /**
   * The elements kept, outside shadow trees, by backend node identifier:
   * their position in document order and their `media` attribute, if any.
   */
  lightElements: ReadonlyMap<number, LightElement>;
  /** Snapshot indices of the elements kept, outside shadow trees. */
  elementIndices: ReadonlySet<number>;
} {
  const nodes = snapshot.documents[0]?.nodes;
  const string = (index: number | undefined) =>
    index === undefined || index < 0 ? "" : (snapshot.strings[index] ?? "");
  const root: Built = { kind: "document", children: [] };

  const lightElements = new Map<number, LightElement>();
  const elementIndices = new Set<number>();

  if (nodes === undefined) {
    return {
      document: root,
      section: undefined,
      shadowRootsSkipped: false,
      lightElements,
      elementIndices,
    };
  }

  const count = nodes.nodeType?.length ?? 0;
  const shadow = new Set(nodes.shadowRootType?.index ?? []);
  const built: (Built | undefined)[] = new Array<Built | undefined>(count);
  let shadowRootsSkipped = false;

  // Nodes come in document order, so a parent is always built before its
  // children.
  for (let index = 0; index < count; index += 1) {
    const parent = nodes.parentIndex?.[index] ?? -1;
    const type = nodes.nodeType?.[index];

    if (index === 0 && type === 9) {
      built[index] = root;
      continue;
    }

    const container = parent >= 0 ? built[parent] : undefined;
    if (shadow.has(index)) {
      shadowRootsSkipped = true;
      continue;
    }
    if (
      container === undefined ||
      !(container.kind === "document" || container.kind === "element")
    ) {
      continue;
    }

    let node: Built | undefined;
    let media: string | undefined;
    let name = "";
    switch (type) {
      case 1: {
        const pairs = nodes.attributes?.[index] ?? [];
        const attributes: [string, string][] = [];
        for (let at = 0; at + 1 < pairs.length; at += 2) {
          attributes.push([string(pairs[at]), string(pairs[at + 1])]);
        }
        media = attributes.find(([key]) => key === "media")?.[1];
        name = string(nodes.nodeName?.[index]);
        node = {
          kind: "element",
          name,
          attributes,
          children: [],
        };
        break;
      }
      case 3:
      case 4:
        node = { kind: "text", value: string(nodes.nodeValue?.[index]) };
        break;
      case 8:
        node = { kind: "comment" };
        break;
      case 10:
        node = { kind: "doctype" };
        break;
      default:
        node = undefined;
    }

    if (node !== undefined) {
      container.children.push(node);
      built[index] = node;
      const backendNodeId = nodes.backendNodeId?.[index];
      if (node.kind === "element") {
        elementIndices.add(index);
        if (backendNodeId !== undefined) {
          lightElements.set(backendNodeId, { position: index, name, media });
        }
      }
    }
  }

  const section = sectionIndex === undefined ? undefined : built[sectionIndex];
  return {
    document: root,
    section: section?.kind === "element" ? section : undefined,
    shadowRootsSkipped,
    lightElements,
    elementIndices,
  };
}

/**
 * The snapshot indices of node `root` and of every node under it, those of
 * shadow trees included. Nodes come in document order, so a node's parent
 * is known before it.
 */
export function subtreeOf(snapshot: DomSnapshot, root: number): Set<number> {
  const parents = snapshot.documents[0]?.nodes.parentIndex ?? [];
  const subtree = new Set<number>([root]);
  for (let index = root + 1; index < parents.length; index += 1) {
    const parent = parents[index] ?? -1;
    if (parent >= 0 && parent < index && subtree.has(parent)) {
      subtree.add(index);
    }
  }
  return subtree;
}

/** How Chromium refuses a selector it cannot parse. */
const selectorRefused = "DOM Error while querying";

/** A section's first match, by backend node identifier, and their number. */
export interface ResolvedSection {
  readonly backendNodeId: number;
  readonly matches: number;
}

/**
 * Resolves a section's selector against the main document through the DOM
 * domain, which runs no page code: the first element it matches, in
 * document order, and how many it matches. Shadow trees and frames are not
 * searched. `InvalidSectionError` when the browser refuses the selector,
 * `SectionNotFoundError` when nothing matches.
 */
export async function resolveSection(
  session: CDPSession,
  selector: string,
): Promise<ResolvedSection> {
  await session.send("DOM.enable");
  try {
    const { root } = await session.send("DOM.getDocument", { depth: 0 });
    let matched: readonly number[];
    try {
      ({ nodeIds: matched } = await session.send("DOM.querySelectorAll", {
        nodeId: root.nodeId,
        selector,
      }));
    } catch (error) {
      // The browser gives no reason for a selector it cannot parse, the one
      // failure a caller can fix; any other, such as a page navigating away,
      // is the capture's.
      if (error instanceof Error && error.message.includes(selectorRefused)) {
        throw new InvalidSectionError();
      }
      throw error;
    }
    const first = matched[0];
    if (first === undefined || first === 0) {
      throw new SectionNotFoundError();
    }
    const { node } = await session.send("DOM.describeNode", { nodeId: first });
    return { backendNodeId: node.backendNodeId, matches: matched.length };
  } finally {
    await session.send("DOM.disable").catch(() => undefined);
  }
}

/**
 * The snapshot indices of node `index`'s ancestors, those that come before
 * their child.
 */
export function ancestorsOf(snapshot: DomSnapshot, index: number): Set<number> {
  const parents = snapshot.documents[0]?.nodes.parentIndex ?? [];
  const ancestors = new Set<number>();
  let child = index;
  let parent = parents[child] ?? -1;
  while (parent >= 0 && parent < child) {
    ancestors.add(parent);
    child = parent;
    parent = parents[child] ?? -1;
  }
  return ancestors;
}

/**
 * The rendered elements node `index` is within, among `elementIndices`, as
 * `styledElementsOf` lists them: the context of a section. `undefined` when
 * there are more than `blueprintLimits.styledElements`.
 */
export function sectionContext(
  snapshot: DomSnapshot,
  index: number,
  elementIndices: ReadonlySet<number>,
): StyledElement[] | undefined {
  const { styles } = styledElementsOf(
    snapshot,
    new Set(
      [...ancestorsOf(snapshot, index)].filter((ancestor) =>
        elementIndices.has(ancestor),
      ),
    ),
  );
  return styles.length > blueprintLimits.styledElements ? undefined : styles;
}

/** Whether `box` shows anything of a page of `size`, from its origin. */
export function onPage(
  box: RawSection["box"],
  size: { readonly width: number; readonly height: number },
): boolean {
  return (
    box.x < size.width &&
    box.y < size.height &&
    box.x + box.width > 0 &&
    box.y + box.height > 0
  );
}

/**
 * Where a section is in a snapshot: the index of its element, outside
 * shadow trees, and its border box, the first the layout lists, or
 * `undefined` when the element is not there or not rendered with a box.
 */
export function sectionIn(
  snapshot: DomSnapshot,
  backendNodeId: number,
): { index: number; box: RawSection["box"] } | undefined {
  const main = snapshot.documents[0];
  const nodes = main?.nodes;
  const index = nodes?.backendNodeId?.indexOf(backendNodeId) ?? -1;
  if (index < 0 || nodes?.nodeType?.[index] !== 1) {
    return undefined;
  }
  const at = main?.layout?.nodeIndex?.indexOf(index) ?? -1;
  const bounds = at < 0 ? undefined : main?.layout?.bounds?.[at];
  const [x = 0, y = 0, width = 0, height = 0] = bounds ?? [];
  if (bounds === undefined || !(width > 0 && height > 0)) {
    return undefined;
  }
  return { index, box: { x, y, width, height } };
}

const propertyColumns: ReadonlyMap<string, number> = new Map(
  computedStyleProperties.map((property, column) => [property, column]),
);

/**
 * The computed styles, boxes and parents of the main document's kept
 * elements, pseudo-elements excepted, that are rendered with a non-empty
 * box, in document order, at most one more than
 * `blueprintLimits.styledElements` so that a longer list can be reported.
 * A box is the border box in page coordinates, as the browser reports it; a
 * parent is the position in the list of the nearest ancestor listed, or -1.
 * An element holds text of its own when one of its children is a text node
 * with more than whitespace. Also returns the position in the list of each
 * listed element, by snapshot index.
 */
export function styledElementsOf(
  snapshot: DomSnapshot,
  elementIndices: ReadonlySet<number>,
): {
  styles: StyledElement[];
  positions: ReadonlyMap<number, number>;
} {
  const main = snapshot.documents[0];
  const layout = main?.layout;
  const string = (index: number | undefined) =>
    index === undefined || index < 0 ? "" : (snapshot.strings[index] ?? "");
  const rendered: {
    index: number;
    values: readonly number[];
    box: readonly number[];
  }[] = [];
  const seen = new Set<number>();

  (layout?.nodeIndex ?? []).forEach((index, position) => {
    const box = layout?.bounds?.[position];
    const values = layout?.styles?.[position];
    if (
      !elementIndices.has(index) ||
      string(main?.nodes.nodeName?.[index]).startsWith("::") ||
      seen.has(index) ||
      values === undefined ||
      box === undefined ||
      !((box[2] ?? 0) > 0 && (box[3] ?? 0) > 0)
    ) {
      return;
    }
    seen.add(index);
    rendered.push({ index, values, box });
  });

  const kept = rendered
    .toSorted((a, b) => a.index - b.index)
    .slice(0, blueprintLimits.styledElements + 1);
  const positions = new Map(
    kept.map((element, position) => [element.index, position]),
  );
  // An element's `class` attribute, the first one, as written.
  const classesOf = (index: number) => {
    const pairs = main?.nodes.attributes?.[index] ?? [];
    for (let at = 0; at + 1 < pairs.length; at += 2) {
      if (string(pairs[at]) === "class") {
        return string(pairs[at + 1]);
      }
    }
    return "";
  };
  // The parents of text nodes with more than whitespace.
  const nodeTypes = main?.nodes.nodeType ?? [];
  const textParents = new Set<number>();
  nodeTypes.forEach((type, index) => {
    if (
      (type === 3 || type === 4) &&
      /\S/.test(string(main?.nodes.nodeValue?.[index]))
    ) {
      textParents.add(main?.nodes.parentIndex?.[index] ?? -1);
    }
  });
  // The nearest listed ancestor of every node up to the last listed one.
  // Nodes come in document order, so a parent's is known before its
  // children's; an index that does not come first is ignored.
  const parents = main?.nodes.parentIndex ?? [];
  const nearest = new Int32Array((kept.at(-1)?.index ?? -1) + 1).fill(-1);
  for (let index = 0; index < nearest.length; index += 1) {
    const parent = parents[index] ?? -1;
    if (parent >= 0 && parent < index) {
      nearest[index] = positions.get(parent) ?? nearest[parent] ?? -1;
    }
  }

  const styles = kept.map(({ index, values, box }): StyledElement => {
    const value = (property: (typeof computedStyleProperties)[number]) =>
      string(values[propertyColumns.get(property) ?? -1]);
    return {
      name: string(main?.nodes.nodeName?.[index]),
      color: value("color"),
      backgroundColor: value("background-color"),
      borderColor: value("border-color"),
      fontFamily: value("font-family"),
      fontSize: value("font-size"),
      fontWeight: value("font-weight"),
      lineHeight: value("line-height"),
      box: {
        x: box[0] ?? 0,
        y: box[1] ?? 0,
        width: box[2] ?? 0,
        height: box[3] ?? 0,
      },
      parent: nearest[index] ?? -1,
      display: value("display"),
      position: value("position"),
      flexDirection: value("flex-direction"),
      flexWrap: value("flex-wrap"),
      gridTemplateColumns: value("grid-template-columns"),
      gridTemplateRows: value("grid-template-rows"),
      rowGap: value("row-gap"),
      columnGap: value("column-gap"),
      justifyContent: value("justify-content"),
      alignItems: value("align-items"),
      marginTop: value("margin-top"),
      marginRight: value("margin-right"),
      marginBottom: value("margin-bottom"),
      marginLeft: value("margin-left"),
      paddingTop: value("padding-top"),
      paddingRight: value("padding-right"),
      paddingBottom: value("padding-bottom"),
      paddingLeft: value("padding-left"),
      letterSpacing: value("letter-spacing"),
      borderTopWidth: value("border-top-width"),
      borderRightWidth: value("border-right-width"),
      borderBottomWidth: value("border-bottom-width"),
      borderLeftWidth: value("border-left-width"),
      borderTopLeftRadius: value("border-top-left-radius"),
      borderTopRightRadius: value("border-top-right-radius"),
      borderBottomRightRadius: value("border-bottom-right-radius"),
      borderBottomLeftRadius: value("border-bottom-left-radius"),
      boxShadow: value("box-shadow"),
      backgroundImage: value("background-image"),
      opacity: value("opacity"),
      visibility: value("visibility"),
      colorScheme: value("color-scheme"),
      transitionProperty: value("transition-property"),
      transitionDuration: value("transition-duration"),
      transitionTimingFunction: value("transition-timing-function"),
      transitionDelay: value("transition-delay"),
      animationName: value("animation-name"),
      animationDuration: value("animation-duration"),
      animationTimingFunction: value("animation-timing-function"),
      animationDelay: value("animation-delay"),
      animationIterationCount: value("animation-iteration-count"),
      animationDirection: value("animation-direction"),
      animationFillMode: value("animation-fill-mode"),
      animationPlayState: value("animation-play-state"),
      ownText: textParents.has(index),
      classes: classesOf(index),
    };
  });
  return { styles, positions };
}

/** The part of an `Accessibility.getFullAXTree` node this adapter reads. */
export interface AxNode {
  readonly ignored?: boolean;
  readonly role?: { readonly value?: unknown };
  readonly name?: {
    readonly value?: unknown;
    readonly sources?: readonly {
      readonly type?: string;
      readonly value?: unknown;
      readonly superseded?: boolean;
    }[];
  };
  readonly properties?: readonly {
    readonly name?: string;
    readonly value?: { readonly value?: unknown };
  }[];
  readonly backendDOMNodeId?: number;
}

const countedRoles: ReadonlySet<string> = new Set(accessibilityRoles);

/** The kinds of name source of the protocol, as the core names them. */
const sourceKinds: ReadonlyMap<string, NameSource> = new Map([
  ["contents", "contents"],
  ["attribute", "attribute"],
  ["relatedElement", "related_element"],
  ["placeholder", "placeholder"],
]);

/**
 * Where a node's accessible name came from, or `null` when it has none or
 * only whitespace: the kind of the first source that gave a value and was
 * not superseded, `other` when none says. The name itself is dropped here.
 */
function nameSourceOf(name: AxNode["name"]): NameSource | null {
  if (typeof name?.value !== "string" || !/\S/.test(name.value)) {
    return null;
  }
  const used = name.sources?.find(
    (source) => source.value !== undefined && source.superseded !== true,
  );
  return sourceKinds.get(used?.type ?? "") ?? "other";
}

/**
 * The nodes of an accessibility tree that are not ignored, have a role among
 * `accessibilityRoles` and belong to a kept element, joined to it, in
 * document order: their role, where their name came from, their heading
 * level, their element's name and its position among the styled elements,
 * or -1. Names never leave this function.
 */
export function accessibleNodesOf(
  nodes: readonly AxNode[],
  lightElements: ReadonlyMap<number, LightElement>,
  positions: ReadonlyMap<number, number>,
): AccessibleNode[] {
  const joined: { position: number; node: AccessibleNode }[] = [];
  for (const node of nodes) {
    const role = node.role?.value;
    const element =
      node.backendDOMNodeId === undefined
        ? undefined
        : lightElements.get(node.backendDOMNodeId);
    if (
      node.ignored === true ||
      typeof role !== "string" ||
      !countedRoles.has(role) ||
      element === undefined
    ) {
      continue;
    }
    const level = node.properties?.find((property) => property.name === "level")
      ?.value?.value;
    joined.push({
      position: element.position,
      node: {
        role,
        name: nameSourceOf(node.name),
        level: typeof level === "number" ? level : null,
        element: element.name,
        styled: positions.get(element.position) ?? -1,
      },
    });
  }
  return joined
    .toSorted((a, b) => a.position - b.position)
    .map((entry) => entry.node);
}

/**
 * The number of elements of the main document, those of its shadow trees
 * included, which its accessibility tree also holds.
 */
export function elementCountOf(snapshot: DomSnapshot): number {
  let count = 0;
  for (const type of snapshot.documents[0]?.nodes.nodeType ?? []) {
    if (type === 1) {
      count += 1;
    }
  }
  return count;
}

/** The part of a `CSS.styleSheetAdded` header this adapter reads. */
export interface StyleSheetHeader {
  readonly styleSheetId: string;
  readonly frameId: string;
  readonly sourceURL: string;
  readonly origin: string;
  /** The element that owns the sheet; absent for constructed sheets. */
  readonly ownerNode?: number;
  readonly disabled: boolean;
}

/**
 * The main document's style sheets among those the browser announced, in
 * document order, each once, with the media it applies to. Only sheets
 * owned by an element of the main document that was kept: not those of
 * shadow trees, frames, the browser or constructed ones. The browser
 * announces sheets as they load, so they are sorted by their owners,
 * keeping the order of a single owner's sheets. The media is the owner's
 * `media` attribute, or `not all` for a disabled sheet.
 */
export function documentSheets(
  headers: readonly StyleSheetHeader[],
  lightElements: ReadonlyMap<number, LightElement>,
  mainFrame: string,
): { header: StyleSheetHeader; media: string | undefined }[] {
  const seen = new Set<string>();
  const owned: { header: StyleSheetHeader; owner: LightElement }[] = [];
  for (const header of headers) {
    const owner =
      header.ownerNode === undefined
        ? undefined
        : lightElements.get(header.ownerNode);
    if (
      header.origin !== "regular" ||
      header.frameId !== mainFrame ||
      owner === undefined ||
      seen.has(header.styleSheetId)
    ) {
      continue;
    }
    seen.add(header.styleSheetId);
    owned.push({ header, owner });
  }
  return owned
    .toSorted((a, b) => a.owner.position - b.owner.position)
    .map(({ header, owner }) => ({
      header,
      media: header.disabled ? "not all" : owner.media,
    }));
}

/**
 * Collects the page through the Chrome DevTools Protocol, never by running
 * code in it: the main document's DOM snapshot with the computed styles,
 * boxes and parents of its rendered elements and the size of the page, the
 * main frame's style sheets, a full-page PNG clipped to `screenshotLimit`,
 * the nodes of its accessibility tree, without their names, the animations
 * running on its elements, and what its interactive elements show with
 * `hover` and `focus` forced; not its requests, which `NetworkLog` reads. Fails with
 * `CaptureTimeoutError` after `captureTimeout`.
 *
 * With `section`, a CSS selector, the capture is restricted to the first
 * element of the main document it matches (see `resolveSection`): the
 * styles, accessibility nodes and states are those of the element and its
 * descendants, and the screenshot is clipped to its box. The document is
 * still the whole main document, for the core to read the page's title and
 * language from, with the section's element in it.
 */
export async function collectPage(
  session: CDPSession,
  url: string,
  viewport: Viewport = desktopViewport,
  timeout: number = captureTimeout,
  section?: string,
): Promise<Omit<RawCapture, "network">> {
  const deadline = Date.now() + timeout;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new CaptureTimeoutError());
    }, timeout);
  });

  try {
    return await Promise.race([
      collect(session, url, viewport, deadline, section),
      expired,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The main frame's full accessibility tree. Fails after `wait` milliseconds;
 * the browser may still finish it, unread.
 */
async function accessibilityTree(
  session: CDPSession,
  wait: number,
): Promise<AxNode[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new CaptureTimeoutError());
    }, wait);
  });
  try {
    const tree = await Promise.race([
      session.send("Accessibility.getFullAXTree"),
      expired,
    ]);
    return tree.nodes;
  } finally {
    clearTimeout(timer);
  }
}

async function collect(
  session: CDPSession,
  url: string,
  viewport: Viewport,
  deadline: number,
  selector: string | undefined,
): Promise<Omit<RawCapture, "network">> {
  const limitations: CaptureLimitation[] = [];
  const tree = await session.send("Page.getFrameTree");
  const mainFrame = tree.frameTree.frame.id;
  const resolved =
    selector === undefined
      ? undefined
      : await resolveSection(session, selector);

  const snapshot = (await session.send("DOMSnapshot.captureSnapshot", {
    computedStyles: [...computedStyleProperties],
  })) as unknown as DomSnapshot;
  const found =
    resolved === undefined
      ? undefined
      : sectionIn(snapshot, resolved.backendNodeId);
  if (resolved !== undefined && found === undefined) {
    throw new SectionNotFoundError();
  }
  const built = domTreeOf(snapshot, found?.index);
  const { document, lightElements } = built;
  const subtree =
    found === undefined ? undefined : subtreeOf(snapshot, found.index);
  // Within a section, only its element and descendants are observed.
  const elementIndices =
    subtree === undefined
      ? built.elementIndices
      : new Set(
          [...built.elementIndices].filter((index) => subtree.has(index)),
        );
  const observedElements =
    subtree === undefined
      ? lightElements
      : new Map(
          [...lightElements].filter(([, entry]) => subtree.has(entry.position)),
        );
  // The backend node identifiers under the section, for the states.
  const sectionNodes =
    subtree === undefined
      ? undefined
      : new Set(
          [...subtree].flatMap((index) => {
            const id = snapshot.documents[0]?.nodes.backendNodeId?.[index];
            return id === undefined ? [] : [id];
          }),
        );
  const shadowRootsSkipped =
    subtree === undefined
      ? built.shadowRootsSkipped
      : (snapshot.documents[0]?.nodes.shadowRootType?.index ?? []).some(
          (index) => subtree.has(index),
        );
  const sectionElement = built.section;
  if (found !== undefined && sectionElement === undefined) {
    throw new SectionNotFoundError();
  }
  const { styles, positions } = styledElementsOf(snapshot, elementIndices);
  // Read with the boxes, so both describe the same layout.
  const main = snapshot.documents[0];
  const pageSize = {
    width: main?.contentWidth ?? viewport.width,
    height: main?.contentHeight ?? viewport.height,
  };
  // A section drawn wholly outside the page has nothing to show.
  if (found !== undefined && !onPage(found.box, pageSize)) {
    throw new SectionNotFoundError();
  }
  const context =
    found === undefined
      ? undefined
      : sectionContext(snapshot, found.index, built.elementIndices);
  if (shadowRootsSkipped) {
    limitations.push("shadow_roots_not_captured");
  }

  const headers: StyleSheetHeader[] = [];
  const onSheet = (event: { header: StyleSheetHeader }) => {
    headers.push(event.header);
  };
  session.on("CSS.styleSheetAdded", onSheet);
  const styleSheets: RawCapture["styleSheets"][number][] = [];
  try {
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    for (const { header, media } of documentSheets(
      headers,
      lightElements,
      mainFrame,
    )) {
      const { text } = await session.send("CSS.getStyleSheetText", {
        styleSheetId: header.styleSheetId,
      });
      styleSheets.push({
        sourceUrl: header.sourceURL,
        text,
        ...(media === undefined ? {} : { media }),
      });
    }
  } finally {
    session.off("CSS.styleSheetAdded", onSheet);
    await session.send("CSS.disable").catch(() => undefined);
    await session.send("DOM.disable").catch(() => undefined);
  }

  // The page's content, or the section's box within it.
  const metrics = await session.send("Page.getLayoutMetrics");
  const area = found === undefined ? undefined : clipOf(found.box);
  const width =
    area?.width ?? Math.max(1, Math.ceil(metrics.cssContentSize.width));
  const height =
    area?.height ?? Math.max(1, Math.ceil(metrics.cssContentSize.height));
  if (width > screenshotLimit || height > screenshotLimit) {
    limitations.push("screenshot_clipped");
  }
  const shot = await session.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: {
      x: area?.x ?? 0,
      y: area?.y ?? 0,
      width: Math.min(width, screenshotLimit),
      height: Math.min(height, screenshotLimit),
      scale: 1,
    },
  });

  // Last, so that a slow tree delays nothing else, and within the time the
  // capture has left. On a page too large to read it, shadow trees included,
  // or when reading it fails, takes too long or gives a reply it cannot
  // read, it is left out.
  const wait = Math.min(
    accessibilityTimeout,
    deadline - Date.now() - accessibilityMargin,
  );
  const accessibility =
    elementCountOf(snapshot) > blueprintLimits.accessibilityElements ||
    wait <= 0
      ? undefined
      : await accessibilityTree(session, wait)
          .then((nodes) =>
            accessibleNodesOf(nodes, observedElements, positions),
          )
          .catch(() => undefined);

  // The running animations come before the states, which run them faster
  // and start transitions, within the time the capture has left, and on a
  // page small enough for the accessibility tree. They are left out when
  // reading them fails.
  const runningWait = Math.min(
    runningTimeout,
    deadline - Date.now() - runningMargin,
  );
  const running =
    elementCountOf(snapshot) > blueprintLimits.accessibilityElements ||
    runningWait <= 0
      ? undefined
      : await readRunningAnimations(session, snapshot, positions, runningWait);

  // The states come after every other read, which they would change, within
  // the time the capture has left, and on a page small enough for the
  // accessibility tree. They are left out when forcing them fails.
  const statesWait = Math.min(
    statesTimeout,
    deadline - Date.now() - statesMargin,
  );
  const states =
    elementCountOf(snapshot) > blueprintLimits.accessibilityElements ||
    statesWait <= 0
      ? undefined
      : await observeStates(
          session,
          snapshot,
          styles,
          observedElements,
          positions,
          statesWait,
          sectionNodes,
        );

  return {
    url,
    viewport,
    pageSize,
    document,
    styleSheets,
    styles,
    accessibility,
    states,
    running,
    ...(found === undefined ||
    sectionElement === undefined ||
    resolved === undefined
      ? {}
      : {
          section: {
            element: sectionElement,
            matches: resolved.matches,
            box: found.box,
            ancestors: context,
          },
        }),
    screenshot: new Uint8Array(Buffer.from(shot.data, "base64")),
    limitations,
  };
}

/**
 * The area of a section's box within the page, in whole CSS pixels: what of
 * it lies left of or above the page is left out, and it is never empty.
 */
export function clipOf(box: RawSection["box"]): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const left = Math.max(0, Math.floor(box.x));
  const top = Math.max(0, Math.floor(box.y));
  return {
    x: left,
    y: top,
    width: Math.max(1, Math.ceil(box.x + box.width) - left),
    height: Math.max(1, Math.ceil(box.y + box.height) - top),
  };
}
