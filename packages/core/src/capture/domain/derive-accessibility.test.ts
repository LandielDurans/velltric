import { describe, expect, it } from "vitest";

import { blueprintLimits } from "./blueprint.js";
import {
  type AccessibleNode,
  type ContrastElement,
  contrastRatio,
  darkCanvas,
  deriveAccessibility,
  isLargeText,
  parseColor,
} from "./derive-accessibility.js";

/** A rendered block with black text of its own on no background. */
const element = (
  name: string,
  values: Partial<ContrastElement> = {},
): ContrastElement => ({
  name,
  color: "rgb(0, 0, 0)",
  backgroundColor: "rgba(0, 0, 0, 0)",
  fontSize: "16px",
  fontWeight: "400",
  box: { x: 0, y: 0, width: 100, height: 40 },
  parent: -1,
  display: "block",
  backgroundImage: "none",
  opacity: "1",
  visibility: "visible",
  colorScheme: "normal",
  ownText: true,
  ...values,
});

const node = (
  role: string,
  values: Partial<AccessibleNode> = {},
): AccessibleNode => ({
  role,
  name: "contents",
  level: null,
  element: "DIV",
  styled: -1,
  ...values,
});

const derive = (
  nodes: readonly AccessibleNode[] | undefined,
  elements: readonly ContrastElement[] = [],
  pageScheme?: string,
) =>
  deriveAccessibility({
    nodes,
    elements,
    pageScheme,
    clean: (raw) => `<${raw}>`,
  });

const section = (
  nodes: readonly AccessibleNode[],
  elements: readonly ContrastElement[] = [],
  pageScheme?: string,
) => {
  const { accessibility } = derive(nodes, elements, pageScheme);
  if (accessibility === null) {
    throw new Error("Expected accessibility.");
  }
  return accessibility;
};

describe("parseColor", () => {
  it.each([
    ["rgb(1, 2, 3)", { red: 1, green: 2, blue: 3, alpha: 1 }],
    [
      "rgba(255, 255, 255, 0.5)",
      { red: 255, green: 255, blue: 255, alpha: 0.5 },
    ],
    ["rgba(0, 0, 0, 0)", { red: 0, green: 0, blue: 0, alpha: 0 }],
    ["rgba(0, 0, 0, 1)", { red: 0, green: 0, blue: 0, alpha: 1 }],
    ["rgba(0, 0, 0, .25)", { red: 0, green: 0, blue: 0, alpha: 0.25 }],
    ["rgb(0.5, 10.25, 255)", { red: 0.5, green: 10.25, blue: 255, alpha: 1 }],
    ["rgb( 1 ,2 , 3 )", { red: 1, green: 2, blue: 3, alpha: 1 }],
  ])("reads %s", (color, expected) => {
    expect(parseColor(color)).toStrictEqual(expected);
  });

  it.each([
    "rgb(256, 0, 0)",
    "rgb(0, 256, 0)",
    "rgb(0, 0, 256)",
    "rgba(0, 0, 0, 1.5)",
    "rgb(0 0 0)",
    "rgb(0, 0)",
    "rgb(-1, 0, 0)",
    "color(display-p3 1 0 0)",
    "oklch(0.5 0.1 200)",
    "transparent",
    "#000000",
    "rgb(0, 0, 0) ",
    "",
  ])("leaves %j unread", (color) => {
    expect(parseColor(color)).toBeUndefined();
  });
});

describe("contrastRatio", () => {
  const black = { red: 0, green: 0, blue: 0, alpha: 1 };
  const white = { red: 255, green: 255, blue: 255, alpha: 1 };

  it("is 21 between black and white, either way, and 1 between equals", () => {
    expect(contrastRatio(black, white)).toBe(21);
    expect(contrastRatio(white, black)).toBe(21);
    expect(contrastRatio(white, white)).toBe(1);
  });

  it.each([
    [{ red: 119, green: 119, blue: 119, alpha: 1 }, 4.48],
    [{ red: 118, green: 118, blue: 118, alpha: 1 }, 4.54],
    [{ red: 255, green: 0, blue: 0, alpha: 1 }, 4],
    [{ red: 0, green: 255, blue: 0, alpha: 1 }, 1.37],
    [{ red: 0, green: 0, blue: 255, alpha: 1 }, 8.59],
    // Below the linear segment's knee: 10 / 255 is under 0.04045.
    [{ red: 10, green: 10, blue: 10, alpha: 1 }, 19.8],
  ])("follows WCAG 2 for %j on white", (color, expected) => {
    expect(contrastRatio(color, white)).toBeCloseTo(expected, 2);
  });
});

