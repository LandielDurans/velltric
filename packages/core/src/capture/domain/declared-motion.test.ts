import { describe, expect, it } from "vitest";

import { blueprintLimits } from "./blueprint.js";
import { animationName, declaredMotion } from "./declared-motion.js";

const read = (css: string | readonly string[], ...names: string[]) =>
  declaredMotion(typeof css === "string" ? [css] : css, new Set(names));

const stepsOf = (css: string, name = "k") =>
  read(css, name).keyframes.get(name)?.steps;

describe("animationName", () => {
  it.each([
    ["spin", "spin"],
    ["  fade-in\n", "fade-in"],
    ["-x", "-x"],
    ["--x", "--x"],
    ["_a1", "_a1"],
    ["é", "é"],
    ['"my anim"', "my anim"],
    ["'none'", "none"],
    ['""', ""],
    // Escapes are decoded, as CSS reads them.
    ["a\\62", "ab"],
    ["\\31 23", "123"],
    ["a\\62\r\nc", "abc"],
    ["\\-x", "-x"],
    ["a\\ b", "a b"],
    ['"a\\"b"', 'a"b'],
    ['"a\\\nb"', "ab"],
    ["\\0 a", "\ufffda"],
    ["\\d800", "\ufffd"],
    ["\\110000", "\ufffd"],
    ["\\1F600", "\u{1F600}"],
  ])("reads %j as %j", (raw, name) => {
    expect(animationName(raw)).toBe(name);
  });

  it.each([
    "none",
    "NONE",
    "initial",
    "inherit",
    "unset",
    "default",
    "revert",
    "revert-layer",
    "1a",
    "-1a",
    "a b",
    "\\6e one",
    "\\4e ONE",
    "a\\",
    "\\\na",
    '"a\\"',
    '"a',
    "'a\"",
    '"a"b"',
    '"a\nb"',
    "",
    '"',
  ])("reads no name from %j", (raw) => {
    expect(animationName(raw)).toBeUndefined();
  });
});

