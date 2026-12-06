import { describe, expect, it } from "vitest";

import { blueprintLimits } from "./blueprint.js";
import {
  deriveTokens,
  paletteColor,
  radiusValue,
  sideColors,
  type TokenElement,
  type TokenSource,
} from "./derive-tokens.js";

/** A block box with no border, radius, shadow or spacing. */
const element = (
  name: string,
  values: Partial<TokenElement> = {},
): TokenElement => ({
  name,
  color: "rgb(0, 0, 0)",
  backgroundColor: "rgba(0, 0, 0, 0)",
  borderColor: "rgb(0, 0, 0)",
  fontFamily: "Inter",
  fontSize: "16px",
  fontWeight: "400",
  lineHeight: "normal",
  display: "block",
  position: "static",
  flexDirection: "row",
  flexWrap: "nowrap",
  gridTemplateColumns: "none",
  gridTemplateRows: "none",
  rowGap: "normal",
  columnGap: "normal",
  justifyContent: "normal",
  alignItems: "normal",
  marginTop: "0px",
  marginRight: "0px",
  marginBottom: "0px",
  marginLeft: "0px",
  paddingTop: "0px",
  paddingRight: "0px",
  paddingBottom: "0px",
  paddingLeft: "0px",
  letterSpacing: "normal",
  borderTopWidth: "0px",
  borderRightWidth: "0px",
  borderBottomWidth: "0px",
  borderLeftWidth: "0px",
  borderTopLeftRadius: "0px",
  borderTopRightRadius: "0px",
  borderBottomRightRadius: "0px",
  borderBottomLeftRadius: "0px",
  boxShadow: "none",
  ...values,
});

/** Every side's width at once. */
const widths = (width: string) => ({
  borderTopWidth: width,
  borderRightWidth: width,
  borderBottomWidth: width,
  borderLeftWidth: width,
});

/** Every corner's radius at once. */
const corners = (radius: string) => ({
  borderTopLeftRadius: radius,
  borderTopRightRadius: radius,
  borderBottomRightRadius: radius,
  borderBottomLeftRadius: radius,
});

/** Every margin at once. */
const margins = (margin: string) => ({
  marginTop: margin,
  marginRight: margin,
  marginBottom: margin,
  marginLeft: margin,
});

const derive = (
  elements: readonly TokenElement[],
  overrides: Partial<TokenSource> = {},
) =>
  deriveTokens({
    elements,
    css: [],
    htmlCase: true,
    clean: (raw) => raw.trim(),
    cleanText: (raw, limit) => raw.slice(0, limit),
    ...overrides,
  });

const values = (list: readonly { readonly value: string }[]) =>
  list.map((entry) => entry.value);

describe("paletteColor", () => {
  it.each([
    ["rgb(255, 0, 0)", "#ff0000"],
    ["rgb(1, 2, 3)", "#010203"],
    ["rgb(0,0,0)", "#000000"],
    ["rgb(255, 255, 255)", "#ffffff"],
    ["rgb(256, 0, 0)", "rgb(256, 0, 0)"],
    ["rgb(1, 2, 3, 4)", "rgb(1, 2, 3, 4)"],
    ["rgba(1, 2, 3, 0.5)", "rgba(1, 2, 3, 0.5)"],
    ["rgb(1 2 3)", "rgb(1 2 3)"],
    ["rgb(1.5, 2, 3)", "rgb(1.5, 2, 3)"],
    ["oklch(0.5 0.1 200)", "oklch(0.5 0.1 200)"],
    ["color(display-p3 1 0 0)", "color(display-p3 1 0 0)"],
    ["xrgb(1, 2, 3)", "xrgb(1, 2, 3)"],
    ["rgb(1, 2, 3) ", "rgb(1, 2, 3) "],
  ])("writes %s as %s", (color, expected) => {
    expect(paletteColor(color)).toBe(expected);
  });
});