describe("isLargeText", () => {
  it.each([
    [24, 400, true],
    [23.99, 700, true],
    [23.99, 699, false],
    [18.66, 700, true],
    [18.65, 900, false],
    [16, 700, false],
    [48, 100, true],
  ])("reads %d px at weight %d as large: %s", (size, weight, large) => {
    expect(isLargeText(size, weight)).toBe(large);
  });
});

describe("darkCanvas", () => {
  it.each([
    ["dark", undefined, true],
    ["only dark", undefined, true],
    ["DARK", undefined, true],
    ["light", undefined, false],
    ["light dark", undefined, false],
    ["dark light", undefined, false],
    ["normal", undefined, false],
    [undefined, undefined, false],
    ["", "", false],
    ["normal", "dark", true],
    ["normal", " only  dark ", true],
    ["light\tdark", "dark", false],
    ["normal", "light\ndark", false],
    ["normal", "light dark", false],
    ["normal", "normal", false],
    ["custom", "dark", true],
    ["light", "dark", false],
    ["dark", "light", true],
  ] as [string | undefined, string | undefined, boolean][])(
    "reads the root's %j and the page's %j as dark: %s",
    (rootScheme, pageScheme, dark) => {
      expect(darkCanvas(rootScheme, pageScheme)).toBe(dark);
    },
  );
});