describe("declaredMotion keyframes", () => {
  it("reads each step's offsets and declarations as declared", () => {
    expect(
      stepsOf(
        "@keyframes k { from { opacity: 0; TRANSFORM: Scale(0.5) } 50%, 75.5% { --Brand-Color: Red; } TO { opacity: 1 } }",
      ),
    ).toStrictEqual([
      {
        offsets: [0],
        declarations: [
          { property: "opacity", value: "0" },
          { property: "transform", value: "Scale(0.5)" },
        ],
      },
      {
        offsets: [50, 75.5],
        declarations: [{ property: "--Brand-Color", value: "Red" }],
      },
      { offsets: [100], declarations: [{ property: "opacity", value: "1" }] },
    ]);
  });

  it("reads percentages as CSS writes them, rounded to thousandths", () => {
    expect(
      stepsOf(
        "@keyframes k{+5%{a:b}.5%{a:b}1e1%{a:b}33.33333%{a:b}0.0%{a:b}100%{a:b}}",
      )?.map((step) => step.offsets),
    ).toStrictEqual([[5], [0.5], [10], [33.333], [0], [100]]);
  });

  it.each([
    "101%",
    "-1%",
    "50",
    "50px",
    "from to",
    "cover 10%",
    "",
    "50%,",
    "a",
    "1e3%",
  ])("drops a step whose selector is %j", (selector) => {
    expect(
      stepsOf(`@keyframes k{${selector}{a:b} to{c:d}}`)?.map(
        (step) => step.offsets,
      ),
    ).toStrictEqual([[100]]);
  });

  it("drops important declarations and those that are not one", () => {
    expect(
      stepsOf(
        '@keyframes k{to{a:1 !important;b:2!IMPORTANT;c;:3;d:;1e:4;e f:5;g:6 /* c */;h/**/:7;i:url(a;b);j:"x;y"}}',
      )?.[0]?.declarations,
    ).toStrictEqual([
      { property: "g", value: "6" },
      { property: "h", value: "7" },
      { property: "i", value: "url(a;b)" },
      { property: "j", value: '"x;y"' },
    ]);
  });

  it("keeps the last keyframes declared under a name, wherever conditions put it", () => {
    const sheets = [
      "@keyframes k{from{a:1}}",
      "@media print{@supports (x:y){@keyframes k{from{a:2}}}}",
      "@layer base{@container (width > 1px){@keyframes k{from{a:3}}}}",
    ];

    expect(stepsOf(sheets[0] ?? "")?.[0]?.declarations).toStrictEqual([
      { property: "a", value: "1" },
    ]);
    expect(
      read(sheets, "k").keyframes.get("k")?.steps[0]?.declarations,
    ).toStrictEqual([{ property: "a", value: "3" }]);
    expect(
      read(sheets.toReversed(), "k").keyframes.get("k")?.steps[0]?.declarations,
    ).toStrictEqual([{ property: "a", value: "1" }]);
  });

  it.each([
    "@scope (.a){@keyframes k{to{a:1}}}",
    "@starting-style{@keyframes k{to{a:1}}}",
    "@-webkit-keyframes k{to{a:1}}",
    "@KEYFRAMES k{to{a:1}}",
    "@keyframes 'k'{to{a:1}}",
    "@keyframes/* c */k{to{a:1}}",
    "\ufeff@keyframes k{to{a:1}}",
    "<!-- @keyframes k{to{a:1}} -->",
  ])("reads keyframes from %j", (css) => {
    expect(read(css, "k").keyframes.has("k")).toBe(true);
  });

  it.each([
    "a{@keyframes k{to{a:1}}}",
    "@font-face{@keyframes k{to{a:1}}}",
    "@media{a{@keyframes k{to{a:1}}}}",
    "@keyframes none{to{a:1}}",
    "@keyframes \\6e one{to{a:1}}",
    "@keyframes k j{to{a:1}}",
    "/* @keyframes k{to{a:1}} */",
    "a{content:'@keyframes k{to{a:1}}'}",
    "@keyframes k;",
  ])("reads no keyframes from %j", (css) => {
    expect(read(css, "k", "none", "k1").keyframes.size).toBe(0);
  });

  it("reads keyframes named with escapes by the name CSS reads", () => {
    expect([
      ...read("@keyframes k\\31{to{a:1}}", "k\\31", "k1").keyframes.keys(),
    ]).toStrictEqual(["k1"]);
  });

  it("never lets an @-webkit-keyframes rule replace an @keyframes one", () => {
    const { keyframes } = read(
      [
        "@-webkit-keyframes a{to{p:1}}@keyframes a{to{p:2}}@-webkit-keyframes a{to{p:3}}",
        "@-webkit-keyframes b{to{p:1}}@-webkit-keyframes b{to{p:2}}",
        "@keyframes c{to{p:1}}@keyframes c{to{p:2}}",
      ],
      "a",
      "b",
      "c",
    );

    expect(
      [...keyframes].map(([name, rule]) => [
        name,
        rule.steps[0]?.declarations[0]?.value,
      ]),
    ).toStrictEqual([
      ["a", "2"],
      ["b", "2"],
      ["c", "2"],
    ]);
  });

  it("reads only the keyframes asked for, and names case-sensitive", () => {
    const { keyframes } = read(
      "@keyframes a{to{x:1}}@keyframes B{to{x:1}}@keyframes c{to{x:1}}",
      "a",
      "b",
    );

    expect([...keyframes.keys()]).toStrictEqual(["a"]);
  });

  it("keeps steps, offsets and declarations within their bounds", () => {
    const { keyframeSteps, keyframeDeclarations } = blueprintLimits;
    const declarations = (count: number) =>
      Array.from({ length: count }, (_, index) => `p${String(index)}:1`).join(
        ";",
      );
    const steps = (count: number) =>
      Array.from({ length: count }, () => `to{${declarations(1)}}`).join("");
    const offsets = (count: number) =>
      Array.from({ length: count }, () => "0%").join(",");

    const exact = read(
      `@keyframes k{${steps(keyframeSteps - 1)}${offsets(keyframeSteps)}{${declarations(keyframeDeclarations)}}}`,
      "k",
    ).keyframes.get("k");
    expect(exact?.truncated).toBe(false);
    expect(exact?.steps).toHaveLength(keyframeSteps);
    expect(exact?.steps.at(-1)?.offsets).toHaveLength(keyframeSteps);
    expect(exact?.steps.at(-1)?.declarations).toHaveLength(
      keyframeDeclarations,
    );

    for (const css of [
      `@keyframes k{${steps(keyframeSteps + 1)}}`,
      `@keyframes k{${offsets(keyframeSteps + 1)}{a:1}}`,
      `@keyframes k{to{${declarations(keyframeDeclarations + 1)}}}`,
    ]) {
      const cut = read(css, "k").keyframes.get("k");
      expect(cut?.truncated).toBe(true);
      expect(cut?.steps.length).toBeLessThanOrEqual(keyframeSteps);
      for (const step of cut?.steps ?? []) {
        expect(step.offsets.length).toBeLessThanOrEqual(keyframeSteps);
        expect(step.declarations.length).toBeLessThanOrEqual(
          keyframeDeclarations,
        );
      }
    }
  });

  it("reads keyframes 32 blocks deep and no deeper", () => {
    const nested = (depth: number) =>
      `${"@media all{".repeat(depth)}@keyframes k{to{a:1}}${"}".repeat(depth)}`;

    expect(read(nested(31), "k").keyframes.has("k")).toBe(true);
    expect(read(nested(32), "k").keyframes.has("k")).toBe(false);
  });
});

