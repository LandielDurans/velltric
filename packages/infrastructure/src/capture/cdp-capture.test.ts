import { describe, expect, it } from "vitest";

import { blueprintLimits, computedStyleProperties } from "@velltric/core";

import {
  type DomSnapshot,
  documentSheets,
  domTreeOf,
  type StyleSheetHeader,
  styledElementsOf,
} from "./cdp-capture.js";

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
        [3, { position: 2, media: undefined }],
        [4, { position: 3, media: undefined }],
        [5, { position: 4, media: "print" }],
        [10, { position: 9, media: undefined }],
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

  it("returns an empty document when there is none", () => {
    expect(domTreeOf({ strings: [], documents: [] })).toStrictEqual({
      document: { kind: "document", children: [] },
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
    [10, { position: 3, media: undefined }],
    [20, { position: 7, media: "print" }],
    [30, { position: 5, media: undefined }],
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
  ];
  // The style summary's values, the layout's, then the tokens', in the order
  // of `computedStyleProperties`: a value of its own for each, so that
  // reading the wrong column shows.
  const values = [
    3, 4, 20, 5, 6, 7, 32, 11, 12, 13, 14, 21, 16, 17, 22, 18, 23, 24, 25, 26,
    27, 28, 29, 30, 31, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42,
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
          nodes: { nodeName: [0, 1, 2, 1, 1, 10] },
          layout: { nodeIndex, styles, bounds },
        },
      ],
    };
  }

  it("lists kept elements with a non-empty box, once each, in document order", () => {
    const result = styledElementsOf(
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
    });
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
    const result = styledElementsOf(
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

    expect(styledElementsOf(many, new Set(indices))).toHaveLength(
      blueprintLimits.styledElements + 1,
    );
    expect(
      styledElementsOf({ strings, documents: [{ nodes: {} }] }, new Set([0])),
    ).toStrictEqual([]);
  });
});