describe("deriveAccessibility", () => {
  it("is null, and not truncated, when the tree was not read", () => {
    expect(derive(undefined, [element("P")])).toStrictEqual({
      accessibility: null,
      truncated: false,
    });
  });

  it("counts nodes by role, and leaves out roles it does not count", () => {
    const { roles } = section([
      node("banner"),
      node("navigation"),
      node("navigation"),
      node("main"),
      node("heading", { level: 1 }),
      node("link"),
      node("textbox"),
      node("menuitem"),
      node("generic"),
      node("StaticText"),
      node("RootWebArea"),
    ]);

    expect(roles).toMatchObject({
      banner: 1,
      navigation: 2,
      main: 1,
      heading: 1,
      link: 1,
      textbox: 1,
      menuitem: 1,
      contentinfo: 0,
    });
    expect(Object.values(roles).reduce((a, b) => a + b, 0)).toBe(8);
    expect(Object.keys(roles)).not.toContain("generic");
  });

  it("counts interactive roles on div and span elements, whatever their case", () => {
    const { genericWidgets } = section([
      node("button", { element: "DIV" }),
      node("button", { element: "span" }),
      node("link", { element: "SPAN" }),
      node("tab", { element: "div" }),
      node("button", { element: "BUTTON" }),
      node("link", { element: "A" }),
      node("heading", { element: "DIV", level: 2 }),
      node("navigation", { element: "DIV" }),
    ]);

    expect(genericWidgets).toMatchObject({ button: 2, link: 1, tab: 1 });
    expect(Object.values(genericWidgets).reduce((a, b) => a + b, 0)).toBe(4);
    expect(Object.keys(genericWidgets)).not.toContain("heading");
  });

  it("counts names by role and by source, for roles that need one", () => {
    const { names } = section([
      node("link", { name: "contents" }),
      node("link", { name: "attribute" }),
      node("link", { name: null }),
      node("image", { name: "attribute" }),
      node("image", { name: null }),
      node("textbox", { name: "placeholder" }),
      node("textbox", { name: "related_element" }),
      node("dialog", { name: "other" }),
      node("heading", { name: null, level: 1 }),
      node("navigation", { name: "contents" }),
    ]);

    expect(names.named).toMatchObject({
      link: 2,
      image: 1,
      textbox: 1 + 1,
      dialog: 1,
      button: 0,
    });
    expect(names.unnamed).toMatchObject({ link: 1, image: 1, textbox: 0 });
    expect(Object.keys(names.named)).not.toContain("heading");
    expect(names.sources).toStrictEqual({
      contents: 1,
      attribute: 2,
      related_element: 1,
      placeholder: 1,
      other: 1,
    });
  });

  it("lists the first unnamed nodes in order, with their element and box", () => {
    const { names } = section(
      [
        node("button", { name: null, element: "BUTTON", styled: 1 }),
        node("link", { name: null, element: "A" }),
        node("image", { name: null, element: "IMG", styled: 0 }),
        node("image", { name: null, element: "IMG", styled: 5 }),
      ],
      [
        element("IMG", { box: { x: 1.4, y: 2.6, width: 10.5, height: 9 } }),
        element("BUTTON", { box: { x: 0, y: 0, width: 30, height: 30 } }),
      ],
    );

    expect(names.examples).toStrictEqual([
      {
        role: "button",
        element: "<button>",
        box: { x: 0, y: 0, width: 30, height: 30 },
      },
      { role: "link", element: "<a>", box: null },
      {
        role: "image",
        element: "<img>",
        box: { x: 1, y: 3, width: 11, height: 9 },
      },
      // A position past the elements is no element.
      { role: "image", element: "<img>", box: null },
    ]);
  });

  it("lists at most the bound of unnamed nodes, and counts them all", () => {
    const { names } = section(
      Array.from(
        { length: blueprintLimits.accessibilityExamples + 5 },
        (_, index) =>
          node("button", { name: null, element: `B${String(index)}` }),
      ),
    );

    expect(names.unnamed.button).toBe(
      blueprintLimits.accessibilityExamples + 5,
    );
    expect(names.examples).toHaveLength(blueprintLimits.accessibilityExamples);
    expect(names.examples.at(-1)?.element).toBe(
      `<b${String(blueprintLimits.accessibilityExamples - 1)}>`,
    );
  });

  it("counts headings by level and the levels they skip", () => {
    const { headings } = section([
      node("heading", { level: 2 }),
      node("heading", { level: 1 }),
      node("heading", { level: 3 }),
      node("heading", { level: 3 }),
      node("heading", { level: 4 }),
      node("heading", { level: 6 }),
      node("heading", { level: 9 }),
      node("heading", { level: 2 }),
      node("heading", { level: 4 }),
      node("heading", { level: null }),
      node("heading", { level: 0 }),
      node("heading", { level: 1.5 }),
      node("link", { level: 5 }),
    ]);

    // The first heading skips nothing; 1 → 3, 4 → 6, 6 → 9 and 2 → 4 do.
    expect(headings).toStrictEqual({ levels: [1, 2, 2, 2, 0, 2], skipped: 4 });
  });

  it("counts a heading one level below the one before as no skip", () => {
    const { headings } = section([
      node("heading", { level: 1 }),
      node("heading", { level: 2 }),
      node("heading", { level: 3 }),
      node("heading", { level: 1 }),
    ]);

    expect(headings).toStrictEqual({ levels: [2, 1, 1, 0, 0, 0], skipped: 0 });
  });

  it("counts interactive nodes smaller than 24 × 24, inline links apart", () => {
    const box = (width: number, height: number) => ({
      x: 0,
      y: 0,
      width,
      height,
    });
    const elements = [
      element("BUTTON", { box: box(23.9, 40) }),
      element("BUTTON", { box: box(40, 23.5) }),
      element("BUTTON", { box: box(24, 24) }),
      element("A", { box: box(10, 10), display: "inline" }),
      element("A", { box: box(10, 10), display: "inline-block" }),
      element("INPUT", { box: box(13, 13), display: "inline-block" }),
      element("IMG", { box: box(10, 10) }),
      element("SPAN", { box: box(10, 10), display: "inline" }),
    ];
    const { targets } = section(
      [
        node("button", { element: "BUTTON", styled: 0 }),
        node("button", { element: "BUTTON", styled: 1 }),
        node("button", { element: "BUTTON", styled: 2 }),
        node("link", { element: "A", styled: 3 }),
        node("link", { element: "A", styled: 4 }),
        node("checkbox", { element: "INPUT", styled: 5 }),
        node("image", { element: "IMG", styled: 6 }),
        node("button", { element: "SPAN", styled: 7 }),
        node("button", { element: "BUTTON", styled: -1 }),
        node("button", { element: "BUTTON", styled: 8 }),
      ],
      elements,
    );

    // Only links are exempt inline: a span acting as a button is not.
    expect(targets.small).toMatchObject({ button: 3, link: 1, checkbox: 1 });
    expect(Object.values(targets.small).reduce((a, b) => a + b, 0)).toBe(5);
    expect(targets.examples).toStrictEqual([
      { role: "button", element: "<button>", box: box(24, 40) },
      { role: "button", element: "<button>", box: box(40, 24) },
      { role: "link", element: "<a>", box: box(10, 10) },
      { role: "checkbox", element: "<input>", box: box(13, 13) },
      { role: "button", element: "<span>", box: box(10, 10) },
    ]);
  });

  it("lists at most the bound of small targets, and counts them all", () => {
    const count = blueprintLimits.accessibilityExamples + 3;
    const { targets } = section(
      Array.from({ length: count }, (_, index) =>
        node("button", { styled: index }),
      ),
      Array.from({ length: count }, () =>
        element("BUTTON", { box: { x: 0, y: 0, width: 10, height: 10 } }),
      ),
    );

    expect(targets.small.button).toBe(count);
    expect(targets.examples).toHaveLength(
      blueprintLimits.accessibilityExamples,
    );
  });

  it("reads at most the bound of nodes, and says so", () => {
    const nodes = Array.from(
      { length: blueprintLimits.accessibleNodes + 1 },
      () => node("link"),
    );

    const cut = derive(nodes);
    expect(cut.truncated).toBe(true);
    expect(cut.accessibility?.roles.link).toBe(blueprintLimits.accessibleNodes);

    const whole = derive(nodes.slice(1));
    expect(whole.truncated).toBe(false);
    expect(whole.accessibility?.roles.link).toBe(
      blueprintLimits.accessibleNodes,
    );
  });
});