describe("declaredMotion reduced motion", () => {
  it("counts the @media rules whose condition names prefers-reduced-motion, wherever they are", () => {
    expect(
      read(
        [
          "@media (prefers-reduced-motion: reduce){*{animation:none}}",
          "@media screen and (PREFERS-REDUCED-MOTION){}",
          "@supports (x:y){@media (prefers-reduced-motion: no-preference){a{b:c}}}",
          ".a{color:red;@media (prefers-reduced-motion){&{animation:none}}}",
          ".a{.b{@media (prefers-reduced-motion){}}}",
          "@layer{@media(prefers-reduced-motion){@media (prefers-reduced-motion){}}}",
        ],
        "k",
      ).reducedMotion,
    ).toBe(7);
  });

  it.each([
    "@media (min-width: 1px){}",
    "@import url(a.css) (prefers-reduced-motion);",
    "@supports (prefers-reduced-motion){}",
    "/* @media (prefers-reduced-motion){} */",
    "a{content:'@media (prefers-reduced-motion){}'}",
    "@media (prefers-reduced-motion);",
    "@keyframes k{@media (prefers-reduced-motion){}}",
  ])("counts none in %j", (css) => {
    expect(read(css, "k").reducedMotion).toBe(0);
  });
});

describe("declaredMotion on hostile sheets", () => {
  it("stays linear on hostile sheets", () => {
    const sheets = [
      "{".repeat(200_000),
      "}".repeat(200_000),
      "a{".repeat(200_000),
      "@media{".repeat(100_000),
      "@media (prefers-reduced-motion){".repeat(50_000),
      "@media(prefers-reduced-motion){}".repeat(100_000),
      "@keyframes k{".repeat(100_000),
      `@keyframes k{${"to{".repeat(100_000)}`,
      `@keyframes k{${"to{a:1}".repeat(100_000)}}`,
      `@keyframes k{to{${"a:1;".repeat(200_000)}}}`,
      `@keyframes k{${"0%,".repeat(100_000)}0%{a:1}}`,
      "@keyframes k{to{a:1}}".repeat(100_000),
      `a{${"b:c;".repeat(200_000)}}`,
      `a{${"@media x{".repeat(100_000)}`,
      "/*".repeat(100_000),
      `@keyframes k{to{a:${"!".repeat(1_000_000)}}}`,
      `@keyframes k{to{a:${"url(".repeat(250_000)}}}`,
      `@keyframes k{to{${"a".repeat(1_000_000)}:1}}`,
      `@keyframes ${"k".repeat(1_000_000)}{to{a:1}}`,
      `@media ${"(".repeat(200_000)}{}`,
      `${" ".repeat(1_000_000)}@keyframes k{to{a:1}}`,
      `@keyframes k{to{a:1${" ".repeat(1_000_000)}!important}}`,
    ];
    const timed = (css: string): number => {
      const started = Date.now();
      read(css, "k", "k".repeat(1_000_000));
      return Date.now() - started;
    };

    for (const sheet of sheets) {
      expect(timed(sheet)).toBeLessThan(2_000);
    }
  }, 30_000);
});
