import { describe, expect, it } from "vitest";

import { blueprintLimits } from "./blueprint.js";
import type { AccessibleNode } from "./derive-accessibility.js";
import {
  type ComponentElement,
  deriveComponents,
  sidesShorthand,
} from "./derive-components.js";

/** A rendered block with no padding, border, radius or shadow. */
const element = (
  name: string,
  parent: number,
  values: Partial<ComponentElement> = {},
): ComponentElement => ({
  name,
  parent,
  box: { x: 0, y: 0, width: 100, height: 50 },
  display: "block",
  color: "rgb(0, 0, 0)",
  backgroundColor: "rgba(0, 0, 0, 0)",
  fontSize: "16px",
  fontWeight: "400",
  paddingTop: "0px",
  paddingRight: "0px",
  paddingBottom: "0px",
  paddingLeft: "0px",
  borderTopWidth: "0px",
  borderRightWidth: "0px",
  borderBottomWidth: "0px",
  borderLeftWidth: "0px",
  borderTopLeftRadius: "0px",
  borderTopRightRadius: "0px",
  borderBottomRightRadius: "0px",
  borderBottomLeftRadius: "0px",
  boxShadow: "none",
  classes: "",
  ...values,
});

/** An element, its children and its values. */
type Spec = readonly [
  name: string,
  children?: readonly Spec[],
  values?: Partial<ComponentElement>,
];

/** Elements in document order, each with its parent's position. */
function build(
  specs: readonly Spec[],
  into: ComponentElement[] = [],
  parent = -1,
): ComponentElement[] {
  for (const [name, children = [], values = {}] of specs) {
    const index = into.length;
    into.push(element(name, parent, values));
    build(children, into, index);
  }
  return into;
}

/** Redacts `SECRET`, as page text is. */
const clean = (raw: string) => raw.replace(/SECRET/g, "[redacted]");

const derive = (
  elements: readonly ComponentElement[],
  nodes?: readonly AccessibleNode[],
) => deriveComponents({ elements, nodes, clean });

const outlines = (elements: readonly ComponentElement[]) =>
  derive(elements).components.items.map(
    (item) => `${String(item.instances)} ${item.outline}`,
  );

const repeat = <T>(times: number, make: (index: number) => T): T[] =>
  Array.from({ length: times }, (_, index) => make(index));

describe("sidesShorthand", () => {
  it.each([
    [["1px", "1px", "1px", "1px"], "1px"],
    [["1px", "2px", "1px", "2px"], "1px 2px"],
    [["1px", "2px", "3px", "2px"], "1px 2px 3px"],
    [["1px", "2px", "1px", "4px"], "1px 2px 1px 4px"],
    [["1px", "1px", "1px", "2px"], "1px 1px 1px 2px"],
    [["1px", "2px", "2px", "2px"], "1px 2px 2px"],
  ] as [[string, string, string, string], string][])(
    "writes %j as %s",
    (sides, expected) => {
      expect(sidesShorthand(...sides)).toBe(expected);
    },
  );
});