describe("deriveAccessibility contrast", () => {
  const contrast = (elements: readonly ContrastElement[]) =>
    section([], elements).contrast;

  it("checks text of its own against the white canvas when nothing is behind it", () => {
    const result = contrast([
      element("P", { color: "rgb(119, 119, 119)" }),
      element("P", { color: "rgb(118, 118, 118)" }),
      element("DIV", { color: "rgb(255, 255, 255)", ownText: false }),
    ]);

    expect(result).toStrictEqual({
      checked: 2,
      unknown: 0,
      below: { normal: 1, large: 0 },
      examples: [
        {
          element: "<p>",
          box: { x: 0, y: 0, width: 100, height: 40 },
          color: "#777777",
          background: "#ffffff",
          ratio: 4.47,
          fontSize: "<16px>",
          fontWeight: "<400>",
          large: false,
        },
      ],
    });
  });

  it("uses the nearest opaque background among the element and its ancestors", () => {
    const result = contrast([
      element("BODY", { backgroundColor: "rgb(0, 0, 0)", ownText: false }),
      element("DIV", { parent: 0, ownText: false }),
      element("P", { parent: 1, color: "rgb(255, 255, 255)" }),
      element("P", { parent: 1, color: "rgb(40, 40, 40)" }),
      element("P", {
        parent: 1,
        color: "rgb(40, 40, 40)",
        backgroundColor: "rgb(255, 255, 255)",
      }),
    ]);

    expect(result.checked).toBe(3);
    expect(result.below.normal).toBe(1);
    expect(result.examples.map((example) => example.background)).toStrictEqual([
      "#000000",
    ]);
  });

  it("blends translucent backgrounds and text over what is behind them", () => {
    const result = contrast([
      element("BODY", { backgroundColor: "rgb(0, 0, 0)", ownText: false }),
      element("DIV", {
        parent: 0,
        backgroundColor: "rgba(255, 255, 255, 0.5)",
        ownText: false,
      }),
      element("P", {
        parent: 1,
        color: "rgba(255, 255, 255, 0.5)",
      }),
    ]);

    // Gray 127.5 behind, text blended to 191.25.
    expect(result.examples).toMatchObject([
      { background: "#808080", color: "#bfbfbf" },
    ]);
    expect(result.examples[0]?.ratio).toBe(
      Math.floor(
        contrastRatio(
          { red: 191.25, green: 191.25, blue: 191.25, alpha: 1 },
          { red: 127.5, green: 127.5, blue: 127.5, alpha: 1 },
        ) * 100,
      ) / 100,
    );
  });

  it("blends a translucent background at the root over the white canvas", () => {
    const result = contrast([
      element("P", {
        backgroundColor: "rgba(0, 0, 0, 0.8)",
        color: "rgb(0, 0, 0)",
      }),
    ]);

    expect(result.examples).toMatchObject([
      { background: "#333333", color: "#000000" },
    ]);
  });

  it("applies the 3:1 threshold to large text", () => {
    const gray = "rgb(140, 140, 140)"; // 3.3:1 on white
    const result = contrast([
      element("H1", { color: gray, fontSize: "24px" }),
      element("H2", { color: gray, fontSize: "18.66px", fontWeight: "700" }),
      element("P", { color: gray, fontSize: "18.66px", fontWeight: "400" }),
      element("H3", { color: "rgb(160, 160, 160)", fontSize: "32px" }),
    ]);

    expect(result.checked).toBe(4);
    expect(result.below).toStrictEqual({ normal: 1, large: 1 });
    expect(
      result.examples.map((example) => [example.element, example.large]),
    ).toStrictEqual([
      ["<h3>", true],
      ["<p>", false],
    ]);
  });

  it("counts a ratio exactly at the threshold as enough", () => {
    const gray = (value: number) => {
      const channel = String(value);
      return `rgb(${channel}, ${channel}, ${channel})`;
    };
    // Exactly 4.5:1 and 3:1, in floating point.
    const normal = 117.37036844336754;
    const large = 89.4335215077196;
    const opaque = (value: number) => ({
      red: value,
      green: value,
      blue: value,
      alpha: 1,
    });
    expect(contrastRatio(opaque(3), opaque(normal))).toBe(4.5);
    expect(contrastRatio(opaque(1), opaque(large))).toBe(3);

    const result = contrast([
      element("P", { color: gray(3), backgroundColor: gray(normal) }),
      element("BIG", {
        color: gray(1),
        backgroundColor: gray(large),
        fontSize: "24px",
      }),
    ]);

    expect(result.checked).toBe(2);
    expect(result.below).toStrictEqual({ normal: 0, large: 0 });
  });

  it("lists the lowest ratios first, then in document order, within the bound", () => {
    const grays = Array.from({ length: 25 }, (_, index) =>
      element(`E${String(index)}`, {
        color: index % 2 === 0 ? "rgb(200, 200, 200)" : "rgb(220, 220, 220)",
      }),
    );
    const result = contrast(grays);

    expect(result.below.normal).toBe(25);
    expect(result.examples).toHaveLength(blueprintLimits.accessibilityExamples);
    expect(
      result.examples.slice(0, 3).map((example) => example.element),
    ).toStrictEqual(["<e1>", "<e3>", "<e5>"]);
    expect(result.examples.at(-1)?.element).toBe("<e14>");
  });

  it("rounds ratios down to two decimals", () => {
    const [example] = contrast([
      element("P", { color: "rgb(119, 119, 119)" }),
    ]).examples;

    expect(example?.ratio).toBe(4.47);
    expect(
      contrastRatio(
        { red: 119, green: 119, blue: 119, alpha: 1 },
        { red: 255, green: 255, blue: 255, alpha: 1 },
      ),
    ).toBeGreaterThan(4.475);
  });

  it.each([
    ["a background image on the element", { backgroundImage: "url(a.png)" }],
    [
      "a gradient on the element",
      { backgroundImage: "linear-gradient(red, blue)" },
    ],
    ["an opacity below 1", { opacity: "0.99" }],
    ["an opacity it cannot read", { opacity: "" }],
    ["a text color not in sRGB", { color: "oklch(0.5 0.1 200)" }],
    ["a background not in sRGB", { backgroundColor: "color(srgb 1 1 1)" }],
    ["a font size not in pixels", { fontSize: "1em" }],
    ["a weight that is not a number", { fontWeight: "bold" }],
    ["an empty weight", { fontWeight: "" }],
    ["a blank weight", { fontWeight: " " }],
    ["a weight below zero", { fontWeight: "-400" }],
  ] as [string, Partial<ContrastElement>][])(
    "counts text as unknown behind %s",
    (_description, values) => {
      expect(contrast([element("P", values)])).toStrictEqual({
        checked: 0,
        unknown: 1,
        below: { normal: 0, large: 0 },
        examples: [],
      });
    },
  );

  it("counts text as unknown behind an ancestor's image or opacity, unless an opaque background is nearer", () => {
    const result = contrast([
      element("SECTION", { backgroundImage: "url(a.png)", ownText: false }),
      element("P", { parent: 0 }),
      element("P", { parent: 0, backgroundColor: "rgb(255, 255, 255)" }),
      element("P", { parent: 0, backgroundColor: "rgba(255, 255, 255, 0.9)" }),
      element("DIV", { opacity: "0.5", ownText: false }),
      element("P", { parent: 4, backgroundColor: "rgb(255, 255, 255)" }),
      element("P", { parent: 5 }),
    ]);

    expect(result.checked).toBe(1);
    expect(result.unknown).toBe(4);
  });

  it("takes an element whose parent does not come before it as a root", () => {
    const result = contrast([
      element("P", { parent: 1, color: "rgb(255, 255, 255)" }),
      element("DIV", { backgroundColor: "rgb(0, 0, 0)", opacity: "0.5" }),
      element("P", { parent: 2, color: "rgb(250, 250, 250)" }),
    ]);

    // Both read on the white canvas, unfaded; the faded div is unknown.
    expect(result.checked).toBe(2);
    expect(result.unknown).toBe(1);
    expect(result.below.normal).toBe(2);
  });

  it("counts text on a dark canvas as unknown, unless a background is behind it", () => {
    const elements = [
      element("HTML", { ownText: false }),
      element("BODY", { parent: 0, ownText: false }),
      element("P", { parent: 1, color: "rgb(255, 255, 255)" }),
      element("P", {
        parent: 1,
        color: "rgb(255, 255, 255)",
        backgroundColor: "rgb(0, 0, 0)",
      }),
      element("P", {
        parent: 1,
        color: "rgb(255, 255, 255)",
        backgroundColor: "rgba(0, 0, 0, 0.5)",
      }),
    ];
    const dark = {
      checked: 1,
      unknown: 2,
      below: { normal: 0, large: 0 },
      examples: [],
    };

    expect(section([], elements, "dark").contrast).toStrictEqual(dark);
    expect(
      section(
        [],
        [
          element("HTML", { ownText: false, colorScheme: "dark" }),
          ...elements.slice(1),
        ],
      ).contrast,
    ).toStrictEqual(dark);
    // On a light canvas, white text with nothing behind it fails.
    expect(section([], elements, "light dark").contrast.checked).toBe(3);
    expect(section([], elements).contrast.below.normal).toBe(2);
  });

  it("reads the canvas from the root, not a nested element", () => {
    const result = contrast([
      element("HTML", { ownText: false }),
      element("DIV", { parent: 0, colorScheme: "dark", ownText: false }),
      element("P", { parent: 1 }),
    ]);

    expect(result.checked).toBe(1);
    expect(result.unknown).toBe(0);
  });

  it("counts SVG text as unknown, and HTML within other elements as usual", () => {
    const result = contrast([
      element("DIV", { ownText: false }),
      element("svg", { parent: 0, ownText: false }),
      element("text", { parent: 1 }),
      element("g", { parent: 1, ownText: false }),
      element("tspan", { parent: 3 }),
      element("SVG", { parent: 0 }),
      element("P", { parent: 0 }),
    ]);

    expect(result.unknown).toBe(2);
    expect(result.checked).toBe(2);
  });

  it("skips text it cannot see: hidden, without text, or fully transparent", () => {
    expect(
      contrast([
        element("P", { visibility: "hidden" }),
        element("P", { visibility: "collapse" }),
        element("P", { ownText: false }),
        element("P", { color: "rgba(0, 0, 0, 0)" }),
      ]),
    ).toStrictEqual({
      checked: 0,
      unknown: 0,
      below: { normal: 0, large: 0 },
      examples: [],
    });
  });

  it("stays linear on 50 000 nested translucent elements", () => {
    const elements = Array.from(
      { length: blueprintLimits.styledElements },
      (_, index) =>
        element("DIV", {
          parent: index - 1,
          backgroundColor: "rgba(255, 255, 255, 0.01)",
        }),
    );
    const started = Date.now();
    const result = contrast(elements);

    expect(Date.now() - started).toBeLessThan(2_000);
    expect(result.checked).toBe(blueprintLimits.styledElements);
  });
});