describe("sideColors", () => {
  it.each([
    ["red", ["red", "red", "red", "red"]],
    ["red blue", ["red", "blue", "red", "blue"]],
    ["red blue green", ["red", "blue", "green", "blue"]],
    ["red blue green black", ["red", "blue", "green", "black"]],
    [
      "rgb(255, 0, 0) rgb(0, 0, 255)",
      ["rgb(255, 0, 0)", "rgb(0, 0, 255)", "rgb(255, 0, 0)", "rgb(0, 0, 255)"],
    ],
    ["a b c d e", ["a b c d e", "a b c d e", "a b c d e", "a b c d e"]],
    ["", ["", "", "", ""]],
    ["  red  ", ["red", "red", "red", "red"]],
    ["f(a (b) c) d", ["f(a (b) c)", "d", "f(a (b) c)", "d"]],
    ["a) b", ["a)", "b", "a)", "b"]],
  ])("reads %j as top, right, bottom and left", (borderColor, expected) => {
    expect(sideColors(borderColor)).toStrictEqual(expected);
  });
});

describe("radiusValue", () => {
  it.each([
    [["0px", "0px", "0px", "0px"], undefined],
    [["0%", "0", "0px 0px", "0px"], undefined],
    [["10px 0px", "0% 4px", "0px", "0px"], undefined],
    [["10px 0px", "4px", "4px", "4px"], "0px 4px 4px 4px"],
    [["4px", "4px", "4px", "4px"], "4px"],
    [["50%", "50%", "50%", "50%"], "50%"],
    [["8px", "8px", "0px", "0px"], "8px 8px 0px 0px"],
    [["10px 5px", "10px 5px", "10px 5px", "10px 5px"], "10px / 5px"],
    [
      ["1px 2px 3px", "1px 2px 3px", "1px 2px 3px", "1px 2px 3px"],
      "1px 2px 3px",
    ],
    [
      ["10px 5px", "20px 5px", "10px", "0px"],
      "10px 20px 10px 0px / 5px 5px 10px 0px",
    ],
    [["1px 2px 3px", "0px", "0px", "0px"], "1px 2px 3px 0px 0px 0px"],
    [["4px", "0px", "0px", "0px"], "4px 0px 0px 0px"],
  ])("writes %j as %j", (radii, expected) => {
    expect(radiusValue(radii)).toBe(expected);
  });
});

