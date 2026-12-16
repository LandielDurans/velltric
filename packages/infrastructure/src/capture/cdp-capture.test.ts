import type { CDPSession } from "playwright-core";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  blueprintLimits,
  computedStyleProperties,
  desktopViewport,
  type DomNode,
  InvalidSectionError,
  SectionNotFoundError,
} from "@velltric/core";

import {
  accessibilityMargin,
  accessibilityTimeout,
  accessibleNodesOf,
  ancestorsOf,
  clipOf,
  collectPage,
  type DomSnapshot,
  documentSheets,
  domTreeOf,
  elementCountOf,
  onPage,
  resolveSection,
  sectionContext,
  sectionIn,
  type StyleSheetHeader,
  styledElementsOf,
  subtreeOf,
} from "./cdp-capture.js";
import { statesTimeout } from "./cdp-states.js";

describe("domTreeOf", () => {
  // Strings: 0 #document, 1 html, 2 HTML, 3 BODY, 4 P, 5 #text, 6 hello,
  // 7 class, 8 a, 9 I, 10 shadow, 11 #comment, 12 c, 13 ::before, 14 media,
  // 15 print
  const strings = [
    "#document",
    "html",
    "HTML",
    "BODY",
    "P",
    "#text",
    "hello",
    "class",
    "a",
    "I",
    "shadow",
    "#comment",
    "c",
    "::before",
    "media",
    "print",
  ];
  const snapshot: DomSnapshot = {
    strings,
    documents: [
      {
        nodes: {
          parentIndex: [-1, 0, 0, 2, 3, 4, 3, 6, 3, 3, 3],
          nodeType: [9, 10, 1, 1, 1, 3, 1, 3, 8, 1, 7],
          nodeName: [0, 1, 2, 3, 4, 5, 9, 5, 11, 13, 1],
          nodeValue: [-1, -1, -1, -1, -1, 6, -1, 10, 12, -1, -1],
          attributes: [[], [], [], [], [7, 8, 14, 15], [], [], [], [], [], []],
          backendNodeId: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
          shadowRootType: { index: [6] },
        },
      },
      { nodes: { nodeType: [9] } },
    ],
  };

  it("builds the main document, leaving shadow trees out and reporting them", () => {
    const { document, shadowRootsSkipped, lightElements, elementIndices } =
      domTreeOf(snapshot);

    expect(shadowRootsSkipped).toBe(true);
    expect([...elementIndices].toSorted((a, b) => a - b)).toStrictEqual([
      2, 3, 4, 9,
    ]);
    // HTML, BODY, P and the pseudo-element; not the shadow I (7).
    expect(lightElements).toStrictEqual(
      new Map([
        [3, { position: 2, name: "HTML", media: undefined }],
        [4, { position: 3, name: "BODY", media: undefined }],
        [5, { position: 4, name: "P", media: "print" }],
        [10, { position: 9, name: "::before", media: undefined }],
      ]),
    );
    expect(document).toStrictEqual({
      kind: "document",
      children: [
        { kind: "doctype" },
        {
          kind: "element",
          name: "HTML",
          attributes: [],
          children: [
            {
              kind: "element",
              name: "BODY",
              attributes: [],
              children: [
                {
                  kind: "element",
                  name: "P",
                  attributes: [
                    ["class", "a"],
                    ["media", "print"],
                  ],
                  children: [{ kind: "text", value: "hello" }],
                },
                { kind: "comment" },
                {
                  kind: "element",
                  name: "::before",
                  attributes: [],
                  children: [],
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it("returns the element at a section's index as built in the document", () => {
    const { document, section } = domTreeOf(snapshot, 4);
    const childrenOf = (node: DomNode | undefined): readonly DomNode[] =>
      node !== undefined && "children" in node ? node.children : [];
    const body = childrenOf(childrenOf(document)[1])[0];

    expect(section).toMatchObject({ kind: "element", name: "P" });
    // The same node, not a copy: the evidence is cut from the document.
    expect(section).toBe(childrenOf(body)[0]);
    expect(domTreeOf(snapshot).section).toBeUndefined();
  });

  it.each([
    ["a text node", 5],
    ["an element of a shadow tree", 6],
    ["the doctype", 1],
    ["an index past the end", 99],
  ])("returns no section at %s", (_description, index) => {
    expect(domTreeOf(snapshot, index).section).toBeUndefined();
  });

  it("lists a node and everything under it, shadow trees included", () => {
    const sorted = (indices: Set<number>) =>
      [...indices].toSorted((a, b) => a - b);

    expect(sorted(subtreeOf(snapshot, 3))).toStrictEqual([
      3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(sorted(subtreeOf(snapshot, 4))).toStrictEqual([4, 5]);
    expect(sorted(subtreeOf(snapshot, 6))).toStrictEqual([6, 7]);
    expect(sorted(subtreeOf(snapshot, 10))).toStrictEqual([10]);
  });

  it("returns an empty document when there is none", () => {
    expect(domTreeOf({ strings: [], documents: [] }, 0)).toStrictEqual({
      document: { kind: "document", children: [] },
      section: undefined,
      shadowRootsSkipped: false,
      lightElements: new Map(),
      elementIndices: new Set(),
    });
  });
});

describe("documentSheets", () => {
  const header = (
    styleSheetId: string,
    ownerNode: number | undefined,
    more: Partial<StyleSheetHeader> = {},
  ): StyleSheetHeader => ({
    styleSheetId,
    frameId: "main",
    sourceURL: `/${styleSheetId}.css`,
    origin: "regular",
    disabled: false,
    ...(ownerNode === undefined ? {} : { ownerNode }),
    ...more,
  });
  const owners = new Map([
    [10, { position: 3, name: "STYLE", media: undefined }],
    [20, { position: 7, name: "LINK", media: "print" }],
    [30, { position: 5, name: "STYLE", media: undefined }],
  ]);

  it("lists the main document's sheets in their owners' order, each once, with their media", () => {
    const sheets = documentSheets(
      [
        header("late", 20),
        header("b", 30),
        header("a", 10),
        header("a2", 10),
        header("b", 30),
        header("disabled", 30, { disabled: true }),
      ],
      owners,
      "main",
    );

    expect(
      sheets.map(({ header: sheet, media }) => [sheet.styleSheetId, media]),
    ).toStrictEqual([
      ["a", undefined],
      ["a2", undefined],
      ["b", undefined],
      ["disabled", "not all"],
      ["late", "print"],
    ]);
  });

  it("leaves out sheets of other frames, the browser, constructed ones and those of elements not kept", () => {
    expect(
      documentSheets(
        [
          header("frame", 10, { frameId: "child" }),
          header("agent", 10, { origin: "user-agent" }),
          header("constructed", undefined),
          header("shadow", 99),
        ],
        owners,
        "main",
      ),
    ).toStrictEqual([]);
  });
});

describe("styledElementsOf", () => {
  // Strings: 0 BODY, 1 DIV, 2 SPAN, 10 ::before, the others computed
  // values.
  const strings = [
    "BODY",
    "DIV",
    "SPAN",
    "rgb(0, 0, 0)",
    "rgb(255, 255, 255)",
    "Inter",
    "16px",
    "400",
    "normal",
    "rgb(1, 2, 3)",
    "::before",
    "flex",
    "sticky",
    "column",
    "wrap",
    "none",
    "100px 200px",
    "8px",
    "center",
    "0px",
    "rgb(4, 5, 6)",
    "50px 60px",
    "4px",
    "stretch",
    "1px",
    "2px",
    "3px",
    "5px",
    "6px",
    "7px",
    "9px",
    "10px",
    "1.5",
    "0.5px",
    "11px",
    "12px",
    "13px",
    "14px",
    "15px",
    "17px",
    "18px",
    "19px",
    "rgba(0, 0, 0, 0.2) 0px 1px 2px 0px",
    "url(a.png)",
    "0.75",
    "hidden",
    "only dark",
    "class",
    "card main",
    "id",
    "opacity, transform",
    "0.2s, 0.15s",
    "ease-out, linear",
    "0s, 0.05s",
    "spin",
    "1s",
    "linear",
    "-0.5s",
    "infinite",
    "alternate",
    "both",
    "paused",
  ];
  // The style summary's values, the layout's, the tokens', accessibility's,
  // then motion's, in the order of `computedStyleProperties`: a value of its
  // own for each, so that reading the wrong column shows.
  const values = [
    3, 4, 20, 5, 6, 7, 32, 11, 12, 13, 14, 21, 16, 17, 22, 18, 23, 24, 25, 26,
    27, 28, 29, 30, 31, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46,
    50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61,
  ];

  function snapshot(
    nodeIndex: number[],
    bounds: number[][],
    styles: number[][] = nodeIndex.map(() => values),
  ): DomSnapshot {
    return {
      strings,
      documents: [
        {
          nodes: {
            nodeName: [0, 1, 2, 1, 1, 10],
            // BODY: an id whose value is "class", then a class; the first
            // DIV: two classes, the first read; the second DIV: none.
            attributes: [[49, 47, 47, 48], [47, 1, 47, 2], [], []],
          },
          layout: { nodeIndex, styles, bounds },
        },
      ],
    };
  }

  it("lists kept elements with a non-empty box, once each, in document order", () => {
    const { styles: result, positions } = styledElementsOf(
      snapshot(
        [3, 0, 1, 1, 2, 4, 5],
        [
          [0, 0, 10, 10],
          [0, 0, 1280, 800],
          [0, 0, 5, 5],
          [0, 0, 5, 5],
          [0, 0, 0, 10],
          [0, 0, 10, 10],
          [0, 0, 10, 10],
        ],
        [values, values, [9, 4, 9, 5, 6, 7, 8], values, values, values, values],
      ),
      new Set([0, 1, 2, 3, 5]),
    );

    // Node 4 is not kept (a shadow tree), node 2 has an empty box and node 5
    // is a pseudo-element.
    expect(result.map((element) => element.name)).toStrictEqual([
      "BODY",
      "DIV",
      "DIV",
    ]);
    expect(result[0]).toStrictEqual({
      name: "BODY",
      color: "rgb(0, 0, 0)",
      backgroundColor: "rgb(255, 255, 255)",
      borderColor: "rgb(4, 5, 6)",
      fontFamily: "Inter",
      fontSize: "16px",
      fontWeight: "400",
      lineHeight: "1.5",
      box: { x: 0, y: 0, width: 1280, height: 800 },
      parent: -1,
      display: "flex",
      position: "sticky",
      flexDirection: "column",
      flexWrap: "wrap",
      gridTemplateColumns: "50px 60px",
      gridTemplateRows: "100px 200px",
      rowGap: "8px",
      columnGap: "4px",
      justifyContent: "center",
      alignItems: "stretch",
      marginTop: "1px",
      marginRight: "2px",
      marginBottom: "3px",
      marginLeft: "5px",
      paddingTop: "6px",
      paddingRight: "7px",
      paddingBottom: "9px",
      paddingLeft: "10px",
      letterSpacing: "0.5px",
      borderTopWidth: "11px",
      borderRightWidth: "12px",
      borderBottomWidth: "13px",
      borderLeftWidth: "14px",
      borderTopLeftRadius: "15px",
      borderTopRightRadius: "17px",
      borderBottomRightRadius: "18px",
      borderBottomLeftRadius: "19px",
      boxShadow: "rgba(0, 0, 0, 0.2) 0px 1px 2px 0px",
      backgroundImage: "url(a.png)",
      opacity: "0.75",
      visibility: "hidden",
      colorScheme: "only dark",
      transitionProperty: "opacity, transform",
      transitionDuration: "0.2s, 0.15s",
      transitionTimingFunction: "ease-out, linear",
      transitionDelay: "0s, 0.05s",
      animationName: "spin",
      animationDuration: "1s",
      animationTimingFunction: "linear",
      animationDelay: "-0.5s",
      animationIterationCount: "infinite",
      animationDirection: "alternate",
      animationFillMode: "both",
      animationPlayState: "paused",
      ownText: false,
      classes: "card main",
    });
    expect(result.map((element) => element.classes)).toStrictEqual([
      "card main",
      "DIV",
      "",
    ]);
    expect(positions).toStrictEqual(
      new Map([
        [0, 0],
        [1, 1],
        [3, 2],
      ]),
    );
    expect(new Set(values).size).toBe(values.length);
    expect(values).toHaveLength(computedStyleProperties.length);
    expect(result[1]?.color).toBe("rgb(1, 2, 3)");
  });

  it("gives each element its box and the position of its nearest listed ancestor", () => {
    // 0 document, 1 HTML, 2 BODY, 3 DIV without a box (display: contents),
    // 4 SPAN in it, 5 P with an empty box, 6 SPAN in it, 7 DIV, 8 DIV whose
    // parent index, a listed SPAN, does not come first, 9 SPAN of a shadow
    // tree, 10 SPAN in 7.
    const nodes = {
      parentIndex: [-1, 0, 1, 2, 3, 2, 5, 2, 10, 7, 7],
      nodeName: [1, 0, 0, 1, 2, 1, 2, 1, 1, 2, 2],
    };
    const { styles: result } = styledElementsOf(
      {
        strings,
        documents: [
          {
            nodes,
            layout: {
              nodeIndex: [1, 2, 4, 5, 6, 7, 8, 9, 10],
              styles: Array.from({ length: 9 }, () => values),
              bounds: [
                [0, 0, 1280, 900],
                [0, 0, 1280, 900],
                [8.5, -4.25, 100.75, 20],
                [0, 40, 1280, 0],
                [0, 40, 50, 20],
                [-50, 60, 30, 30],
                [0, 90, 10, 10],
                [0, 90, 10, 10],
                [0, 100, 10, 10],
              ],
            },
          },
        ],
      },
      new Set([1, 2, 3, 4, 5, 6, 7, 8, 10]),
    );

    expect(
      result.map((element) => [element.name, element.parent, element.box]),
    ).toStrictEqual([
      ["BODY", -1, { x: 0, y: 0, width: 1280, height: 900 }],
      ["BODY", 0, { x: 0, y: 0, width: 1280, height: 900 }],
      ["SPAN", 1, { x: 8.5, y: -4.25, width: 100.75, height: 20 }],
      ["SPAN", 1, { x: 0, y: 40, width: 50, height: 20 }],
      ["DIV", 1, { x: -50, y: 60, width: 30, height: 30 }],
      ["DIV", -1, { x: 0, y: 90, width: 10, height: 10 }],
      ["SPAN", 4, { x: 0, y: 100, width: 10, height: 10 }],
    ]);
  });

  it("returns one more element than the limit at most, and nothing without a layout", () => {
    const count = blueprintLimits.styledElements + 10;
    const indices = Array.from({ length: count }, (_, index) => index);
    const many: DomSnapshot = {
      strings,
      documents: [
        {
          nodes: { nodeName: indices.map(() => 1) },
          layout: {
            nodeIndex: indices,
            styles: indices.map(() => values),
            bounds: indices.map(() => [0, 0, 1, 1]),
          },
        },
      ],
    };

    expect(styledElementsOf(many, new Set(indices)).styles).toHaveLength(
      blueprintLimits.styledElements + 1,
    );
    expect(
      styledElementsOf({ strings, documents: [{ nodes: {} }] }, new Set([0])),
    ).toStrictEqual({ styles: [], positions: new Map() });
  });

  it("marks the elements that hold a text node with more than whitespace", () => {
    // 0 BODY; 1 DIV with text; 3 DIV with a no-break space, a space, a
    // line break and a tab; 5 SPAN with CDATA; 7 DIV whose text is in its
    // child, 8 SPAN.
    const text = [...strings, "\u00a0 \n\t", "x", "  hi  "];
    const at = (value: string) => text.indexOf(value);
    const result = styledElementsOf(
      {
        strings: text,
        documents: [
          {
            nodes: {
              parentIndex: [-1, 0, 1, 0, 3, 0, 5, 0, 7, 8, 9],
              nodeType: [1, 1, 3, 1, 3, 1, 4, 1, 1, 3, 3],
              nodeName: [0, 1, -1, 1, -1, 2, -1, 1, 2, -1, -1],
              nodeValue: [
                -1,
                -1,
                at("  hi  "),
                -1,
                at("\u00a0 \n\t"),
                -1,
                at("x"),
                -1,
                -1,
                at("x"),
                -1,
              ],
            },
            layout: {
              nodeIndex: [0, 1, 3, 5, 7, 8],
              styles: Array.from({ length: 6 }, () => values),
              bounds: Array.from({ length: 6 }, () => [0, 0, 10, 10]),
            },
          },
        ],
      },
      new Set([0, 1, 3, 5, 7, 8]),
    ).styles;

    expect(
      result.map((element) => [element.name, element.ownText]),
    ).toStrictEqual([
      ["BODY", false],
      ["DIV", true],
      ["DIV", false],
      ["SPAN", true],
      ["DIV", false],
      ["SPAN", true],
    ]);
  });
});

describe("accessibleNodesOf", () => {
  const lightElements = new Map([
    [11, { position: 4, name: "BUTTON", media: undefined }],
    [12, { position: 2, name: "H2", media: undefined }],
    [13, { position: 6, name: "IMG", media: undefined }],
    [14, { position: 8, name: "DIV", media: undefined }],
  ]);
  const positions = new Map([
    [4, 1],
    [2, 0],
  ]);
  const name = (
    value: unknown,
    sources: { type?: string; value?: unknown; superseded?: boolean }[] = [],
  ) => ({ value, sources });

  it("joins the counted nodes to their elements, in document order, without their names", () => {
    const nodes = accessibleNodesOf(
      [
        {
          role: { value: "button" },
          name: name("Send", [
            { type: "attribute", superseded: true, value: { value: "x" } },
            { type: "contents", value: { value: "Send" } },
          ]),
          backendDOMNodeId: 11,
        },
        {
          role: { value: "heading" },
          name: name("Title", [{ type: "contents", value: {} }]),
          properties: [
            { name: "focusable", value: { value: true } },
            { name: "level", value: { value: 2 } },
          ],
          backendDOMNodeId: 12,
        },
        {
          role: { value: "image" },
          name: name(""),
          backendDOMNodeId: 13,
        },
      ],
      lightElements,
      positions,
    );

    expect(nodes).toStrictEqual([
      {
        role: "heading",
        name: "contents",
        level: 2,
        element: "H2",
        styled: 0,
      },
      {
        role: "button",
        name: "contents",
        level: null,
        element: "BUTTON",
        styled: 1,
      },
      { role: "image", name: null, level: null, element: "IMG", styled: -1 },
    ]);
    expect(JSON.stringify(nodes)).not.toContain("Send");
    expect(JSON.stringify(nodes)).not.toContain("Title");
  });

  it.each([
    ["contents", "contents"],
    ["attribute", "attribute"],
    ["relatedElement", "related_element"],
    ["placeholder", "placeholder"],
    ["implicit", "other"],
    ["style", "other"],
    [undefined, "other"],
  ])("reads a name from a source of type %s as %s", (type, expected) => {
    const [node] = accessibleNodesOf(
      [
        {
          role: { value: "button" },
          name: name("Go", [
            { ...(type === undefined ? {} : { type }), value: {} },
          ]),
          backendDOMNodeId: 11,
        },
      ],
      lightElements,
      positions,
    );

    expect(node?.name).toBe(expected);
  });

  it.each([
    ["no source", name("Go")],
    [
      "only superseded sources",
      name("Go", [{ type: "contents", superseded: true, value: {} }]),
    ],
    ["sources without a value", name("Go", [{ type: "contents" }])],
  ])("reads a name with %s as from another source", (_description, value) => {
    const [node] = accessibleNodesOf(
      [{ role: { value: "link" }, name: value, backendDOMNodeId: 11 }],
      lightElements,
      positions,
    );

    expect(node?.name).toBe("other");
  });

  it.each([
    ["an empty name", name("")],
    ["a name of whitespace", name(" \n\t")],
    ["a name that is not text", name(3, [{ type: "contents", value: {} }])],
    ["no name", undefined],
  ])("reads %s as none", (_description, value) => {
    const [node] = accessibleNodesOf(
      [
        {
          role: { value: "link" },
          ...(value === undefined ? {} : { name: value }),
          backendDOMNodeId: 11,
        },
      ],
      lightElements,
      positions,
    );

    expect(node?.name).toBeNull();
  });

  it("leaves out ignored nodes, other roles, and nodes of no kept element", () => {
    expect(
      accessibleNodesOf(
        [
          { ignored: true, role: { value: "button" }, backendDOMNodeId: 11 },
          { role: { value: "generic" }, backendDOMNodeId: 14 },
          { role: { value: "StaticText" }, backendDOMNodeId: 14 },
          { role: { value: "RootWebArea" }, backendDOMNodeId: 14 },
          { role: { value: 1 }, backendDOMNodeId: 14 },
          { role: {}, backendDOMNodeId: 14 },
          {},
          { role: { value: "button" } },
          { role: { value: "button" }, backendDOMNodeId: 99 },
        ],
        lightElements,
        positions,
      ),
    ).toStrictEqual([]);
  });

  it("keeps a heading level only when it is a number", () => {
    const [node] = accessibleNodesOf(
      [
        {
          role: { value: "heading" },
          properties: [{ name: "level", value: { value: "2" } }],
          backendDOMNodeId: 14,
        },
      ],
      lightElements,
      positions,
    );

    expect(node).toStrictEqual({
      role: "heading",
      name: null,
      level: null,
      element: "DIV",
      styled: -1,
    });
  });
});

describe("collectPage accessibility", () => {
  // 0 document, 1 HTML, 2 BODY, 3 BUTTON.
  const page: DomSnapshot = {
    strings: ["#document", "HTML", "BODY", "BUTTON"],
    documents: [
      {
        nodes: {
          parentIndex: [-1, 0, 1, 2],
          nodeType: [9, 1, 1, 1],
          nodeName: [0, 1, 2, 3],
          backendNodeId: [1, 2, 3, 4],
        },
      },
    ],
  };
  const button = {
    role: { value: "button" },
    name: { value: "Send-name", sources: [{ type: "contents", value: {} }] },
    backendDOMNodeId: 4,
  };

  /** A session answering every call, and the tree as `tree` does. */
  function session(
    snapshot: DomSnapshot,
    tree: () => Promise<unknown>,
  ): { session: CDPSession; calls: string[] } {
    const calls: string[] = [];
    const answers: Record<string, () => Promise<unknown>> = {
      "Page.getFrameTree": () =>
        Promise.resolve({ frameTree: { frame: { id: "main" } } }),
      "DOMSnapshot.captureSnapshot": () => Promise.resolve(snapshot),
      "Page.getLayoutMetrics": () =>
        Promise.resolve({ cssContentSize: { width: 100, height: 100 } }),
      "Page.captureScreenshot": () => Promise.resolve({ data: "iVBORw==" }),
      "Accessibility.getFullAXTree": tree,
    };
    const fake = {
      send: (method: string) => {
        calls.push(method);
        return answers[method]?.() ?? Promise.resolve({});
      },
      on: () => fake,
      off: () => fake,
    };
    return { session: fake as unknown as CDPSession, calls };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads the tree last and keeps its nodes without their names", async () => {
    const { session: cdp, calls } = session(page, () =>
      Promise.resolve({ nodes: [button] }),
    );

    const capture = await collectPage(cdp, "https://app.example/");

    expect(capture.accessibility).toStrictEqual([
      {
        role: "button",
        name: "contents",
        level: null,
        element: "BUTTON",
        styled: -1,
      },
    ]);
    expect(JSON.stringify(capture)).not.toContain("Send-name");
    // After every other read, the states apart.
    const tree = calls.indexOf("Accessibility.getFullAXTree");
    expect(tree).toBeGreaterThan(calls.indexOf("Page.captureScreenshot"));
    expect(calls.indexOf("Animation.enable")).toBeGreaterThan(tree);
  });

  it("reads the running animations after the tree and before the states", async () => {
    const { session: cdp, calls } = session(page, () =>
      Promise.resolve({ nodes: [button] }),
    );

    const capture = await collectPage(cdp, "https://app.example/");

    expect(capture.running).toStrictEqual({ animations: [], truncated: false });
    const enabled = calls.indexOf("Animation.enable");
    const disabled = calls.indexOf("Animation.disable");
    expect(enabled).toBeGreaterThan(
      calls.indexOf("Accessibility.getFullAXTree"),
    );
    expect(disabled).toBeGreaterThan(enabled);
    // The states enable the domain again, to run the page faster.
    expect(calls.indexOf("Animation.setPlaybackRate")).toBeGreaterThan(
      disabled,
    );
    expect(calls.lastIndexOf("Animation.enable")).toBeGreaterThan(disabled);
  });

  it("leaves the tree out when reading it fails", async () => {
    const { session: cdp } = session(page, () =>
      Promise.reject(new Error("Accessibility is unavailable.")),
    );

    const capture = await collectPage(cdp, "https://app.example/");

    expect(capture.accessibility).toBeUndefined();
    expect(capture.limitations).toStrictEqual([]);
  });

  it("leaves the tree out when reading it takes too long", async () => {
    vi.useFakeTimers();
    const { session: cdp } = session(
      page,
      () => new Promise<never>(() => undefined),
    );

    const pending = collectPage(cdp, "https://app.example/");
    await vi.advanceTimersByTimeAsync(accessibilityTimeout - 1);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(statesTimeout);

    expect((await pending).accessibility).toBeUndefined();
  });

  it.each([
    ["no nodes", {}],
    ["a node that is not an object", { nodes: [null] }],
    [
      "properties that are not a list",
      { nodes: [{ ...button, properties: {} }] },
    ],
    [
      "name sources that are not a list",
      { nodes: [{ ...button, name: { value: "Send-name", sources: {} } }] },
    ],
  ])(
    "leaves the tree out, and keeps the capture, on a reply with %s",
    async (_description, reply) => {
      const { session: cdp } = session(page, () => Promise.resolve(reply));

      const capture = await collectPage(cdp, "https://app.example/");

      expect(capture.accessibility).toBeUndefined();
      expect(capture.screenshot.length).toBeGreaterThan(0);
    },
  );

  it("reads the tree only within the time the capture has left", async () => {
    vi.useFakeTimers();
    const timeout = accessibilityMargin + 4_000;
    const { session: cdp } = session(
      page,
      () => new Promise<never>(() => undefined),
    );

    const pending = collectPage(
      cdp,
      "https://app.example/",
      desktopViewport,
      timeout,
    );
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(timeout - accessibilityMargin - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(settled).toBe(true);
    expect((await pending).accessibility).toBeUndefined();
  });

  it("does not read the tree when the capture has no time left for it", async () => {
    const { session: cdp, calls } = session(page, () =>
      Promise.resolve({ nodes: [button] }),
    );

    const capture = await collectPage(
      cdp,
      "https://app.example/",
      desktopViewport,
      accessibilityMargin,
    );

    expect(capture.accessibility).toBeUndefined();
    expect(calls).not.toContain("Accessibility.getFullAXTree");
    expect(capture.running).toBeUndefined();
    expect(calls).not.toContain("Animation.enable");
  });

  it("counts elements alone, those of shadow trees included", () => {
    // A document, an element with text, a comment and a shadow root holding
    // an element.
    expect(
      elementCountOf({
        strings: [],
        documents: [
          {
            nodes: {
              parentIndex: [-1, 0, 1, 1, 1, 4],
              nodeType: [9, 1, 3, 8, 11, 1],
              shadowRootType: { index: [4] },
            },
          },
        ],
      }),
    ).toBe(2);
    expect(elementCountOf({ strings: [], documents: [] })).toBe(0);
  });

  it("counts the elements of shadow trees toward the bound", async () => {
    const count = blueprintLimits.accessibilityElements;
    // The document, a host, its shadow root, then `count` elements in it.
    const shadowed: DomSnapshot = {
      strings: ["#document", "I", "#document-fragment"],
      documents: [
        {
          nodes: {
            parentIndex: [-1, 0, 1, ...Array.from({ length: count }, () => 2)],
            nodeType: [9, 1, 11, ...Array.from({ length: count }, () => 1)],
            nodeName: [0, 1, 2, ...Array.from({ length: count }, () => 1)],
            backendNodeId: Array.from(
              { length: count + 3 },
              (_, index) => index + 1,
            ),
            shadowRootType: { index: [2] },
          },
        },
      ],
    };
    expect(elementCountOf(shadowed)).toBe(count + 1);

    const { session: cdp, calls } = session(shadowed, () =>
      Promise.resolve({ nodes: [] }),
    );
    const capture = await collectPage(cdp, "https://app.example/");

    expect(capture.accessibility).toBeUndefined();
    expect(capture.limitations).toStrictEqual(["shadow_roots_not_captured"]);
    expect(calls).not.toContain("Accessibility.getFullAXTree");
  });

  it("does not read the tree of a page of more elements than its bound", async () => {
    const count = blueprintLimits.accessibilityElements;
    // The document, then `elements` elements in a row under it.
    const crowded = (elements: number): DomSnapshot => ({
      strings: ["#document", "I"],
      documents: [
        {
          nodes: {
            parentIndex: [-1, ...Array.from({ length: elements }, () => 0)],
            nodeType: [9, ...Array.from({ length: elements }, () => 1)],
            nodeName: [0, ...Array.from({ length: elements }, () => 1)],
            backendNodeId: Array.from(
              { length: elements + 1 },
              (_, index) => index + 1,
            ),
          },
        },
      ],
    });

    const over = session(crowded(count + 1), () =>
      Promise.resolve({ nodes: [] }),
    );
    const capture = await collectPage(over.session, "https://app.example/");
    expect(capture.accessibility).toBeUndefined();
    expect(over.calls).not.toContain("Accessibility.getFullAXTree");
    expect(capture.running).toBeUndefined();
    expect(over.calls).not.toContain("Animation.enable");

    const within = session(crowded(count), () =>
      Promise.resolve({ nodes: [] }),
    );
    const read = await collectPage(within.session, "https://app.example/");
    expect(read.accessibility).toStrictEqual([]);
    expect(read.running).toStrictEqual({ animations: [], truncated: false });
  });
});

describe("sections", () => {
  // 0 document, 1 HTML, 2 BODY, 3 H1, 4 SECTION, 5 H2, 6 #text, 7 BUTTON.
  const page: DomSnapshot = {
    strings: [
      "#document",
      "HTML",
      "BODY",
      "H1",
      "SECTION",
      "H2",
      "#text",
      "BUTTON",
      "inside",
    ],
    documents: [
      {
        nodes: {
          parentIndex: [-1, 0, 1, 2, 2, 4, 5, 4],
          nodeType: [9, 1, 1, 1, 1, 1, 3, 1],
          nodeName: [0, 1, 2, 3, 4, 5, 6, 7],
          nodeValue: [-1, -1, -1, -1, -1, -1, 8, -1],
          backendNodeId: [1, 2, 3, 4, 5, 6, 7, 8],
        },
        layout: {
          nodeIndex: [1, 2, 3, 4, 5, 6, 7],
          bounds: [
            [0, 0, 1280, 2000],
            [0, 0, 1280, 2000],
            [0, 0, 1280, 100],
            [10.5, 1200.25, 600, 300.5],
            [10.5, 1200.25, 600, 40],
            [10.5, 1200.25, 60, 20],
            [10.5, 1250, 80, 30],
          ],
          styles: [[], [], [], [], [], [], []],
        },
        contentWidth: 1280,
        contentHeight: 2000,
      },
    ],
  };

  it("lists a node's ancestors, up to the document", () => {
    expect([...ancestorsOf(page, 6)]).toStrictEqual([5, 4, 2, 1, 0]);
    expect([...ancestorsOf(page, 0)]).toStrictEqual([]);
  });

  it("lists the rendered elements a section is within as its context", () => {
    expect(
      sectionContext(page, 4, new Set([1, 2, 3, 4, 5, 7]))?.map(
        ({ name, parent }) => [name, parent],
      ),
    ).toStrictEqual([
      ["HTML", -1],
      ["BODY", 0],
    ]);
    // Those not kept, such as shadow content, are left out.
    expect(
      sectionContext(page, 4, new Set([2, 4]))?.map(({ name }) => name),
    ).toStrictEqual(["BODY"]);
  });

  it("knows no context of a section within more elements than are listed", () => {
    const depth = blueprintLimits.styledElements + 1;
    const chain = Array.from({ length: depth + 1 }, (_, index) => index);
    const deep: DomSnapshot = {
      strings: ["DIV"],
      documents: [
        {
          nodes: {
            parentIndex: chain.map((index) => index - 1),
            nodeType: chain.map(() => 1),
            nodeName: chain.map(() => 0),
          },
          layout: {
            nodeIndex: chain,
            styles: chain.map(() => []),
            bounds: chain.map(() => [0, 0, 10, 10]),
          },
        },
      ],
    };

    expect(sectionContext(deep, depth, new Set(chain))).toBeUndefined();
    expect(sectionContext(deep, depth - 1, new Set(chain))).toHaveLength(
      depth - 1,
    );
  });

  it("stops at a parent that does not come before its child", () => {
    const looped: DomSnapshot = {
      strings: [],
      documents: [{ nodes: { parentIndex: [-1, 0, 3, 1] } }],
    };

    expect([...ancestorsOf(looped, 3)]).toStrictEqual([1, 0]);
    expect([...ancestorsOf(looped, 2)]).toStrictEqual([]);
  });

  it.each([
    ["inside the page", { x: 10, y: 10, width: 20, height: 20 }, true],
    ["across its left edge", { x: -10, y: 10, width: 20, height: 20 }, true],
    ["across its bottom edge", { x: 0, y: 990, width: 20, height: 20 }, true],
    ["left of it", { x: -20, y: 10, width: 20, height: 20 }, false],
    ["above it", { x: 10, y: -20, width: 20, height: 20 }, false],
    ["right of it", { x: 500, y: 10, width: 20, height: 20 }, false],
    ["below it", { x: 10, y: 1000, width: 20, height: 20 }, false],
  ])("tells a box %s apart", (_description, box, shown) => {
    expect(onPage(box, { width: 500, height: 1000 })).toBe(shown);
  });

  it("finds a section's element and its first box by backend node", () => {
    expect(sectionIn(page, 5)).toStrictEqual({
      index: 4,
      box: { x: 10.5, y: 1200.25, width: 600, height: 300.5 },
    });
  });

  it.each([
    ["a node the snapshot does not hold", 99],
    ["a node that is not an element", 7],
  ])("finds no section for %s", (_description, backendNodeId) => {
    expect(sectionIn(page, backendNodeId)).toBeUndefined();
  });

  it.each([
    ["no box", { nodeIndex: [1], bounds: [[0, 0, 1, 1]] }],
    ["an empty width", { nodeIndex: [4], bounds: [[0, 0, 0, 10]] }],
    ["an empty height", { nodeIndex: [4], bounds: [[0, 0, 10, 0]] }],
  ])("finds no section rendered with %s", (_description, layout) => {
    const [main] = page.documents;
    const without: DomSnapshot = {
      ...page,
      documents: [{ ...main, nodes: main?.nodes ?? {}, layout }],
    };

    expect(sectionIn(without, 5)).toBeUndefined();
  });

  it.each([
    [
      "a box in whole pixels",
      { x: 2, y: 3, width: 10, height: 20 },
      { x: 2, y: 3, width: 10, height: 20 },
    ],
    [
      "a box in fractions of pixels, widened to whole ones",
      { x: 2.5, y: 3.5, width: 10, height: 10 },
      { x: 2, y: 3, width: 11, height: 11 },
    ],
    [
      "a box partly left of and above the page",
      { x: -5.5, y: -1, width: 20, height: 11 },
      { x: 0, y: 0, width: 15, height: 10 },
    ],
    [
      "a box entirely above the page",
      { x: 0, y: -50, width: 20, height: 10 },
      { x: 0, y: 0, width: 20, height: 1 },
    ],
    [
      "a sliver",
      { x: 4, y: 10.2, width: 0.1, height: 0.1 },
      { x: 4, y: 10, width: 1, height: 1 },
    ],
  ])("clips the screenshot to %s", (_description, box, clip) => {
    expect(clipOf(box)).toStrictEqual(clip);
  });

  /** A session resolving selectors as the DOM domain would. */
  function dom(query: () => Promise<unknown>): {
    session: CDPSession;
    calls: string[];
  } {
    const calls: string[] = [];
    const answers: Record<string, (params: unknown) => Promise<unknown>> = {
      "DOM.getDocument": () => Promise.resolve({ root: { nodeId: 1 } }),
      "DOM.querySelectorAll": query,
      "DOM.describeNode": (params) =>
        Promise.resolve({
          node: {
            backendNodeId: (params as { nodeId: number }).nodeId === 11 ? 5 : 0,
          },
        }),
    };
    const fake = {
      send: (method: string, params: unknown) => {
        calls.push(
          method === "DOM.querySelectorAll"
            ? `${method} ${(params as { selector: string }).selector}`
            : method,
        );
        return answers[method]?.(params) ?? Promise.resolve({});
      },
    };
    return { session: fake as unknown as CDPSession, calls };
  }

  it("resolves a selector to its first match in document order, and counts them", async () => {
    const { session, calls } = dom(() =>
      Promise.resolve({ nodeIds: [11, 12, 13] }),
    );

    expect(await resolveSection(session, "main .card")).toStrictEqual({
      backendNodeId: 5,
      matches: 3,
    });
    expect(calls).toStrictEqual([
      "DOM.enable",
      "DOM.getDocument",
      "DOM.querySelectorAll main .card",
      "DOM.describeNode",
      "DOM.disable",
    ]);
  });

  it("refuses a selector the browser refuses, and disables the domain", async () => {
    const { session, calls } = dom(() =>
      Promise.reject(new Error("DOM Error while querying")),
    );

    await expect(resolveSection(session, "main >")).rejects.toBeInstanceOf(
      InvalidSectionError,
    );
    expect(calls.at(-1)).toBe("DOM.disable");
  });

  it("passes on any other failure of the query, and disables the domain", async () => {
    const gone = new Error("Could not find node with given id");
    const { session, calls } = dom(() => Promise.reject(gone));

    await expect(resolveSection(session, "main .card")).rejects.toBe(gone);
    expect(calls.at(-1)).toBe("DOM.disable");
  });

  it.each([
    ["no match", []],
    ["no node", [0]],
  ])("reports a selector with %s as not found", async (_description, ids) => {
    const { session, calls } = dom(() => Promise.resolve({ nodeIds: ids }));

    await expect(resolveSection(session, ".gone")).rejects.toBeInstanceOf(
      SectionNotFoundError,
    );
    expect(calls).not.toContain("DOM.describeNode");
    expect(calls.at(-1)).toBe("DOM.disable");
  });

  /** A session capturing `captured`, recording the screenshot's clip. */
  function capturing(
    nodeIds: number[],
    captured: DomSnapshot = page,
  ): {
    session: CDPSession;
    clips: unknown[];
  } {
    const clips: unknown[] = [];
    const { session: resolver } = dom(() => Promise.resolve({ nodeIds }));
    const answers: Record<string, (params: unknown) => Promise<unknown>> = {
      "Page.getFrameTree": () =>
        Promise.resolve({ frameTree: { frame: { id: "main" } } }),
      "DOMSnapshot.captureSnapshot": () => Promise.resolve(captured),
      "Page.getLayoutMetrics": () =>
        Promise.resolve({ cssContentSize: { width: 1280, height: 2000 } }),
      "Page.captureScreenshot": (params) => {
        clips.push((params as { clip: unknown }).clip);
        return Promise.resolve({ data: "iVBORw==" });
      },
      "Accessibility.getFullAXTree": () =>
        Promise.resolve({
          nodes: [
            { role: { value: "heading" }, backendDOMNodeId: 4 },
            { role: { value: "heading" }, backendDOMNodeId: 6 },
            { role: { value: "button" }, backendDOMNodeId: 8 },
          ],
        }),
    };
    const fake = {
      send: (method: string, params: unknown) =>
        method.startsWith("DOM.") && method !== "DOM.enable"
          ? resolver.send(method as "DOM.getDocument", params as never)
          : (answers[method]?.(params) ?? Promise.resolve({})),
      on: () => fake,
      off: () => fake,
    };
    return { session: fake as unknown as CDPSession, clips };
  }

  it("observes only the section's subtree, and clips the screenshot to its box", async () => {
    const { session, clips } = capturing([11, 12]);

    const capture = await collectPage(
      session,
      "https://app.example/",
      desktopViewport,
      30_000,
      "main section",
    );

    expect(capture.section).toMatchObject({
      element: { kind: "element", name: "SECTION" },
      matches: 2,
      box: { x: 10.5, y: 1200.25, width: 600, height: 300.5 },
    });
    // The page stays whole; the section is a node within it.
    expect(JSON.stringify(capture.document)).toContain('"H1"');
    expect(capture.styles.map((style) => style.name)).toStrictEqual([
      "SECTION",
      "H2",
      "BUTTON",
    ]);
    expect(capture.accessibility?.map((node) => node.element)).toStrictEqual([
      "H2",
      "BUTTON",
    ]);
    // What the section is within, for its context only.
    expect(
      capture.section?.ancestors?.map(({ name, parent }) => [name, parent]),
    ).toStrictEqual([
      ["HTML", -1],
      ["BODY", 0],
    ]);
    expect(clips).toStrictEqual([
      { x: 10, y: 1200, width: 601, height: 301, scale: 1 },
    ]);
  });

  it.each([
    ["within the section", 7, true],
    ["outside it", 3, false],
  ])("reports a shadow root %s only", async (_description, root, reported) => {
    const shadowed: DomSnapshot = {
      ...page,
      documents: page.documents.map((document) => ({
        ...document,
        nodes: { ...document.nodes, shadowRootType: { index: [root] } },
      })),
    };
    const { session } = capturing([11], shadowed);

    const capture = await collectPage(
      session,
      "https://app.example/",
      desktopViewport,
      30_000,
      "main section",
    );

    expect(capture.limitations.includes("shadow_roots_not_captured")).toBe(
      reported,
    );
  });

  it("reports a section drawn wholly outside the page as not found", async () => {
    // The section's box, the fourth listed, far left of the page.
    const outside: DomSnapshot = {
      ...page,
      documents: page.documents.map((document) => ({
        ...document,
        layout: {
          nodeIndex: [1, 2, 3, 4, 5, 6, 7],
          bounds: [
            [0, 0, 1280, 2000],
            [0, 0, 1280, 2000],
            [0, 0, 1280, 100],
            [-9999, 1200, 600, 300],
            [10.5, 1200.25, 600, 40],
            [10.5, 1200.25, 60, 20],
            [10.5, 1250, 80, 30],
          ],
          styles: [[], [], [], [], [], [], []],
        },
      })),
    };
    const { session, clips } = capturing([11], outside);

    await expect(
      collectPage(
        session,
        "https://app.example/",
        desktopViewport,
        30_000,
        "main section",
      ),
    ).rejects.toBeInstanceOf(SectionNotFoundError);
    expect(clips).toStrictEqual([]);
  });

  it("observes the whole page without a section", async () => {
    const { session, clips } = capturing([11]);

    const capture = await collectPage(session, "https://app.example/");

    expect(capture.section).toBeUndefined();
    expect(capture.styles.map((style) => style.name)).toStrictEqual([
      "HTML",
      "BODY",
      "H1",
      "SECTION",
      "H2",
      "BUTTON",
    ]);
    expect(clips).toStrictEqual([
      { x: 0, y: 0, width: 1280, height: 2000, scale: 1 },
    ]);
  });

  it("reports a section the snapshot does not hold as not found", async () => {
    const { session, clips } = capturing([12]);

    await expect(
      collectPage(
        session,
        "https://app.example/",
        desktopViewport,
        30_000,
        ".gone",
      ),
    ).rejects.toBeInstanceOf(SectionNotFoundError);
    expect(clips).toStrictEqual([]);
  });
});
