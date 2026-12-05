import { describe, expect, it } from "vitest";

import { blueprintLimits } from "./blueprint.js";
import { declaredBreakpoints } from "./media-breakpoints.js";

const read = (css: string | readonly string[]) =>
  declaredBreakpoints(css).breakpoints;
const widths = (css: string | readonly string[]) =>
  read(css).map(
    (breakpoint) =>
      `${breakpoint.feature} ${breakpoint.width} ${String(breakpoint.conditions)}`,
  );

describe("declaredBreakpoints", () => {
  it("reads min-width and max-width in px, em and rem, smallest first, with how many conditions declare each", () => {
    const css = `
      @media (min-width: 768px) { a { color: red } }
      @media screen and (min-width:768px) and (max-width: 1023.98px) { a { color: blue } }
      @MEDIA (max-width: 47.99em), print and (MIN-WIDTH: 64REM) { a { color: green } }
    `;

    expect(read(css)).toStrictEqual([
      { feature: "max-width", width: "47.99em", conditions: 1 },
      { feature: "min-width", width: "768px", conditions: 2 },
      { feature: "max-width", width: "1023.98px", conditions: 1 },
      { feature: "min-width", width: "64rem", conditions: 1 },
    ]);
    expect(declaredBreakpoints(css).truncated).toBe(false);
  });

  it("reads widths compared in range syntax as minimums or maximums", () => {
    const css = `
      @media (width >= 40rem) {}
      @media (width < 40rem) {}
      @media (30em <= width < 48em) {}
      @media (1200px > width >= 600px) {}
      @media (40rem <= width) {}
      @media (50em > width) {}
      @media (width>700px) {}
      @media (30em < width > 48em) {}
    `;

    expect(widths(css)).toStrictEqual([
      "min-width 30em 1",
      "min-width 600px 1",
      "max-width 40rem 1",
      "min-width 40rem 2",
      "min-width 700px 1",
      "max-width 48em 1",
      "max-width 50em 1",
      "max-width 1200px 1",
    ]);
  });

  it("reads numbers with a sign or an exponent, as CSS writes them", () => {
    expect(
      widths(`
        @media (min-width: +600px) {}
        @media (max-width: 6e2px) {}
        @media (min-width: 4.8E1em) {}
        @media (min-width: 15e-1rem) {}
      `),
    ).toStrictEqual([
      "min-width 1.5rem 1",
      "max-width 600px 1",
      "min-width 600px 1",
      "min-width 48em 1",
    ]);
  });

  it("reads each sheet from where a statement starts, ignoring <!-- and -->", () => {
    // Sheets once hidden from old browsers, and one ending mid-statement.
    expect(
      widths([
        "<!--\n@media only screen and (max-width: 600px) { .a { width: 100% } }\n-->",
        "@media (min-width: 1024px) { .b { color: red } }",
        "@import 'x.css'",
        "@media (min-width: 1200px) {}",
      ]),
    ).toStrictEqual([
      "max-width 600px 1",
      "min-width 1024px 1",
      "min-width 1200px 1",
    ]);
    expect(
      widths(
        "a {} --> @media (min-width: 30px) {} <!-- @media (min-width: 31px) {}",
      ),
    ).toStrictEqual(["min-width 30px 1", "min-width 31px 1"]);
    // Within a sheet, a statement still has to start before @media.
    expect(widths("a --> @media (min-width: 1px) {}")).toStrictEqual([]);
  });

  it("puts a maximum before a minimum at the same width", () => {
    expect(
      widths("@media (min-width: 48em) {} @media (max-width: 768px) {}"),
    ).toStrictEqual(["max-width 768px 1", "min-width 48em 1"]);
  });

  it("writes numbers without leading or trailing zeros, at most four decimals", () => {
    expect(
      widths(`
        @media (min-width: 048.50px) {}
        @media (min-width: .5em) {}
        @media (min-width: 767.123456px) {}
        @media (max-width: 99999.99999px) {}
      `),
    ).toStrictEqual([
      "min-width 0.5em 1",
      "min-width 48.5px 1",
      "min-width 767.1235px 1",
    ]);
  });

  it("leaves out zero, huge, unitless and other widths, and other features", () => {
    expect(
      read(`
        @media (min-width: 0) {}
        @media (min-width: 0px) {}
        @media (min-width: 0.00001px) {}
        @media (min-width: 100000px) {}
        @media (min-width: 768) {}
        @media (min-width: 50vw) {}
        @media (min-width: 40ch) {}
        @media (min-width: calc(40em + 1px)) {}
        @media (min-width: 768.px) {}
        @media (min-width: -768px) {}
        @media (min-width: 1e9px) {}
        @media (min-width: 1e-9px) {}
        @media (min-width: 1e3.5px) {}
        @media (min-device-width: 768px) {}
        @media (min-height: 600px) {}
        @media (min-width: ${"1".repeat(300)}px) {}
        @media (orientation: landscape) {}
      `),
    ).toStrictEqual([]);
  });

  it("reads only @media rules, never comments, strings, values or other at-rules", () => {
    const css = `
      /* source: https://app.example/@media(min-width:1px) */
      a { content: "@media (min-width: 2px) {}" }
      c { content: "};@media (min-width: 12px) {}" }
      b { --x: @media (min-width: 3px) }
      @import url(x.css) screen and (min-width: 4px);
      @container (min-width: 5px) {}
      @supports (min-width: 6px) {}
      @media-x (min-width: 7px) {}
      \\@media (min-width: 8px) {}
      @media (min-width: 9px) { @media (max-width: 10px) {} }
      .a { color: red; @media (min-width: 11px) {} }
      @media (min-width: /* note */ 13px) {}
      @media (not (min-width: 14px)) {}
      @media ((min-width: 15px) and (max-width: 16px)) {}
      @media (min-width: 17px {}
      @supports (display: grid) { @media (min-width: 18px) {} }
      @media (min-width: 19px) /* { */ and (max-width: 22px) {}
      @media (x: "{"), (min-width: 23px) {}
      @media (x: \\{), (min-width: 24px) {}
    `;

    expect(widths(css)).toStrictEqual([
      "min-width 9px 1",
      "max-width 10px 1",
      "min-width 11px 1",
      "min-width 13px 1",
      "min-width 14px 1",
      "min-width 15px 1",
      "max-width 16px 1",
      "min-width 18px 1",
      "min-width 19px 1",
      "max-width 22px 1",
      "min-width 23px 1",
      "min-width 24px 1",
    ]);
  });

  it("reads a rule after a byte order mark and up to an unterminated comment", () => {
    const mark = String.fromCharCode(0xfeff);

    expect(
      widths(`${mark}@media (min-width: 20px) {} /* unterminated`),
    ).toStrictEqual(["min-width 20px 1"]);
    expect(widths(`@media (min-width: 21px)`)).toStrictEqual([
      "min-width 21px 1",
    ]);
  });

  it("keeps the most declared ones when there are too many, smallest first", () => {
    const css = [
      ...Array.from(
        { length: 25 },
        (_, index) => `@media (min-width: ${String(index + 1)}px) {}`,
      ),
      "@media (min-width: 25px) {}".repeat(3),
    ].join("\n");

    const declared = declaredBreakpoints(css);
    expect(declared.truncated).toBe(true);
    expect(declared.breakpoints).toHaveLength(blueprintLimits.breakpoints);
    expect(declared.breakpoints.map((entry) => entry.width)).toStrictEqual([
      ...Array.from({ length: 19 }, (_, index) => `${String(index + 1)}px`),
      "25px",
    ]);
    expect(declared.breakpoints.at(-1)?.conditions).toBe(4);
  });

  it("counts at most 1 000 distinct widths of a hostile sheet", () => {
    const rule = (width: number) => `@media (min-width: ${String(width)}px) {}`;
    const css = [
      ...Array.from({ length: 1_000 }, (_, index) => rule(index + 1)),
      // The 1 001st distinct width is not counted, however often declared;
      // the 1 000th, declared again, is.
      rule(1_001).repeat(3),
      rule(1_000).repeat(3),
      ...Array.from({ length: 499 }, (_, index) => rule(index + 1_002)),
    ].join("");

    const declared = declaredBreakpoints(css);
    expect(declared.truncated).toBe(true);
    expect(declared.breakpoints.map((entry) => entry.width)).toStrictEqual([
      ...Array.from({ length: 19 }, (_, index) => `${String(index + 1)}px`),
      "1000px",
    ]);
    expect(declared.breakpoints.at(-1)?.conditions).toBe(4);
  });

  it("stays linear on hostile sheets", () => {
    const timed = (css: string): number => {
      const started = Date.now();
      declaredBreakpoints(css);
      return Date.now() - started;
    };
    const deep = `@media ${"(".repeat(1_000_000)}min-width: 1px${")".repeat(1_000_000)} {}`;
    const many = "@media (min-width: 1px);".repeat(200_000);
    const starts = "@media".repeat(500_000);
    const comments = "/*".repeat(500_000);
    const strings = `a{content:"${"\\".repeat(1_000_001)}`;

    expect(read(deep)).toStrictEqual([]);
    expect(read(many)).toStrictEqual([
      { feature: "min-width", width: "1px", conditions: 200_000 },
    ]);
    for (const css of [deep, many, starts, comments, strings]) {
      expect(timed(css)).toBeLessThan(2_000);
    }
  });
});