describe("deriveTokens palette", () => {
  it("counts text, background and border colors apart, most used first, opaque sRGB as hex", () => {
    const { tokens } = derive([
      element("BODY", { backgroundColor: "rgb(255, 255, 255)" }),
      element("P", { color: "rgb(51, 51, 51)" }),
      element("P", { color: "rgb(51, 51, 51)" }),
      element("A", {
        color: "oklch(0.5 0.1 200)",
        backgroundColor: "rgba(0, 0, 255, 0.5)",
      }),
      element("DIV", { backgroundColor: "transparent" }),
      element("DIV", { backgroundColor: "oklch(0.5 0.1 200 / 0)" }),
      element("DIV", { backgroundColor: "color(display-p3 1 0 0)" }),
      element("DIV", { backgroundColor: "" }),
      element("SPAN", { color: "" }),
    ]);

    expect(tokens.colors.text).toStrictEqual([
      { value: "#000000", elements: 5 },
      { value: "#333333", elements: 2 },
      { value: "oklch(0.5 0.1 200)", elements: 1 },
    ]);
    expect(tokens.colors.background).toStrictEqual([
      { value: "#ffffff", elements: 1 },
      { value: "color(display-p3 1 0 0)", elements: 1 },
      { value: "rgba(0, 0, 255, 0.5)", elements: 1 },
    ]);
    expect(tokens.colors.border).toStrictEqual([]);
  });

  it("counts a border color only on sides with a width, once per element", () => {
    const { tokens } = derive([
      // A border color with no border drawn is not a border color.
      element("DIV", { borderColor: "rgb(255, 0, 0)" }),
      element("DIV", { borderColor: "rgb(255, 0, 0)", ...widths("1px") }),
      element("DIV", {
        borderColor:
          "rgb(255, 0, 0) rgb(255, 0, 0) rgb(255, 0, 0) rgb(0, 0, 255)",
        ...widths("2px"),
      }),
      element("DIV", {
        borderColor: "rgb(0, 128, 0) rgb(0, 0, 0) rgb(0, 0, 0)",
        borderTopWidth: "3px",
      }),
      element("DIV", {
        borderColor: "rgba(0, 0, 0, 0) rgb(1, 2, 3)",
        ...widths("1px"),
      }),
      element("DIV", { borderColor: "", ...widths("1px") }),
    ]);

    expect(tokens.colors.border).toStrictEqual([
      { value: "#ff0000", elements: 2 },
      { value: "#0000ff", elements: 1 },
      { value: "#008000", elements: 1 },
      { value: "#010203", elements: 1 },
    ]);
    expect(tokens.borderWidths).toStrictEqual([
      { value: "1px", uses: 12 },
      { value: "2px", uses: 4 },
      { value: "3px", uses: 1 },
    ]);
  });

  it("lists at most 16 colors of each role, by use then by value", () => {
    const many = Array.from({ length: 18 }, (_, index) =>
      element("DIV", {
        color: `rgb(${String(index)}, 0, 0)`,
        backgroundColor: `rgb(0, ${String(index)}, 0)`,
        borderColor: `rgb(0, 0, ${String(index)})`,
        ...widths("1px"),
      }),
    );
    const { tokens, truncated } = derive([
      ...many,
      element("DIV", { color: "rgb(17, 0, 0)" }),
    ]);

    expect(truncated).toBe(true);
    expect(tokens.colors.text).toHaveLength(blueprintLimits.paletteColors);
    expect(tokens.colors.text[0]).toStrictEqual({
      value: "#110000",
      elements: 2,
    });
    expect(tokens.colors.text[1]?.value).toBe("#000000");
    expect(tokens.colors.background).toHaveLength(16);
    expect(tokens.colors.border).toHaveLength(16);
    expect(derive(many.slice(0, 16)).truncated).toBe(false);
  });

  it.each(["text", "background", "border"] as const)(
    "cuts the %s colors alone at their bound",
    (role) => {
      const many = Array.from({ length: 17 }, (_, index) => {
        const color = `rgb(${String(index)}, 9, 9)`;
        return element("DIV", {
          ...(role === "text" ? { color } : {}),
          ...(role === "background" ? { backgroundColor: color } : {}),
          ...(role === "border"
            ? { borderColor: color, borderTopWidth: "1px" }
            : {}),
        });
      });

      expect(derive(many).truncated).toBe(true);
      expect(derive(many.slice(1)).truncated).toBe(false);
    },
  );
});

describe("deriveTokens typography", () => {
  it("counts combinations of family, size, weight, line height and letter spacing, with the elements that use them", () => {
    const heading = {
      fontSize: "32px",
      fontWeight: "700",
      lineHeight: "40px",
      letterSpacing: "-0.5px",
    };
    const { tokens } = derive([
      element("BODY"),
      element("DIV"),
      element("P"),
      element("LABEL"),
      element("H2", heading),
      element("H1", heading),
      element("H2", { ...heading, letterSpacing: "normal" }),
      element("BUTTON", { fontWeight: "600" }),
      // Not HTML's `a`: the document is HTML, and its names are uppercase.
      element("a", { fontWeight: "600" }),
      element("SPAN", { fontWeight: "600" }),
    ]);

    expect(tokens.typography).toStrictEqual([
      {
        fontFamily: "Inter",
        fontSize: "16px",
        fontWeight: "400",
        lineHeight: "normal",
        letterSpacing: "normal",
        elements: 4,
        usedBy: ["body", "p", "label"],
      },
      {
        fontFamily: "Inter",
        fontSize: "16px",
        fontWeight: "600",
        lineHeight: "normal",
        letterSpacing: "normal",
        elements: 3,
        usedBy: ["button"],
      },
      {
        fontFamily: "Inter",
        fontSize: "32px",
        fontWeight: "700",
        lineHeight: "40px",
        letterSpacing: "-0.5px",
        elements: 2,
        usedBy: ["h1", "h2"],
      },
      {
        fontFamily: "Inter",
        fontSize: "32px",
        fontWeight: "700",
        lineHeight: "40px",
        letterSpacing: "normal",
        elements: 1,
        usedBy: ["h2"],
      },
    ]);
  });

  it("names lowercase elements in a document whose names are all lowercase", () => {
    const { tokens } = derive([element("h3"), element("li"), element("a")], {
      htmlCase: false,
    });

    expect(tokens.typography[0]?.usedBy).toStrictEqual(["h3", "a", "li"]);
  });

  it("tells combinations apart by every value, whatever they hold", () => {
    const { tokens } = derive([
      element("DIV", { fontFamily: 'a","b', fontSize: "c" }),
      element("DIV", { fontFamily: "a", fontSize: '","b","c' }),
    ]);

    expect(tokens.typography).toHaveLength(2);
  });

  it("lists at most 12 combinations, by use then in a stable order", () => {
    const many = Array.from({ length: 13 }, (_, index) =>
      element("DIV", { fontSize: `${String(index + 10)}px` }),
    );
    const { tokens, truncated } = derive([
      ...many,
      element("DIV", { fontSize: "22px" }),
    ]);

    expect(truncated).toBe(true);
    expect(tokens.typography).toHaveLength(blueprintLimits.textStyles);
    expect(tokens.typography.map((style) => style.fontSize)).toStrictEqual([
      "22px",
      "10px",
      "11px",
      "12px",
      "13px",
      "14px",
      "15px",
      "16px",
      "17px",
      "18px",
      "19px",
      "20px",
    ]);
    expect(derive(many.slice(1)).truncated).toBe(false);
  });
});

