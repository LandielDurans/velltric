import { describe, expect, it } from "vitest";

import { blueprintLimits } from "./blueprint.js";
import { declaredCustomProperties } from "./custom-properties.js";

/** Cuts as the blueprint does, and redacts the word `secret`. */
const clean = (raw: string, limit: number) =>
  raw.replace(/secret/g, "[REDACTED]").slice(0, limit);

const declared = (css: string | readonly string[]) =>
  declaredCustomProperties(typeof css === "string" ? [css] : css, clean);
const read = (css: string | readonly string[]) =>
  declared(css).customProperties.map(
    (property) => `${property.name}=${property.value}`,
  );

describe("declaredCustomProperties", () => {
  it("reads the custom properties of root rules, in the order first declared, each with its last value", () => {
    const css = `
      :root { --brand: #123456; --space-4: 1rem; color: red }
      :root { --brand: oklch(0.5 0.1 200); --Radius_lg: 12px }
      html { --shadow: 0 1px 2px rgb(0 0 0 / 0.2) }
    `;

    expect(declared(css)).toStrictEqual({
      customProperties: [
        { name: "--brand", value: "oklch(0.5 0.1 200)" },
        { name: "--space-4", value: "1rem" },
        { name: "--Radius_lg", value: "12px" },
        { name: "--shadow", value: "0 1px 2px rgb(0 0 0 / 0.2)" },
      ],
      truncated: false,
    });
  });

  it("takes the value of :root over html, whatever their order", () => {
    expect(read(":root { --a: 1 } html { --a: 2 }")).toStrictEqual(["--a=1"]);
    expect(read("html { --a: 1 } :root { --a: 2 }")).toStrictEqual(["--a=2"]);
    expect(read("html { --a: 1 } html { --a: 2 }")).toStrictEqual(["--a=2"]);
    expect(read(":root { --a: 1 } html, :root { --a: 2 }")).toStrictEqual([
      "--a=2",
    ]);
    expect(read(":root { --a: 1 } :host, html { --a: 2 }")).toStrictEqual([
      "--a=1",
    ]);
  });

  it("takes an important value over a normal one, the later among important ones", () => {
    expect(read(":root { --a: 1 !important; --a: 2 }")).toStrictEqual([
      "--a=1",
    ]);
    expect(read("html { --a: 1 !important } :root { --a: 2 }")).toStrictEqual([
      "--a=1",
    ]);
    expect(
      read(":root { --a: 1 !important } :root { --a: 2 !important }"),
    ).toStrictEqual(["--a=2"]);
  });

  it("takes a value outside layers over a layered one, and the later layer's", () => {
    expect(
      read(":root { --a: 1 } @layer x { :root { --a: 2 } }"),
    ).toStrictEqual(["--a=1"]);
    expect(
      read("@layer b { :root { --a: 1 } } @layer a { :root { --a: 2 } }"),
    ).toStrictEqual(["--a=2"]);
    expect(
      read(
        "@layer a, b; @layer b { :root { --a: 1 } } @layer a { :root { --a: 2 } }",
      ),
    ).toStrictEqual(["--a=1"]);
    // A layer's own declarations come after its sublayers'.
    expect(
      read("@layer a { :root { --a: 1 } @layer b { :root { --a: 2 } } }"),
    ).toStrictEqual(["--a=1"]);
    expect(
      read("@layer a.b { :root { --a: 1 } } @layer a { :root { --a: 2 } }"),
    ).toStrictEqual(["--a=2"]);
    expect(
      read(
        "@layer a.c, a.b; @layer a.b { :root { --a: 1 } } @layer a.c { :root { --a: 2 } }",
      ),
    ).toStrictEqual(["--a=1"]);
    // A layer weighs more than specificity.
    expect(
      read(
        "@layer a, b; @layer b { html { --a: 1 } } @layer a { :root { --a: 2 } }",
      ),
    ).toStrictEqual(["--a=1"]);
  });

  it("reverses the layers for important values", () => {
    expect(
      read(
        "@layer a, b; @layer a { :root { --a: 1 !important } } @layer b { :root { --a: 2 !important } }",
      ),
    ).toStrictEqual(["--a=1"]);
    expect(
      read(
        ":root { --a: 1 !important } @layer a { :root { --a: 2 !important } }",
      ),
    ).toStrictEqual(["--a=2"]);
    expect(
      read(
        "@layer a { :root { --a: 1 !important } @layer b { :root { --a: 2 !important } } }",
      ),
    ).toStrictEqual(["--a=2"]);
  });

  it("makes each anonymous layer a new one", () => {
    expect(
      read("@layer { :root { --a: 1 } } @layer { :root { --a: 2 } }"),
    ).toStrictEqual(["--a=2"]);
    expect(
      read("@layer { :root { --a: 1 } } @layer x { :root { --a: 2 } }"),
    ).toStrictEqual(["--a=2"]);
    expect(
      read("@layer x { :root { --a: 1 } } @layer { :root { --a: 2 } }"),
    ).toStrictEqual(["--a=2"]);
    expect(
      read(
        "@layer { :root { --a: 1 } } @layer x { :root { --a: 2 } } @layer { :root { --a: 3 } }",
      ),
    ).toStrictEqual(["--a=3"]);
  });

  it("names a layer by its parent and its name", () => {
    expect(
      read(
        "@layer a.b, b; @layer b { :root { --a: 1 } } @layer a { :root { --a: 2 } }",
      ),
    ).toStrictEqual(["--a=1"]);
  });

  it("orders layers across the sheets of a document", () => {
    expect(
      read([
        "@layer b, a;",
        "@layer a { :root { --a: 1 } } @layer b { :root { --a: 2 } }",
      ]),
    ).toStrictEqual(["--a=1"]);
  });

  it("names the layer of an @import before every other rule", () => {
    const layers =
      "@layer a { :root { --a: 1 } } @layer b { :root { --a: 2 } }";

    expect(read(`@import url(x.css) layer(b); ${layers}`)).toStrictEqual([
      "--a=1",
    ]);
    expect(
      read(
        `@charset "utf-8"; @layer z; @IMPORT "x.css" LAYER(b) screen; ${layers}`,
      ),
    ).toStrictEqual(["--a=1"]);
    for (const ignored of [
      "p {} @import url(x.css) layer(b);",
      "@namespace x; @import url(x.css) layer(b);",
      '@import "layer(b).css";',
      "@import url(x.css) layer;",
      "@import url(x.css) layer(b c);",
      "@import x layer(b);",
      "@import layer(b);",
      "@import url(x.css) layer(b, c);",
    ]) {
      expect(read(`${ignored} ${layers}`)).toStrictEqual(["--a=2"]);
    }
  });

  it("names no layer with an invalid @layer statement", () => {
    const layers =
      "@layer a { :root { --a: 1 } } @layer b { :root { --a: 2 } }";

    expect(read(`@layer b, a; ${layers}`)).toStrictEqual(["--a=1"]);
    for (const statement of [
      "@layer b, 1a;",
      "@layer b a;",
      "@layer b,;",
      "@layer b..a;",
      "@layer;",
    ]) {
      expect(read(`${statement} ${layers}`)).toStrictEqual(["--a=2"]);
    }
  });

  it("reads across sheets, a later sheet replacing a value", () => {
    expect(
      read([":root { --a: 1; --b: 2 }", ":root { --b: 3; --c: 4 }"]),
    ).toStrictEqual(["--a=1", "--b=3", "--c=4"]);
  });

  it("reads only rules whose every selector names the root, in any ASCII case", () => {
    const css = `
      :ROOT { --a: 1 }
      HTML { --b: 2 }
      :root, :host { --c: 3 }
      :host { --n: 14 }
      :host, :host { --o: 15 }
      :root, body { --p: 16 }
      /* a comment */ :root /* between */ , html { --d: 4 }
      :root.dark { --e: 5 }
      :root, .dark { --f: 6 }
      html body { --g: 7 }
      body { --h: 8 }
      .theme { --i: 9 }
      * { --j: 10 }
      :root:not(.x) { --k: 11 }
      :rooted { --l: 12 }
      , :root { --m: 13 }
    `;

    expect(read(css)).toStrictEqual(["--a=1", "--b=2", "--c=3", "--d=4"]);
  });

  it("reads @layer blocks, nested ones too, and skips every other block", () => {
    const css = `
      @layer theme, base;
      @layer theme { :root { --a: 1 } @layer inner { html { --b: 2 } } }
      @LAYER { :root { --c: 3 } }
      @media (prefers-color-scheme: dark) { :root { --d: 4 } }
      @supports (color: oklch(0 0 0)) { :root { --e: 5 } }
      @container (min-width: 1px) { :root { --f: 6 } }
      @font-face { --g: 7 }
      @layered { :root { --h: 8 } }
      @layer-x { :root { --i: 9 } }
      @scope (.card) { :root { --j: 10 } }
      @layer outer { @media print { :root { --k: 11 } } }
      @import "x.css"; :root { --l: 12 }
      @layer a b { :root { --m: 13 } }
      @layer a, b { :root { --n: 14 } }
      @layer 1a { :root { --o: 15 } }
      @layer a. { :root { --p: 16 } }
      @layer \\61 { :root { --q: 17 } }
      @layer --x { :root { --r: 18 } }
    `;

    expect(read(css)).toStrictEqual([
      "--a=1",
      "--b=2",
      "--c=3",
      "--l=12",
      "--r=18",
    ]);
  });

  it("keeps values as declared, without comments, !important or the space around them", () => {
    const css = `:root {
      --a:  var(--b, 4px)  ;
      --c: calc(1px + /* half */ 2px) !important;
      --d: "x; } y";
      --e: { a: b; c: d };
      --f:;
      --g: url("a;b") ! IMPORTANT ;
      --h: 'it\\'s; }'
    }`;

    expect(read(css)).toStrictEqual([
      "--a=var(--b, 4px)",
      "--c=calc(1px +   2px)",
      '--d="x; } y"',
      "--e={ a: b; c: d }",
      "--f=",
      '--g=url("a;b")',
      "--h='it\\'s; }'",
    ]);
  });

  it("skips invalid names, long names and names that cleaning would change", () => {
    const long = `--${"a".repeat(blueprintLimits.customPropertyNameLength - 2)}`;
    const css = `:root {
      --: 1;
      --é: 2;
      --a\\:b: 3;
      --a b: 4;
      -x: 5;
      ${long}: 6;
      ${long}a: 7;
      --my-secret: 8;
      color: red;
      --ok : 9
    }`;

    expect(read(css)).toStrictEqual([`${long}=6`, "--ok=9"]);
  });

  it("cleans and cuts values", () => {
    const css = `:root { --token: my secret; --long: ${"x".repeat(500)} }`;

    expect(read(css)).toStrictEqual([
      "--token=my [REDACTED]",
      `--long=${"x".repeat(blueprintLimits.styleValueLength)}`,
    ]);
  });

  it("reads no nested rule, nor what comments and strings hold", () => {
    const css = `
      /* :root { --a: 1 } */
      a { content: "} :root { --b: 2 }" }
      :root {
        & .card { --c: 3 }
        .x { color: red } --d: 4;
        --e: 5;
        a { --f: 6; }
      }
      [title="{"] { --g: 7 }
      :root { --h: 8 }
    `;

    expect(read(css)).toStrictEqual(["--d=4", "--e=5", "--h=8"]);
  });

  it("nests brackets as CSS does, and drops a declaration with an unmatched closer", () => {
    expect(read(":root { --a: [ ; ] ; --b: ( ; { ; } ) }")).toStrictEqual([
      "--a=[ ; ]",
      "--b=( ; { ; } )",
    ]);
    expect(read(":root { --a: ) ; --b: 1 ; --c: ( ] ) }")).toStrictEqual([
      "--b=1",
    ]);
    expect(read(":root { --a: ( } ; --b: 1 ) } html { --c: 2 }")).toStrictEqual(
      ["--c=2"],
    );
    // A brace in a prelude's brackets neither opens nor closes a block.
    expect(read("a:not(}) { --x: 1 } :root { --b: 2 }")).toStrictEqual([
      "--b=2",
    ]);
    // A block in a prelude's brackets is part of the prelude.
    expect(read("a:is({} @layer x { :root { --a: 1 } } )")).toStrictEqual([]);
    // An unclosed bracket holds the rest of the sheet.
    expect(read("[a=( { ] ) { --x: 1 } :root { --b: 2 }")).toStrictEqual([]);
  });

  it("drops a declaration whose string a line breaks", () => {
    expect(read(':root { --a: "x\n; --b: 2; --c: "y" }')).toStrictEqual([
      "--b=2",
      '--c="y"',
    ]);
    expect(read(":root { --a: 'x\n }\n html { --b: 2 }")).toStrictEqual([
      "--b=2",
    ]);
  });

  it("reads an unquoted url() as one token", () => {
    expect(read(":root { --a: url(a;b}c); --b: 2 }")).toStrictEqual([
      "--a=url(a;b}c)",
      "--b=2",
    ]);
    expect(read("a { b: URL( }/* ) } :root { --c: 3 }")).toStrictEqual([
      "--c=3",
    ]);
    expect(read(':root { --a: url( "a;b" ); --b: myurl(x;y) }')).toStrictEqual([
      '--a=url( "a;b" )',
      "--b=myurl(x;y)",
    ]);
    // A quoted URL is a function holding a string.
    expect(read(':root { --a: url("a)b;c"); --b: 2 }')).toStrictEqual([
      '--a=url("a)b;c")',
      "--b=2",
    ]);
    // After a name character, `url(` is part of a function name.
    expect(read(":root { --a: xurl([); --b: 2 }")).toStrictEqual([]);
  });

  it("drops a declaration with a bad URL", () => {
    expect(read(":root { --a: url(a b); --b: 2 }")).toStrictEqual(["--b=2"]);
    expect(read(':root { --a: url(a"b); --b: 2 }')).toStrictEqual(["--b=2"]);
    expect(read(":root { --a: url(a(b); --b: 2 }")).toStrictEqual(["--b=2"]);
    expect(read(":root { --a: url(a\\\nb); --b: 2 }")).toStrictEqual(["--b=2"]);
    expect(
      read(`:root { --a: url(a${String.fromCharCode(1)}b); --b: 2 }`),
    ).toStrictEqual(["--b=2"]);
    expect(read(":root { --a: good } :root { --a: url(a b) }")).toStrictEqual([
      "--a=good",
    ]);
    expect(read(":root { --a: url( a\\)b ) }")).toStrictEqual([
      "--a=url( a\\)b )",
    ]);
  });

  it("drops a declaration with a ! outside brackets but that of a final !important", () => {
    expect(read(":root { --a: 1 ! 2; --b: 2 }")).toStrictEqual(["--b=2"]);
    expect(read(":root { --a: 1 !important !important }")).toStrictEqual([]);
    expect(read(":root { --a: 1 !importantx }")).toStrictEqual([]);
    expect(read(":root { --a: 1 ! }")).toStrictEqual([]);
    expect(
      read(':root { --a: f(!) [!] "!" url(!); --b: 1 !/* x */important }'),
    ).toStrictEqual(['--a=f(!) [!] "!" url(!)', "--b=1"]);
    expect(read(":root { --a: 1 !important; --a: 2 }")).toStrictEqual([
      "--a=1",
    ]);
  });

  it("takes only CSS whitespace as space, and skips a byte order mark at the start", () => {
    const nbsp = String.fromCharCode(0xa0);
    const bom = String.fromCharCode(0xfeff);

    expect(read(`:root { --a:${nbsp}1${nbsp}; --b${nbsp}: 2 }`)).toStrictEqual([
      `--a=${nbsp}1${nbsp}`,
    ]);
    expect(read(`${bom}:root { --a: 1 }`)).toStrictEqual(["--a=1"]);
    expect(read(`html { --b: 2 } ${bom}:root { --a: 1 }`)).toStrictEqual([
      "--b=2",
    ]);
    // A no-break space is part of a name, so the value stays important.
    expect(read(`:root { --a: 1 ${nbsp}!important; --a: 2 }`)).toStrictEqual([
      `--a=1 ${nbsp}`,
    ]);
    expect(read(`html { --b: 2 } ${nbsp}:root { --a: 1 }`)).toStrictEqual([
      "--b=2",
    ]);
  });

  it("ignores <!-- and --> before a rule at the top level only", () => {
    expect(read("<!-- :root { --a: 1 } -->")).toStrictEqual(["--a=1"]);
    expect(read("@layer x { <!-- :root { --a: 1 } }")).toStrictEqual([]);
    expect(read(":root <!-- { --a: 1 }")).toStrictEqual([]);
    expect(read("--> :root { --a: 1 }")).toStrictEqual(["--a=1"]);
    expect(read("@layer x { --> :root { --a: 1 } }")).toStrictEqual([]);
  });

  it("reads a name after comments, and an escape as part of the value", () => {
    expect(read(":root { /* a */ --a: 1; /* b */ --b: 2 }")).toStrictEqual([
      "--a=1",
      "--b=2",
    ]);
    expect(read(":root { --a: x\\; --b: 2 }")).toStrictEqual([
      "--a=x\\; --b: 2",
    ]);
  });

  it("reads a qualified rule's prelude up to its block, as CSS does", () => {
    // A semicolon does not end a qualified rule: `a; :root` is one selector
    // list, and an invalid one. A stray brace starts one too.
    expect(read("a; :root { --a: 1 } html { --b: 2 }")).toStrictEqual([
      "--b=2",
    ]);
    expect(read("} :root { --a: 1 } html { --b: 2 }")).toStrictEqual(["--b=2"]);
  });

  it("reads an unterminated block, string or comment to the end of the sheet", () => {
    expect(read(":root { --a: 1; --b: 2")).toStrictEqual(["--a=1", "--b=2"]);
    expect(read(':root { --a: "x')).toStrictEqual(['--a="x']);
    expect(read(":root { --a: 1 /* x")).toStrictEqual(["--a=1"]);
    expect(read("@layer { :root { --a: 1 }")).toStrictEqual(["--a=1"]);
    expect(read(":root { --a: 1 }\n} html { --b: 2 }")).toStrictEqual([
      "--a=1",
    ]);
  });

  it("lists the first declared names up to the bound, still updating their values", () => {
    const names = Array.from(
      { length: blueprintLimits.customProperties + 5 },
      (_, index) => `--p${String(index)}: ${String(index)};`,
    );
    const result = declared(`:root { ${names.join(" ")} --p0: last }`);

    expect(result.truncated).toBe(true);
    expect(result.customProperties).toHaveLength(
      blueprintLimits.customProperties,
    );
    expect(result.customProperties[0]).toStrictEqual({
      name: "--p0",
      value: "last",
    });
    expect(result.customProperties.at(-1)?.name).toBe(
      `--p${String(blueprintLimits.customProperties - 1)}`,
    );
    expect(
      declared(`:root { ${names.slice(0, -5).join(" ")} }`).truncated,
    ).toBe(false);
  });

  it("reads @layer blocks nested at most 64 deep", () => {
    const nested = (depth: number) =>
      `${"@layer{".repeat(depth)}:root{--a:1}${"}".repeat(depth)}`;

    expect(read(nested(64))).toStrictEqual(["--a=1"]);
    expect(read(nested(65))).toStrictEqual([]);

    const dotted = (depth: number) =>
      `@layer x{@layer ${Array.from({ length: depth - 1 }, () => "a").join(".")}{:root{--a:1}}}`;

    expect(read(dotted(64))).toStrictEqual(["--a=1"]);
    expect(read(dotted(65))).toStrictEqual([]);
    // A name deeper than that names no layer.
    expect(
      read(
        `@layer ${Array.from({ length: 65 }, () => "b").join(".")}, a; @layer a { :root { --a: 1 } } @layer b { :root { --a: 2 } }`,
      ),
    ).toStrictEqual(["--a=2"]);
  });

  it("stays linear on hostile sheets", () => {
    const sheets = [
      "{".repeat(200_000),
      "}".repeat(200_000),
      "@layer{".repeat(100_000),
      `:root{${"--a:{".repeat(50_000)}`,
      `:root{${"a{}".repeat(100_000)}`,
      `:root{--a:${"{}".repeat(100_000)}}`,
      "/*".repeat(100_000),
      `:root{${"/**/".repeat(100_000)}--a:1}`,
      `${"a,".repeat(100_000)}:root{--a:1}`,
      `:root{--a:${"x".repeat(1_000_000)}}`,
      `@layer ${"a.".repeat(100_000)}a;`,
      `@layer ${Array.from({ length: 100_000 }, (_, index) => `a${String(index)}`).join(",")};`,
      `@layer{:root{--a:1}}`.repeat(100_000),
      `:root{${"--a:(;".repeat(100_000)}}`,
      `:root{${"--a:url(;".repeat(100_000)}}`,
      `:root{${'--a:"\n;'.repeat(100_000)}}`,
      `:root{${"--a:1 !important;".repeat(100_000)}}`,
      `x${" ".repeat(1_000_000)}x{}`,
      `@layer a${" ".repeat(1_000_000)}b;`,
      `:root{--a:x${" ".repeat(1_000_000)}x}`,
      `:root{--a:x${" ".repeat(1_000_000)}}`,
      `${" ".repeat(1_000_000)}:root${" ".repeat(1_000_000)}{--a:1}`,
      `@import url(x)${" ".repeat(1_000_000)}layer(a);`,
      `:root{--a:${"!".repeat(1_000_000)}}`,
      `:root{--a:${"url(".repeat(250_000)}}`,
      `:root{${"--a:url(a b);".repeat(100_000)}}`,
      `:root{${"--a:1!important;".repeat(200_000)}}`,
    ];
    const timed = (css: string): number => {
      const started = Date.now();
      declared(css);
      return Date.now() - started;
    };

    for (const sheet of sheets) {
      expect(timed(sheet)).toBeLessThan(2_000);
    }
  }, 30_000);
});