describe("deriveComponents", () => {
  it("finds a structure repeated three times, with what its instances share", () => {
    const card = (index: number): Spec => [
      "ARTICLE",
      [["IMG"], ["H3"], ["P", [["EM"]]], ["A"]],
      {
        box: { x: 320 * index, y: 100, width: 300, height: 200 + 10 * index },
        backgroundColor: "rgb(255, 255, 255)",
        color: index === 2 ? "rgb(1, 1, 1)" : "rgb(0, 0, 0)",
        paddingTop: "16px",
        paddingRight: "24px",
        paddingBottom: "16px",
        paddingLeft: "24px",
        borderTopWidth: "1px",
        borderRightWidth: "1px",
        borderBottomWidth: "1px",
        borderLeftWidth: "1px",
        borderTopLeftRadius: "8px",
        borderTopRightRadius: "8px",
        borderBottomRightRadius: "8px",
        borderBottomLeftRadius: "8px",
        boxShadow: "rgba(0, 0, 0, 0.2) 0px 1px 2px 0px",
        classes: "card",
      },
    ];
    const elements = build([
      ["BODY", [["SECTION", repeat(3, card), { display: "grid" }]]],
    ]);

    expect(derive(elements)).toStrictEqual({
      components: {
        found: 1,
        items: [
          {
            id: "component-1",
            element: "article",
            role: null,
            outline: "article > (img, h3, p, a)",
            classes: ["card"],
            instances: 3,
            elements: { min: 6, max: 6 },
            parents: { total: 1, grid: 1, flex: 0, other: 0 },
            width: { min: 300, max: 300 },
            height: { min: 200, max: 220 },
            boxes: repeat(3, (index) => ({
              x: 320 * index,
              y: 100,
              width: 300,
              height: 200 + 10 * index,
            })),
            styles: {
              backgroundColor: "#ffffff",
              color: null,
              fontSize: "16px",
              fontWeight: "400",
              padding: "16px 24px",
              borderWidth: "1px",
              borderRadius: "8px",
              boxShadow: "rgba(0, 0, 0, 0.2) 0px 1px 2px 0px",
            },
          },
        ],
      },
      roots: new Map([
        [2, "component-1"],
        [8, "component-1"],
        [14, "component-1"],
      ]),
      truncated: false,
    });
  });

  it("needs three instances and two elements", () => {
    const pair: Spec = ["LI", [["A"]]];

    expect(outlines(build([["UL", [pair, pair]]]))).toStrictEqual([]);
    expect(outlines(build([["UL", [pair, pair, pair]]]))).toStrictEqual([
      "3 li > (a)",
    ]);
    expect(
      outlines(build([["DIV", repeat(5, (): Spec => ["BUTTON"])]])),
    ).toStrictEqual([]);
  });

  it("counts a run of children of the same shape once, and marks it", () => {
    const plan = (items: number): Spec => [
      "DIV",
      [["H3"], ["UL", repeat(items, (): Spec => ["LI"])], ["BUTTON"]],
    ];
    const elements = build([["MAIN", [plan(4), plan(5), plan(1)]]]);
    const [item] = derive(elements).components.items;

    expect(item?.outline).toBe("div > (h3, ul, button)");
    expect(item?.instances).toBe(3);
    expect(item?.elements).toStrictEqual({ min: 5, max: 9 });

    // The run is marked when an instance repeats it.
    const lists = build([
      [
        "NAV",
        [
          ["UL", [["LI"], ["LI"]]],
          ["UL", [["LI"]]],
          ["UL", [["LI"]]],
        ],
      ],
    ]);
    expect(outlines(lists)).toStrictEqual(["3 ul > (li+)"]);
    const single = build([["NAV", repeat(3, (): Spec => ["UL", [["LI"]]])]]);
    expect(outlines(single)).toStrictEqual(["3 ul > (li)"]);
  });

  it("tells apart children in another order, and runs split by another child", () => {
    const elements = build([
      [
        "DIV",
        [
          ["P", [["B"], ["I"]]],
          ["P", [["I"], ["B"]]],
          ["P", [["B"], ["I"]]],
          ["P", [["B"], ["I"], ["B"]]],
          ["P", [["B"], ["I"], ["B"]]],
          ["P", [["B"], ["I"], ["B"]]],
        ],
      ],
    ]);

    expect(outlines(elements)).toStrictEqual(["3 p > (b, i, b)"]);
  });

  it("takes SVG content as a leaf, and none of it as a component", () => {
    const icon = (shapes: readonly string[]): Spec => [
      "BUTTON",
      [["svg", [["g", shapes.map((shape): Spec => [shape])]]]],
    ];
    const elements = build([
      [
        "DIV",
        [
          icon(["path"]),
          icon(["path", "circle"]),
          icon(["rect", "path", "path"]),
        ],
      ],
      ["svg", repeat(3, (): Spec => ["g", [["path"]]])],
    ]);
    const [button] = derive(elements).components.items;

    expect(outlines(elements)).toStrictEqual(["3 button > (svg)"]);
    // Every element counts, SVG content included.
    expect(button?.elements).toStrictEqual({ min: 4, max: 6 });
  });

  it("lists only the outermost, unless an instance lies outside the others", () => {
    const tags: Spec = ["DIV", [["SPAN"], ["SPAN"]]];
    const card: Spec = ["ARTICLE", [["H3"], tags]];
    const inside = build([["MAIN", [card, card, card]]]);
    const outside = build([["MAIN", [card, card, card, tags]]]);

    expect(outlines(inside)).toStrictEqual(["3 article > (h3, div)"]);
    expect(derive(inside).components.found).toBe(1);
    expect(outlines(outside)).toStrictEqual([
      "3 article > (h3, div)",
      "4 div > (span+)",
    ]);
  });

  it("ranks by instances times elements, then by the first instance", () => {
    const elements = build([
      ["DIV", repeat(3, (): Spec => ["LI", [["A"]]])],
      // A shape of two, but 18 elements in all.
      ["DIV", repeat(3, (): Spec => ["UL", repeat(5, (): Spec => ["LI"])])],
      ["DIV", repeat(3, (): Spec => ["DT", [["B"]]])],
      ["DIV", repeat(4, (): Spec => ["SECTION", [["H2"], ["P"]]])],
      ["DIV", repeat(6, (): Spec => ["DD", [["I"]]])],
    ]);

    expect(
      derive(elements).components.items.map((item) => item.id),
    ).toStrictEqual([
      "component-1",
      "component-2",
      "component-3",
      "component-4",
      "component-5",
    ]);
    expect(outlines(elements)).toStrictEqual([
      "3 ul > (li+)",
      "4 section > (h2, p)",
      "6 dd > (i)",
      "3 li > (a)",
      "3 dt > (b)",
    ]);
  });

  it("lists at most the bound, counts them all, and says so", () => {
    const shapes = (count: number) =>
      build(
        repeat(count, (index): Spec => [
          "DIV",
          repeat(3, (): Spec => [`X-${String(index)}`, [["B"]]]),
        ]),
      );
    const bound = blueprintLimits.components;

    const over = derive(shapes(bound + 1));
    expect(over.components.items).toHaveLength(bound);
    expect(over.components.found).toBe(bound + 1);
    expect(over.truncated).toBe(true);
    const at = derive(shapes(bound));
    expect(at.components.items).toHaveLength(bound);
    expect(at.truncated).toBe(false);
  });

  it("keeps an outline of the bound whole, and cuts one beyond it", () => {
    const outline = (length: number) => {
      const name = `X-${"Y".repeat(length - 10)}`;
      const elements = build([
        ["MAIN", repeat(3, (): Spec => ["DIV", [[name]]])],
      ]);
      return derive(elements).components.items[0]?.outline;
    };
    const bound = blueprintLimits.outlineLength;

    expect(outline(bound)).toBe(`div > (x-${"y".repeat(bound - 10)})`);
    expect(outline(bound + 1)).toBe(`div > (x-${"y".repeat(bound - 10)}…`);
  });

  it("cuts the outline between characters, never inside a pair", () => {
    const name = `XY-${"\u{1F600}".repeat(100)}`;
    const elements = build([
      ["SECTION", repeat(3, (): Spec => ["DIV", [[name]]])],
    ]);
    const [item] = derive(elements).components.items;

    // The bound falls on the second half of the 95th pair.
    expect(item?.outline).toBe(`div > (xy-${"\u{1F600}".repeat(94)}…`);
  });

  it("cuts the outline at its bound", () => {
    const wide: Spec = [
      "DIV",
      repeat(60, (index): Spec => [`X-${String(index)}`]),
    ];
    const [item] = derive(build([["MAIN", [wide, wide, wide]]])).components
      .items;

    expect(item?.outline).toHaveLength(blueprintLimits.outlineLength);
    expect(item?.outline.endsWith("…")).toBe(true);
    expect(item?.outline.startsWith("div > (x-0, x-1, ")).toBe(true);
  });

  it("keeps class names every instance shares, filtered, in the first one's order", () => {
    const listed = (...classes: string[]) => {
      const elements = build([
        [
          "UL",
          classes.map((value): Spec => ["LI", [["A"]], { classes: value }]),
        ],
      ]);
      return derive(elements).components.items[0]?.classes;
    };

    expect(listed("b a c d", "a b c d", "d c b a")).toStrictEqual([
      "b",
      "a",
      "c",
    ]);
    expect(listed("item item\tactive", "item\nx", "  item  ")).toStrictEqual([
      "item",
    ]);
    expect(listed("item", "item", "other")).toStrictEqual([]);
    expect(
      listed(
        "user-48213 x123 1st -a _a a:b é card",
        "user-48213 x123 1st -a _a a:b é card",
        "user-48213 x123 1st -a _a a:b é card",
      ),
    ).toStrictEqual(["card"]);
    const long = `a${"b".repeat(31)}`;
    expect(
      listed(`${long} ${long}b`, `${long} ${long}b`, `${long} ${long}b`),
    ).toStrictEqual([long]);
    expect(
      listed("SECRET ok-12", "SECRET ok-12", "SECRET ok-12"),
    ).toStrictEqual(["ok-12"]);
    expect(listed("", "", "")).toStrictEqual([]);
  });

  it("gives the role every instance has in the accessibility tree", () => {
    const elements = build([["UL", repeat(3, (): Spec => ["LI", [["A"]]])]]);
    const node = (styled: number, role = "link"): AccessibleNode => ({
      role,
      name: "contents",
      level: null,
      element: "LI",
      styled,
    });
    const role = (nodes?: readonly AccessibleNode[]) =>
      derive(elements, nodes).components.items[0]?.role;

    expect(role([node(1), node(3), node(5)])).toBe("link");
    expect(role([node(1), node(3), node(5, "button")])).toBeNull();
    expect(role([node(1), node(3)])).toBeNull();
    expect(role([node(1), node(1, "button"), node(3), node(5)])).toBe("link");
    // A role outside the blueprint's is not one.
    expect(role([node(1, "made-up"), node(1), node(3), node(5)])).toBe("link");
    expect(
      role([node(1, "made-up"), node(3, "made-up"), node(5, "made-up")]),
    ).toBeNull();
    expect(role()).toBeNull();
  });

  it("counts the elements that hold the instances once each, by display", () => {
    const item: Spec = ["LI", [["A"]]];
    const elements = build([
      ["UL", [item, item], { display: "grid" }],
      ["UL", [item], { display: "inline-grid" }],
      ["UL", [item, item], { display: "inline-flex" }],
      ["UL", [item], { display: "block" }],
      item,
    ]);
    // The lists rank first: 16 elements in all, against the items' 14.
    const [lists, list] = derive(elements).components.items;

    expect(lists?.outline).toBe("ul > (li+)");
    expect(list?.instances).toBe(7);
    expect(list?.parents).toStrictEqual({
      total: 4,
      grid: 2,
      flex: 1,
      other: 1,
    });
    expect(list?.boxes).toHaveLength(blueprintLimits.componentBoxes);
  });

  it("writes padding, border width and radius as their shorthands, and colors as the palette does", () => {
    const sides = {
      paddingTop: "1px",
      paddingRight: "2px",
      paddingBottom: "3px",
      paddingLeft: "4px",
      borderTopWidth: "0px",
      borderRightWidth: "2px",
      borderBottomWidth: "0px",
      borderLeftWidth: "2px",
      borderTopLeftRadius: "8px 4px",
      borderTopRightRadius: "8px 4px",
      borderBottomRightRadius: "8px 4px",
      borderBottomLeftRadius: "8px 4px",
      backgroundColor: "rgba(0, 0, 0, 0.5)",
      color: "rgb(17, 34, 51)",
    };
    const elements = build([
      ["DIV", repeat(3, (): Spec => ["LI", [["A"]], sides])],
    ]);

    expect(derive(elements).components.items[0]?.styles).toStrictEqual({
      backgroundColor: "rgba(0, 0, 0, 0.5)",
      color: "#112233",
      fontSize: "16px",
      fontWeight: "400",
      padding: "1px 2px 3px 4px",
      borderWidth: "0px 2px",
      borderRadius: "8px / 4px",
      boxShadow: "none",
    });
  });

  it("cleans names and values before writing them, then lowercases names", () => {
    const elements = build([
      [
        "DIV",
        repeat(3, (): Spec => [
          "X-SECRET",
          [["B-SECRET"]],
          { boxShadow: "SECRET", fontSize: "SECRET", color: "SECRET" },
        ]),
      ],
    ]);
    const [item] = derive(elements).components.items;

    expect(item?.element).toBe("x-[redacted]");
    expect(item?.outline).toBe("x-[redacted] > (b-[redacted])");
    expect(item?.styles.boxShadow).toBe("[redacted]");
    expect(item?.styles.fontSize).toBe("[redacted]");
    expect(item?.styles.color).toBe("[redacted]");
  });

  it("rounds boxes to whole pixels within the coordinate bound, sizes never below zero", () => {
    const limit = blueprintLimits.coordinate;
    const boxes = [
      { x: 10.6, y: -5.4, width: 99.5, height: 20.4 },
      { x: 2 * limit, y: -2 * limit, width: 3 * limit, height: -3 },
      { x: 0, y: 0, width: 100, height: 20 },
    ];
    const elements = build([
      ["UL", boxes.map((box): Spec => ["LI", [["A"]], { box }])],
    ]);
    const [item] = derive(elements).components.items;

    expect(item?.boxes).toStrictEqual([
      { x: 11, y: -5, width: 100, height: 20 },
      { x: limit, y: -limit, width: limit, height: 0 },
      { x: 0, y: 0, width: 100, height: 20 },
    ]);
    expect([item?.width, item?.height]).toStrictEqual([
      { min: 100, max: limit },
      { min: 0, max: 20 },
    ]);
  });

  it("tells shapes apart whatever their names and children", () => {
    // Without a separator, a leaf named A0 would read as A with the first
    // shape as its child.
    const elements = build([
      ...repeat(3, (): Spec => ["A0"]),
      ...repeat(3, (): Spec => ["A", [["Z"]]]),
    ]);

    expect(outlines(elements)).toStrictEqual(["3 a > (z)"]);
  });

  it("measures a shape by all its elements, so that a wrapper takes in its parts", () => {
    const elements = build(
      repeat(3, (): Spec => ["DIV", [["ARTICLE", [["A"], ["B"], ["C"]]]]]),
    );

    expect(outlines(elements)).toStrictEqual(["3 div > (article)"]);
  });

  it("leaves everything inside SVG out, however deep", () => {
    const icon: Spec = ["svg", [["g", [["g", [["path"], ["circle"]]]]]]];
    const elements = build(repeat(3, (): Spec => ["SPAN", [icon]]));

    expect(outlines(elements)).toStrictEqual(["3 span > (svg)"]);
    expect(derive(elements).components.items[0]?.elements).toStrictEqual({
      min: 6,
      max: 6,
    });
  });

  it("takes an element whose parent does not come before it as a root", () => {
    const elements = [
      element("LI", 1),
      element("A", 0),
      element("LI", -1),
      element("A", 2),
      element("LI", 5),
      element("A", 4),
      element("LI", 7),
      element("A", 6),
    ];

    expect(outlines(elements)).toStrictEqual(["4 li > (a)"]);
  });

  it("stays linear on 50 000 nested, flat and varied elements", () => {
    const limit = blueprintLimits.styledElements;
    const nested = repeat(limit, (index) => element("DIV", index - 1));
    const flat = [
      element("DIV", -1),
      ...repeat(limit - 1, (index) =>
        element(index % 2 === 0 ? "P" : "SPAN", index % 3 === 0 ? 0 : index),
      ),
    ];
    const varied = [
      element("DIV", -1),
      ...repeat(limit - 1, (index) => element(`X-${String(index % 997)}`, 0)),
    ];
    const started = Date.now();
    derive(nested);
    derive(flat);
    const { components } = derive(varied);

    expect(Date.now() - started).toBeLessThan(3_000);
    expect(components.found).toBe(0);
  });
});