describe("deriveTokens spacing scale", () => {
  it("joins positive pixel margins, paddings and container gaps into one scale, smallest first", () => {
    const { tokens } = derive([
      element("DIV", { ...margins("16px"), paddingTop: "8px" }),
      element("DIV", {
        marginTop: "-4px",
        marginLeft: "auto",
        marginRight: "1.5em",
        paddingLeft: "0.5px",
        paddingRight: "24px",
        paddingBottom: "4px",
      }),
      element("DIV", { display: "flex", rowGap: "8px", columnGap: "normal" }),
      element("DIV", { display: "inline-grid", columnGap: "12px" }),
      // A gap counts only where it applies: on a flex or grid container.
      element("DIV", { rowGap: "40px" }),
    ]);

    expect(tokens.spacing).toStrictEqual([
      { value: "0.5px", uses: 1 },
      { value: "4px", uses: 1 },
      { value: "8px", uses: 2 },
      { value: "12px", uses: 1 },
      { value: "16px", uses: 4 },
      { value: "24px", uses: 1 },
    ]);
  });

  it("keeps the 16 most used values, then sorts them by size", () => {
    const many = Array.from({ length: 17 }, (_, index) =>
      element("DIV", { paddingTop: `${String(index + 1)}px` }),
    );
    const { tokens, truncated } = derive([
      ...many,
      element("DIV", { ...margins("17px") }),
      element("DIV", { ...margins("100px") }),
    ]);

    expect(truncated).toBe(true);
    expect(values(tokens.spacing)).toStrictEqual([
      "1px",
      "2px",
      "3px",
      "4px",
      "5px",
      "6px",
      "7px",
      "8px",
      "9px",
      "10px",
      "11px",
      "12px",
      "13px",
      "14px",
      "17px",
      "100px",
    ]);
    expect(derive(many.slice(1)).truncated).toBe(false);
  });
});

