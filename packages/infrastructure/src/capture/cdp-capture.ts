import {
  blueprintLimits,
  type CaptureLimitation,
  CaptureTimeoutError,
  computedStyleProperties,
  desktopViewport,
  type DomNode,
  type RawCapture,
  type StyledElement,
  type Viewport,
} from "@velltric/core";
import type { CDPSession } from "playwright-core";

/** Longest a capture may take, in milliseconds. */
export const captureTimeout = 60_000;

/** Tallest and widest screenshot, in CSS pixels. */
export const screenshotLimit = 16_384;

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
  }[];
  readonly strings: readonly string[];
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
export function domTreeOf(snapshot: DomSnapshot): {
  document: DomNode;
  shadowRootsSkipped: boolean;
  /** Backend node identifiers of the elements kept, outside shadow trees. */
  lightElements: ReadonlySet<number>;
  /** Snapshot indices of the elements kept, outside shadow trees. */
  elementIndices: ReadonlySet<number>;
} {
  const nodes = snapshot.documents[0]?.nodes;
  const string = (index: number | undefined) =>
    index === undefined || index < 0 ? "" : (snapshot.strings[index] ?? "");
  const root: Built = { kind: "document", children: [] };

  const lightElements = new Set<number>();
  const elementIndices = new Set<number>();

  if (nodes === undefined) {
    return {
      document: root,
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
    switch (type) {
      case 1: {
        const pairs = nodes.attributes?.[index] ?? [];
        const attributes: [string, string][] = [];
        for (let at = 0; at + 1 < pairs.length; at += 2) {
          attributes.push([string(pairs[at]), string(pairs[at + 1])]);
        }
        node = {
          kind: "element",
          name: string(nodes.nodeName?.[index]),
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
          lightElements.add(backendNodeId);
        }
      }
    }
  }

  return { document: root, shadowRootsSkipped, lightElements, elementIndices };
}

/**
 * The computed styles of the main document's kept elements, pseudo-elements
 * excepted, that are rendered with a non-empty box, in document order, at most one more than
 * `blueprintLimits.styledElements` so that a longer list can be reported.
 */
export function styledElementsOf(
  snapshot: DomSnapshot,
  elementIndices: ReadonlySet<number>,
): StyledElement[] {
  const main = snapshot.documents[0];
  const layout = main?.layout;
  const string = (index: number | undefined) =>
    index === undefined || index < 0 ? "" : (snapshot.strings[index] ?? "");
  const rendered: { index: number; values: readonly number[] }[] = [];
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
    rendered.push({ index, values });
  });

  return rendered
    .toSorted((a, b) => a.index - b.index)
    .slice(0, blueprintLimits.styledElements + 1)
    .map(({ index, values }) => {
      const value = (property: (typeof computedStyleProperties)[number]) =>
        string(values[computedStyleProperties.indexOf(property)]);
      return {
        name: string(main?.nodes.nodeName?.[index]),
        color: value("color"),
        backgroundColor: value("background-color"),
        borderColor: value("border-color"),
        fontFamily: value("font-family"),
        fontSize: value("font-size"),
        fontWeight: value("font-weight"),
        lineHeight: value("line-height"),
      };
    });
}

interface StyleSheetHeader {
  readonly styleSheetId: string;
  readonly frameId: string;
  readonly sourceURL: string;
  readonly origin: string;
  /** The element that owns the sheet; absent for constructed sheets. */
  readonly ownerNode?: number;
}

/**
 * Collects the page through the Chrome DevTools Protocol, never by running
 * code in it: the main document's DOM snapshot with the computed styles of
 * its rendered elements, the main frame's style sheets, and a full-page PNG
 * clipped to `screenshotLimit`. Fails with
 * `CaptureTimeoutError` after `captureTimeout`.
 */
export async function collectPage(
  session: CDPSession,
  url: string,
  viewport: Viewport = desktopViewport,
  timeout: number = captureTimeout,
): Promise<RawCapture> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new CaptureTimeoutError());
    }, timeout);
  });

  try {
    return await Promise.race([collect(session, url, viewport), expired]);
  } finally {
    clearTimeout(timer);
  }
}

async function collect(
  session: CDPSession,
  url: string,
  viewport: Viewport,
): Promise<RawCapture> {
  const limitations: CaptureLimitation[] = [];
  const tree = await session.send("Page.getFrameTree");
  const mainFrame = tree.frameTree.frame.id;

  const snapshot = (await session.send("DOMSnapshot.captureSnapshot", {
    computedStyles: [...computedStyleProperties],
  })) as unknown as DomSnapshot;
  const { document, shadowRootsSkipped, lightElements, elementIndices } =
    domTreeOf(snapshot);
  const styles = styledElementsOf(snapshot, elementIndices);
  if (shadowRootsSkipped) {
    limitations.push("shadow_roots_not_captured");
  }

  const headers: StyleSheetHeader[] = [];
  const onSheet = (event: { header: StyleSheetHeader }) => {
    headers.push(event.header);
  };
  session.on("CSS.styleSheetAdded", onSheet);
  const styleSheets: { sourceUrl: string; text: string }[] = [];
  try {
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    const seen = new Set<string>();
    for (const header of headers) {
      // Only sheets owned by an element of the main document that was kept:
      // not those of shadow trees, the browser's own, or constructed ones.
      if (
        header.origin !== "regular" ||
        header.frameId !== mainFrame ||
        header.ownerNode === undefined ||
        !lightElements.has(header.ownerNode) ||
        seen.has(header.styleSheetId)
      ) {
        continue;
      }
      seen.add(header.styleSheetId);
      const { text } = await session.send("CSS.getStyleSheetText", {
        styleSheetId: header.styleSheetId,
      });
      styleSheets.push({ sourceUrl: header.sourceURL, text });
    }
  } finally {
    session.off("CSS.styleSheetAdded", onSheet);
    await session.send("CSS.disable").catch(() => undefined);
    await session.send("DOM.disable").catch(() => undefined);
  }

  const metrics = await session.send("Page.getLayoutMetrics");
  const width = Math.max(1, Math.ceil(metrics.cssContentSize.width));
  const height = Math.max(1, Math.ceil(metrics.cssContentSize.height));
  if (width > screenshotLimit || height > screenshotLimit) {
    limitations.push("screenshot_clipped");
  }
  const shot = await session.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: {
      x: 0,
      y: 0,
      width: Math.min(width, screenshotLimit),
      height: Math.min(height, screenshotLimit),
      scale: 1,
    },
  });

  return {
    url,
    viewport,
    document,
    styleSheets,
    styles,
    screenshot: new Uint8Array(Buffer.from(shot.data, "base64")),
    limitations,
  };
}
