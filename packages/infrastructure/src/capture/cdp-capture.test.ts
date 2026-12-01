import { describe, expect, it } from "vitest";

import { blueprintLimits } from "@velltric/core";

import {
  type DomSnapshot,
  domTreeOf,
  styledElementsOf,
} from "./cdp-capture.js";

describe("domTreeOf", () => {
  // Strings: 0 #document, 1 html, 2 HTML, 3 BODY, 4 P, 5 #text, 6 hello,
  // 7 class, 8 a, 9 I, 10 shadow, 11 #comment, 12 c, 13 ::before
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
          attributes: [[], [], [], [], [7, 8], [], [], [], [], [], []],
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
    expect([...lightElements].toSorted((a, b) => a - b)).toStrictEqual([
      3, 4, 5, 10,
    ]);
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
                  attributes: [["class", "a"]],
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
      lightElements: new Set(),
      elementIndices: new Set(),
    });
  });
});

describe("styledElementsOf", () => {
  // Strings: 0 BODY, 1 DIV, 2 SPAN, 3-9 the computed values, 10 ::before.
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
  ];
  const values = [3, 4, 3, 5, 6, 7, 8];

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
      borderColor: "rgb(0, 0, 0)",
      fontFamily: "Inter",
      fontSize: "16px",
      fontWeight: "400",
      lineHeight: "normal",
    });
    expect(result[1]?.color).toBe("rgb(1, 2, 3)");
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