describe("deriveTokens radii, border widths and shadows", () => {
  it("counts radii as one value or four corners, leaving square corners out", () => {
    const { tokens } = derive([
      element("DIV", corners("4px")),
      element("DIV", corners("4px")),
      element("DIV", {
        borderTopLeftRadius: "8px",
        borderTopRightRadius: "8px",
      }),
      element("DIV", corners("50%")),
      element("DIV", corners("0px")),
    ]);

    expect(tokens.radii).toStrictEqual([
      { value: "4px", elements: 2 },
      { value: "50%", elements: 1 },
      { value: "8px 8px 0px 0px", elements: 1 },
    ]);
  });

  it("counts shadows, leaving none out", () => {
    const shadow = "rgba(0, 0, 0, 0.2) 0px 1px 2px 0px";
    const { tokens } = derive([
      element("DIV", { boxShadow: shadow }),
      element("DIV", { boxShadow: shadow }),
      element("DIV", {
        boxShadow: `${shadow}, rgb(255, 255, 255) 0px 0px 0px 1px inset`,
      }),
      element("DIV", { boxShadow: "none" }),
      element("DIV", { boxShadow: "" }),
    ]);

    expect(tokens.shadows).toStrictEqual([
      { value: shadow, elements: 2 },
      {
        value: `${shadow}, rgb(255, 255, 255) 0px 0px 0px 1px inset`,
        elements: 1,
      },
    ]);
  });

  it("leaves zero and empty border widths out", () => {
    const { tokens } = derive([
      element("DIV", {
        borderTopWidth: "0px",
        borderRightWidth: "",
        borderBottomWidth: "0.5px",
        borderLeftWidth: "thin",
      }),
    ]);

    expect(tokens.borderWidths).toStrictEqual([
      { value: "0.5px", uses: 1 },
      { value: "thin", uses: 1 },
    ]);
  });

  it.each([
    [
      "radii",
      blueprintLimits.radii,
      (index: number) => corners(`${String(index + 1)}px`),
    ],
    [
      "border widths",
      blueprintLimits.borderWidths,
      (index: number) => ({ borderTopWidth: `${String(index + 1)}px` }),
    ],
    [
      "shadows",
      blueprintLimits.shadows,
      (index: number) => ({ boxShadow: `${String(index)}px 0px red` }),
    ],
  ] as const)("lists at most the bound of %s", (_name, limit, values) => {
    const many = Array.from({ length: limit + 1 }, (_, index) =>
      element("DIV", values(index)),
    );
    const { tokens, truncated } = derive(many);

    expect(truncated).toBe(true);
    expect(
      [tokens.radii, tokens.borderWidths, tokens.shadows].map(
        (list) => list.length,
      ),
    ).toContain(limit);
    expect(derive(many.slice(1)).truncated).toBe(false);
  });
});

describe("deriveTokens sources", () => {
  it("reads custom properties from the style sheets", () => {
    const { tokens, truncated } = derive([], {
      css: [":root { --brand: #123456 }", "html { --space: 4px }"],
    });

    expect(tokens.customProperties).toStrictEqual([
      { name: "--brand", value: "#123456" },
      { name: "--space", value: "4px" },
    ]);
    expect(truncated).toBe(false);
  });

  it("tells that custom properties are unknown when the style sheets could not be read", () => {
    const { tokens, truncated } = derive([], { css: undefined });

    expect(tokens.customProperties).toStrictEqual([]);
    expect(truncated).toBe(true);
  });

  it("tells that custom properties were cut", () => {
    const names = Array.from(
      { length: blueprintLimits.customProperties + 1 },
      (_, index) => `--p${String(index)}: 1;`,
    );

    expect(derive([], { css: [`:root { ${names.join("")} }`] }).truncated).toBe(
      true,
    );
  });

  it("puts every value through clean", () => {
    const { tokens } = derive(
      [
        element("BODY", {
          ...widths("1px"),
          ...corners("2px"),
          ...margins("3px"),
          boxShadow: "x",
          backgroundColor: "y",
          borderColor: "z",
          letterSpacing: "w",
        }),
      ],
      { clean: (raw) => `c${raw}` },
    );

    expect(tokens).toStrictEqual({
      colors: {
        text: [{ value: "crgb(0, 0, 0)", elements: 1 }],
        background: [{ value: "cy", elements: 1 }],
        border: [{ value: "cz", elements: 1 }],
      },
      typography: [
        {
          fontFamily: "cInter",
          fontSize: "c16px",
          fontWeight: "c400",
          lineHeight: "cnormal",
          letterSpacing: "cw",
          elements: 1,
          usedBy: ["body"],
        },
      ],
      spacing: [],
      radii: [{ value: "cc2px", elements: 1 }],
      borderWidths: [{ value: "c1px", uses: 4 }],
      shadows: [{ value: "cx", elements: 1 }],
      customProperties: [],
    });
  });

  it("derives nothing from no elements", () => {
    expect(derive([])).toStrictEqual({
      tokens: {
        colors: { text: [], background: [], border: [] },
        typography: [],
        spacing: [],
        radii: [],
        borderWidths: [],
        shadows: [],
        customProperties: [],
      },
      truncated: false,
    });
  });
});
