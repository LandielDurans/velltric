import { describe, expect, it } from "vitest";

import type { UrlParser, UrlParts } from "../../workspace/index.js";
import {
  blueprintLimits,
  parseBlueprint,
  stateProperties,
} from "./blueprint.js";
import type { AccessibleNode } from "./derive-accessibility.js";
import {
  type BlueprintSource,
  deriveBlueprint,
  type StyledElement,
} from "./derive-blueprint.js";
import type { StatesCapture } from "./derive-states.js";
import type { DomNode } from "./sanitize.js";

/** Parses scheme://host[:port]/path[?query][#fragment], enough for these tests. */
const parser: UrlParser = {
  parse(text: string): UrlParts | undefined {
    const match =
      /^([a-z]+):\/\/([^/:?#@]+)(?::(\d+))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(
        text,
      );
    if (match === null) return undefined;
    const scheme = (match[1] ?? "").toLowerCase();
    const port = match[3] ?? "";
    return {
      scheme,
      username: "",
      password: "",
      host: (match[2] ?? "").toLowerCase(),
      port:
        (scheme === "https" && port === "443") ||
        (scheme === "http" && port === "80")
          ? ""
          : port,
      path: match[4] ?? "/",
      hasQuery: match[5] !== undefined,
      hasFragment: match[6] !== undefined,
    };
  },
};

const element = (
  name: string,
  attributes: [string, string][] = [],
  children: DomNode[] = [],
): DomNode => ({ kind: "element", name, attributes, children });
const text = (value: string): DomNode => ({ kind: "text", value });
const pageOf = (body: DomNode[]): DomNode => ({
  kind: "document",
  children: [
    { kind: "doctype" },
    element("HTML", [], [element("HEAD"), element("BODY", [], body)]),
  ],
});
const page = (...body: DomNode[]): DomNode => pageOf(body);

// A fake token shape, assembled at run time so that no source line looks like
// a credential: {"alg":"none"}.{"sub":"1"}.signature.
const fakeJwt = [
  "eyJ",
  "hbGciOiJub25lIn0",
  ".eyJ",
  "zdWIiOiIxIn0",
  ".c2lnbmF0dXJl",
].join("");

const ids = {
  blueprint: "01890000-0000-7000-a000-000000000009",
  project: "01890000-0000-7000-8000-00000000000a",
  reference: "01890000-0000-7000-b000-000000000001",
  snapshot: "01890000-0000-7000-a000-000000000001",
  evidence: "01890000-0000-7000-a000-000000000002",
};

function source(
  document: DomNode,
  overrides: Partial<BlueprintSource> = {},
): BlueprintSource {
  return {
    id: ids.blueprint,
    projectId: ids.project,
    referenceId: ids.reference,
    url: "https://app.example/docs/guide",
    viewport: { width: 1280, height: 800 },
    pageSize: { width: 1280, height: 800 },
    capturedAt: "2026-11-30T10:00:00.000Z",
    document,
    styles: [],
    css: [],
    states: {
      targets: 0,
      focusable: 0,
      truncated: false,
      hover: { changed: [], revealed: [] },
      focus: { changed: [], revealed: [] },
    },
    running: { animations: [], truncated: false },
    network: { requests: [], truncated: false },
    accessibility: [],
    limitations: [],
    snapshotId: ids.snapshot,
    evidence: [{ id: ids.evidence, kind: "dom", sha256: "a".repeat(64) }],
    producer: { name: "velltric", version: "0.1.0" },
    derivedAt: "2026-11-30T10:00:01.000Z",
    ...overrides,
  };
}

const derive = (document: DomNode, overrides: Partial<BlueprintSource> = {}) =>
  deriveBlueprint(source(document, overrides), parser);

/** The layout of a block box at the page's top left, inside no other. */
const blockLayout = {
  box: { x: 0, y: 0, width: 1280, height: 800 },
  parent: -1,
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
  backgroundImage: "none",
  opacity: "1",
  visibility: "visible",
  colorScheme: "normal",
  transitionProperty: "all",
  transitionDuration: "0s",
  transitionTimingFunction: "ease",
  transitionDelay: "0s",
  animationName: "none",
  animationDuration: "0s",
  animationTimingFunction: "ease",
  animationDelay: "0s",
  animationIterationCount: "1",
  animationDirection: "normal",
  animationFillMode: "none",
  animationPlayState: "running",
  classes: "",
  ownText: false,
};

/**
 * Computed styles of a block box; the border color defaults to the text
 * color, as in CSS.
 */
const styled = (
  name: string,
  values: Partial<StyledElement> = {},
): StyledElement => ({
  name,
  color: "rgb(0, 0, 0)",
  backgroundColor: "rgba(0, 0, 0, 0)",
  fontFamily: "Inter, sans-serif",
  fontSize: "16px",
  fontWeight: "400",
  lineHeight: "normal",
  ...blockLayout,
  ...values,
  borderColor: values.borderColor ?? values.color ?? "rgb(0, 0, 0)",
});

describe("deriveBlueprint structure", () => {
  it("reads the title, language, headings and landmarks of the main document", () => {
    const blueprint = derive({
      kind: "document",
      children: [
        element(
          "HTML",
          [["LANG", "pt-BR"]],
          [
            element(
              "HEAD",
              [],
              [element("TITLE", [], [text("  Guia \n do  app ")])],
            ),
            element(
              "BODY",
              [],
              [
                element("HEADER", [["role", " Banner "]]),
                element("NAV"),
                element(
                  "MAIN",
                  [],
                  [
                    element(
                      "H1",
                      [],
                      [
                        text("Bem "),
                        element("EM", [], [text("vindo")]),
                        element("SCRIPT", [], [text("var x = 1")]),
                      ],
                    ),
                    element(
                      "SECTION",
                      [["role", "region"]],
                      [
                        element("H2", [], [text("Instalação")]),
                        element("H6", [], []),
                      ],
                    ),
                    element("DIV", [["role", "search"]]),
                    element("DIV", [["role", "button"]]),
                  ],
                ),
                element("ASIDE"),
                element("ARTICLE"),
                element("FOOTER"),
              ],
            ),
          ],
        ),
      ],
    });

    expect(blueprint.target.title).toBe("Guia do app");
    expect(blueprint.target.language).toBe("pt-BR");
    expect(blueprint.structure.headings).toStrictEqual([
      { level: 1, text: "Bem vindo" },
      { level: 2, text: "Instalação" },
      { level: 6, text: "" },
    ]);
    expect(blueprint.structure.landmarks).toStrictEqual({
      elements: {
        header: 1,
        nav: 1,
        main: 1,
        aside: 1,
        footer: 1,
        form: 0,
        section: 1,
        article: 1,
      },
      roles: {
        banner: 1,
        navigation: 0,
        main: 0,
        complementary: 0,
        contentinfo: 0,
        form: 0,
        region: 1,
        search: 1,
      },
    });
  });

  it("classifies links against the page's origin and lists same-origin paths once", () => {
    const blueprint = derive(
      page(
        element("A", [["href", "/pricing?plan=pro#top"]]),
        element("A", [["href", "setup"]]),
        element("A", [["href", "../api/./v1/"]]),
        element("A", [["href", "https://APP.example:443/pricing"]]),
        element("A", [["href", "//app.example/blog"]]),
        element("A", [["href", "https:faq"]]),
        element("A", [["href", "\\\\other.example\\x"]]),
        element("A", [["href", "#section"]]),
        element("A", [["href", "https://other.example/"]]),
        element("A", [["href", "http://app.example/"]]),
        element("A", [["href", "mailto:ana@example.com"]]),
        element("A", [["href", " javascript:alert(1)"]]),
        element("A", [["href", "data:text/html,x"]]),
        element("AREA", [["href", "/map"]]),
        element("A", [["name", "anchor"]]),
        element("LINK", [["href", "/style.css"]]),
      ),
    );

    expect(blueprint.structure.links).toStrictEqual({
      total: 14,
      sameOrigin: 8,
      otherOrigin: 3,
      nonHttp: 3,
      sameOriginPaths: [
        "/pricing",
        "/docs/setup",
        "/api/v1/",
        "/blog",
        "/docs/faq",
        "/docs/guide",
        "/map",
      ],
    });
  });

  it("resolves relative links against a base, on whatever origin it has", () => {
    const local = derive(
      page(
        element("BASE", [["href", "/shop/"]]),
        element("BASE", [["href", "https://other.example/"]]),
        element("A", [["href", "cart"]]),
      ),
    );
    const foreign = derive(
      page(
        element("BASE", [["href", "https://other.example/x/"]]),
        element("A", [["href", "cart"]]),
        element("A", [["href", "https://app.example/home"]]),
      ),
    );
    const notHttp = derive(
      page(
        element("BASE", [["href", "javascript:void(0)"]]),
        element("A", [["href", "cart"]]),
      ),
    );

    expect(local.structure.links.sameOriginPaths).toStrictEqual(["/shop/cart"]);
    expect(foreign.structure.links).toMatchObject({
      sameOrigin: 1,
      otherOrigin: 1,
      sameOriginPaths: ["/home"],
    });
    const before = derive(
      page(
        element("A", [["href", "first"]]),
        element("BASE", [["href", "https://other.example/"]]),
        element("A", [["href", "second"]]),
      ),
    );

    // Browsers ignore a base that carries code, and apply the first base to
    // every link, even one before it.
    expect(notHttp.structure.links).toMatchObject({
      sameOrigin: 1,
      otherOrigin: 0,
      sameOriginPaths: ["/docs/cart"],
    });
    expect(before.structure.links).toMatchObject({
      sameOrigin: 0,
      otherOrigin: 2,
    });
  });

  it("matches the page's own host even when it looks like a token", () => {
    const blueprint = derive(
      page(
        element("A", [["href", "/b"]]),
        element("A", [
          ["href", "https://0123456789abcdef0123456789abcdef.example/c"],
        ]),
      ),
      { url: "https://0123456789abcdef0123456789abcdef.example/a" },
    );

    expect(blueprint.target.url).toBe("https://[redacted].example/a");
    expect(blueprint.structure.links).toMatchObject({
      sameOrigin: 2,
      otherOrigin: 0,
      sameOriginPaths: ["/b", "/c"],
    });
  });

  it("reads HTML inside an SVG foreignObject as HTML again", () => {
    const blueprint = derive(
      page(
        element(
          "svg",
          [],
          [
            element(
              "foreignObject",
              [],
              [
                element("H2", [], [text("Inside")]),
                element("A", [["href", "/inside"]]),
              ],
            ),
          ],
        ),
      ),
    );

    expect(blueprint.structure.headings).toStrictEqual([
      { level: 2, text: "Inside" },
    ]);
    expect(blueprint.structure.links.sameOriginPaths).toStrictEqual([
      "/inside",
    ]);
  });

  it("counts images, forms, fields by type and buttons, never their names or values", () => {
    const blueprint = derive(
      page(
        element("IMG", [
          ["src", "/a.png"],
          ["alt", ""],
        ]),
        element("IMG", [["src", "/b.png"]]),
        element(
          "FORM",
          [["action", "/login"]],
          [
            element("INPUT", [
              ["name", "user"],
              ["value", "ana"],
            ]),
            element("INPUT", [
              ["type", "PASSWORD"],
              ["value", "s3cret"],
            ]),
            element("INPUT", [
              ["type", "hidden"],
              ["value", "csrf"],
            ]),
            element("INPUT", [["type", " email "]]),
            element("INPUT", [["type", "select"]]),
            element("INPUT", [["type", "submit"]]),
            element("INPUT", [["type", "image"]]),
            element("SELECT", [], [element("OPTION", [["value", "1"]])]),
            element("TEXTAREA", [], [text("draft")]),
            element("BUTTON", [], [text("Entrar")]),
          ],
        ),
      ),
    );

    expect(blueprint.structure.images).toStrictEqual({
      total: 2,
      withoutAlt: 1,
    });
    expect(blueprint.structure.forms.total).toBe(1);
    expect(blueprint.structure.forms.buttons).toBe(3);
    expect(blueprint.structure.forms.fields).toMatchObject({
      text: 3,
      password: 1,
      hidden: 1,
      email: 0,
      select: 1,
      textarea: 1,
    });
    const serialized = JSON.stringify(blueprint);
    for (const secret of ["user", "ana", "s3cret", "csrf", "draft", "/login"]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("ignores names inside SVG and MathML, and text inside scripts, styles and text areas", () => {
    const blueprint = derive(
      page(
        element(
          "svg",
          [],
          [
            element("title", [], [text("Icon")]),
            element("a", [["href", "/svg-link"]]),
            element("H1", [], [text("Not HTML")]),
          ],
        ),
        element("MATH", [], [element("H2", [], [text("Nor this")])]),
        element(
          "H1",
          [],
          [
            element("STYLE", [], [text("h1{}")]),
            element("NOSCRIPT", [], [text("enable js")]),
            text("Shown"),
          ],
        ),
        element("SCRIPT", [], [element("H2", [], [text("hidden")])]),
      ),
    );

    expect(blueprint.target.title).toBe("");
    expect(blueprint.structure.links.total).toBe(0);
    expect(blueprint.structure.headings).toStrictEqual([
      { level: 1, text: "Shown" },
    ]);
  });
});

describe("deriveBlueprint sanitization", () => {
  it("redacts secrets in every text and removes credentials and queries from URLs", () => {
    const blueprint = derive(
      {
        kind: "document",
        children: [
          element(
            "HTML",
            [["lang", "ana@example.com"]],
            [
              element(
                "HEAD",
                [],
                [element("TITLE", [], [text(`Token ${fakeJwt}`)])],
              ),
              element(
                "BODY",
                [],
                [
                  element("H1", [], [text("Write to ana.silva@example.com")]),
                  element("A", [
                    [
                      "href",
                      "https://user:pw@app.example/reset/0123456789abcdef0123456789abcdef?token=x",
                    ],
                  ]),
                ],
              ),
            ],
          ),
        ],
      },
      {
        url: "https://app.example/docs/guide",
        styles: [styled("BODY", { fontFamily: `"${fakeJwt}", serif` })],
      },
    );
    const serialized = JSON.stringify(blueprint);

    expect(blueprint.target.title).toBe("Token [redacted]");
    expect(blueprint.target.language).toBe("[redacted]");
    expect(blueprint.structure.headings[0]?.text).toBe("Write to [redacted]");
    expect(blueprint.structure.links.sameOriginPaths).toStrictEqual([
      "/reset/[redacted]",
    ]);
    expect(blueprint.style.fontFamilies[0]?.value).toBe('"[redacted]", serif');
    for (const secret of [
      fakeJwt,
      "ana",
      "user:pw",
      "token=x",
      "0123456789abcdef",
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("redacts a secret that padding would push past what is read", () => {
    // A 39-character run mixing digits and both cases, as redaction
    // recognizes; built at run time so that no line looks like a credential.
    const run = "Ab1".repeat(13);
    const padded = `${" ".repeat(1190)}Title ${run}`;
    const blueprint = derive(
      {
        kind: "document",
        children: [
          element(
            "HTML",
            [],
            [
              element("HEAD", [], [element("TITLE", [], [text(padded)])]),
              element("BODY", [], [element("H1", [], [text(padded)])]),
            ],
          ),
        ],
      },
      { styles: [styled("BODY", { fontFamily: `"${padded}"` })] },
    );

    expect(blueprint.target.title).toBe("Title [redacted]");
    expect(blueprint.structure.headings[0]?.text).toBe("Title [redacted]");
    expect(blueprint.style.fontFamilies[0]?.value).toBe('" Title [redacted]"');
    expect(JSON.stringify(blueprint)).not.toContain("Ab1Ab1");
  });

  it("separates words at line breaks and block elements, as a reader sees them", () => {
    const blueprint = derive(
      page(
        element(
          "H1",
          [],
          [
            text("Design the"),
            element("BR"),
            element("SPAN", [], [text("visible.")]),
            element("br"),
            element("EM", [], [text("Understand the")]),
            element("BR"),
            element("EM", [], [text("invisible.")]),
          ],
        ),
        element(
          "H2",
          [],
          [
            element("DIV", [], [text("one")]),
            element("P", [], [text("two")]),
            text("three"),
            element("LI", [], [text("four")]),
            element("HR"),
            text("five"),
          ],
        ),
        element(
          "H3",
          [],
          [
            text("in"),
            element("SPAN", [], [text("line")]),
            element("STRONG", [], [text("d")]),
            element("A", [["href", "/x"]], [text("!")]),
          ],
        ),
        // A hidden block separates nothing, and adds no text.
        element(
          "H4",
          [],
          [
            text("a"),
            element("TEMPLATE", [], [element("DIV", [], [text("x")])]),
            text("b"),
          ],
        ),
      ),
    );

    expect(
      blueprint.structure.headings.map((heading) => heading.text),
    ).toStrictEqual([
      "Design the visible. Understand the invisible.",
      "one two three four five",
      "inlined!",
      "ab",
    ]);
  });

  it("separates words of the title at line breaks", () => {
    const blueprint = derive({
      kind: "document",
      children: [
        element(
          "HTML",
          [],
          [
            element(
              "HEAD",
              [],
              [
                element(
                  "TITLE",
                  [],
                  [text("Shop"), element("BR"), text("front")],
                ),
              ],
            ),
            element("BODY"),
          ],
        ),
      ],
    });

    expect(blueprint.target.title).toBe("Shop front");
  });

  it("separates the words of a heading nested in another", () => {
    const blueprint = derive(
      page(
        element(
          "H1",
          [],
          [text("Title"), element("H2", [], [text("Sub")]), text("tail")],
        ),
      ),
    );

    expect(
      blueprint.structure.headings.map((heading) => heading.text),
    ).toStrictEqual(["Title Sub tail", "Sub"]);
  });

  it("leaves control characters out of texts", () => {
    const control = String.fromCharCode(1, 27, 127, 155);
    const blueprint = derive(page(element("H1", [], [text(`a${control}b`)])));

    expect(blueprint.structure.headings[0]?.text).toBe("ab");
  });

  it("strips the query and credentials of the page URL", () => {
    const blueprint = derive(page(), {
      url: "https://app.example/docs?session=abc",
    });

    expect(blueprint.target.url).toBe("https://app.example/docs");
  });
});

describe("deriveBlueprint limits", () => {
  it("lists at most 200 headings and records the truncation", () => {
    const headings = Array.from({ length: 250 }, (_, index) =>
      element("H2", [], [text(`Heading ${String(index)}`)]),
    );
    const blueprint = derive(page(...headings));

    expect(blueprint.structure.headings).toHaveLength(blueprintLimits.headings);
    expect(blueprint.structure.headings.at(-1)?.text).toBe("Heading 199");
    expect(blueprint.limitations).toContain("headings_truncated");
  });

  it("lists at most 100 distinct same-origin paths and records the truncation", () => {
    const links = Array.from({ length: 150 }, (_, index) =>
      element("A", [["href", `/page-${String(index)}`]]),
    );
    const repeated = Array.from({ length: 150 }, () =>
      element("A", [["href", "/same"]]),
    );

    const many = derive(page(...links));
    const few = derive(page(...repeated));

    expect(many.structure.links.sameOriginPaths).toHaveLength(100);
    expect(many.structure.links.sameOrigin).toBe(150);
    expect(many.limitations).toContain("links_truncated");
    expect(few.structure.links.sameOriginPaths).toStrictEqual(["/same"]);
    expect(few.limitations).not.toContain("links_truncated");
  });

  it("cuts long texts without splitting a surrogate pair", () => {
    const long = `${"ab ".repeat(66)}a😀tail`;
    const blueprint = derive(
      page(
        element("H1", [], [text(long)]),
        element("H2", [], [text("x ".repeat(100_000))]),
        element("A", [["href", `/${"p".repeat(2000)}`]]),
      ),
    );

    expect(blueprint.structure.headings[0]?.text).toBe(`${"ab ".repeat(66)}a`);
    expect(blueprint.structure.headings[1]?.text.length).toBeLessThanOrEqual(
      blueprintLimits.headingLength,
    );
    expect(blueprint.structure.links.sameOriginPaths[0]).toHaveLength(
      blueprintLimits.linkPathLength,
    );
  });
});

describe("deriveBlueprint styles", () => {
  it("counts colors, fonts, sizes and weights by element, most used first", () => {
    const blueprint = derive(page(), {
      styles: [
        styled("BODY", {
          color: "rgb(17, 17, 17)",
          backgroundColor: "rgb(255, 255, 255)",
          borderColor: "rgb(17, 17, 17)",
        }),
        styled("H1", {
          color: "rgb(17, 17, 17)",
          fontSize: "32px",
          fontWeight: "700",
          borderColor: "rgb(200, 0, 0)",
        }),
        styled("P", {
          color: "rgb(17, 17, 17)",
          backgroundColor: "transparent",
        }),
        styled("A", {
          color: "rgb(0, 0, 238)",
          fontFamily: "Georgia, serif",
          borderColor: "rgba(0, 0, 0, 0)",
        }),
        styled("a", { color: "rgb(1, 2, 3)" }),
        styled("BUTTON", { fontSize: "14px" }),
        styled("BUTTON", { fontSize: "99px" }),
      ],
    });

    expect(blueprint.style.colors).toStrictEqual([
      { value: "rgb(17, 17, 17)", elements: 3 },
      { value: "rgb(0, 0, 0)", elements: 2 },
      { value: "rgb(0, 0, 238)", elements: 1 },
      { value: "rgb(1, 2, 3)", elements: 1 },
      { value: "rgb(200, 0, 0)", elements: 1 },
      { value: "rgb(255, 255, 255)", elements: 1 },
    ]);
    expect(blueprint.style.fontFamilies).toStrictEqual([
      { value: "Inter, sans-serif", elements: 6 },
      { value: "Georgia, serif", elements: 1 },
    ]);
    expect(blueprint.style.fontSizes[0]).toStrictEqual({
      value: "16px",
      elements: 4,
    });
    expect(blueprint.style.fontWeights).toStrictEqual([
      { value: "400", elements: 6 },
      { value: "700", elements: 1 },
    ]);
    expect(
      blueprint.style.samples.map((sample) => sample.element),
    ).toStrictEqual(["body", "h1", "a", "button"]);
    expect(blueprint.style.samples[2]?.color).toBe("rgb(0, 0, 238)");
    expect(blueprint.style.samples[3]?.fontSize).toBe("14px");
  });

  it("takes samples from lowercase names in an XHTML document", () => {
    const blueprint = derive(page(), {
      styles: [styled("body"), styled("h1", { fontSize: "32px" })],
    });

    expect(
      blueprint.style.samples.map((sample) => sample.element),
    ).toStrictEqual(["body", "h1"]);
  });

  it("keeps the most used values of each list and counts at most 50 000 elements", () => {
    const colors = Array.from({ length: 30 }, (_, index) =>
      styled("DIV", { color: `rgb(${String(index)}, 0, 0)` }),
    );
    const many = Array.from(
      { length: blueprintLimits.styledElements + 1 },
      () => styled("DIV"),
    );

    expect(derive(page(), { styles: colors }).style.colors).toHaveLength(
      blueprintLimits.colors,
    );
    const truncated = derive(page(), { styles: many });
    expect(truncated.style.fontSizes[0]?.elements).toBe(
      blueprintLimits.styledElements,
    );
    // The layout and tokens are derived from the same elements, so they are
    // cut too.
    expect(truncated.limitations).toContain("styles_truncated");
    expect(truncated.limitations).toContain("layout_truncated");
    expect(truncated.limitations).toContain("tokens_truncated");
    expect(truncated.tokens.typography[0]?.elements).toBe(
      blueprintLimits.styledElements,
    );
    expect(truncated.layout.display.block).toBe(blueprintLimits.styledElements);
  });
});

describe("deriveBlueprint layout", () => {
  it("derives the layout of the rendered elements, the page and the style sheets", () => {
    const blueprint = derive(page(), {
      viewport: { width: 390, height: 844 },
      pageSize: { width: 412, height: 2000 },
      styles: [
        styled("BODY", { box: { x: 0, y: 0, width: 412, height: 2000 } }),
        styled("HEADER", {
          box: { x: 0, y: 0, width: 412, height: 60 },
          parent: 0,
          display: "flex",
          position: "sticky",
          justifyContent: "space-between",
          paddingLeft: "16px",
          paddingRight: "16px",
        }),
        styled("A", { parent: 1, display: "inline" }),
        styled("MAIN", {
          box: { x: 0, y: 60, width: 412, height: 1900 },
          parent: 0,
          marginTop: "16px",
        }),
      ],
      css: [{ text: "@media (max-width: 767px) { header { padding: 8px } }" }],
    });

    expect(blueprint.layout).toStrictEqual({
      page: { width: 412, height: 2000, horizontalOverflow: true },
      regions: [
        {
          element: "header",
          box: { x: 0, y: 0, width: 412, height: 60 },
          display: "flex",
          position: "sticky",
        },
        {
          element: "main",
          box: { x: 0, y: 60, width: 412, height: 1900 },
          display: "block",
          position: "static",
        },
      ],
      display: {
        block: 2,
        inline: 1,
        "inline-block": 0,
        flex: 1,
        "inline-flex": 0,
        grid: 0,
        "inline-grid": 0,
        table: 0,
        other: 0,
      },
      positioned: { relative: 0, absolute: 0, fixed: 0, sticky: 1 },
      containers: [
        {
          element: "header",
          box: { x: 0, y: 0, width: 412, height: 60 },
          display: "flex",
          direction: "row",
          wrap: "nowrap",
          columns: null,
          rows: null,
          rowGap: "normal",
          columnGap: "normal",
          justifyContent: "space-between",
          alignItems: "normal",
          children: 1,
        },
      ],
      spacing: {
        margin: [{ value: "16px", uses: 1 }],
        padding: [{ value: "16px", uses: 2 }],
        gap: [],
      },
      breakpoints: [{ feature: "max-width", width: "767px", conditions: 1 }],
    });
    expect(blueprint.limitations).toStrictEqual([]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("sanitizes and bounds the names and values it takes from the page", () => {
    const blueprint = derive(page(), {
      styles: [
        styled("X-0123456789ABCDEF0123456789ABCDEF", {
          display: "grid",
          justifyContent: `  ${"x ".repeat(300)}`,
          rowGap: `${fakeJwt}px`,
        }),
        styled("SECTION", { position: `\n sticky \t` }),
        // A foreign name, as the page wrote it: redacted before lowercasing.
        styled(`x-${fakeJwt}`, { display: "flex" }),
      ],
    });
    const container = blueprint.layout.containers[0];
    expect(blueprint.layout.containers[1]?.element).toBe("x-[redacted]");

    expect(container?.element).toContain("[redacted]");
    expect(container?.rowGap).toBe("[redacted]");
    expect(container?.justifyContent.length).toBeLessThanOrEqual(
      blueprintLimits.styleValueLength,
    );
    expect(blueprint.layout.regions[0]?.position).toBe("sticky");
    expect(JSON.stringify(blueprint)).not.toContain("0123456789abcdef");
    expect(JSON.stringify(blueprint).toLowerCase()).not.toContain("eyj");
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("records layout_truncated when a list of the layout is cut", () => {
    const sections = Array.from({ length: blueprintLimits.regions + 1 }, () =>
      styled("SECTION"),
    );

    expect(derive(page(), { styles: sections }).limitations).toStrictEqual([
      "layout_truncated",
    ]);
    expect(
      derive(page(), { styles: sections.slice(1) }).limitations,
    ).toStrictEqual([]);
  });

  it("has no breakpoints without style sheets to read", () => {
    expect(derive(page()).layout.breakpoints).toStrictEqual([]);
  });
});

describe("deriveBlueprint tokens", () => {
  it("derives the tokens of the rendered elements and the style sheets", () => {
    const blueprint = derive(page(), {
      styles: [
        styled("BODY", { backgroundColor: "rgb(255, 255, 255)" }),
        styled("H1", {
          fontSize: "32px",
          fontWeight: "700",
          letterSpacing: "-0.5px",
          marginBottom: "24px",
        }),
        styled("BUTTON", {
          color: "rgb(255, 255, 255)",
          backgroundColor: "rgb(37, 99, 235)",
          borderColor: "rgb(29, 78, 216)",
          borderTopWidth: "1px",
          borderRightWidth: "1px",
          borderBottomWidth: "1px",
          borderLeftWidth: "1px",
          borderTopLeftRadius: "6px",
          borderTopRightRadius: "6px",
          borderBottomRightRadius: "6px",
          borderBottomLeftRadius: "6px",
          boxShadow: "rgba(0, 0, 0, 0.1) 0px 1px 2px 0px",
          paddingLeft: "12px",
          paddingRight: "12px",
        }),
      ],
      css: [
        { text: ":root { --color-brand: #2563eb; --radius: 6px }" },
        {
          text: "@media (prefers-color-scheme: dark) { :root { --color-brand: #60a5fa } }",
        },
      ],
    });

    expect(blueprint.tokens).toStrictEqual({
      colors: {
        text: [
          { value: "#000000", elements: 2 },
          { value: "#ffffff", elements: 1 },
        ],
        background: [
          { value: "#2563eb", elements: 1 },
          { value: "#ffffff", elements: 1 },
        ],
        border: [{ value: "#1d4ed8", elements: 1 }],
      },
      typography: [
        {
          fontFamily: "Inter, sans-serif",
          fontSize: "16px",
          fontWeight: "400",
          lineHeight: "normal",
          letterSpacing: "normal",
          elements: 2,
          usedBy: ["body", "button"],
        },
        {
          fontFamily: "Inter, sans-serif",
          fontSize: "32px",
          fontWeight: "700",
          lineHeight: "normal",
          letterSpacing: "-0.5px",
          elements: 1,
          usedBy: ["h1"],
        },
      ],
      spacing: [
        { value: "12px", uses: 2 },
        { value: "24px", uses: 1 },
      ],
      radii: [{ value: "6px", elements: 1 }],
      borderWidths: [{ value: "1px", uses: 4 }],
      shadows: [{ value: "rgba(0, 0, 0, 0.1) 0px 1px 2px 0px", elements: 1 }],
      customProperties: [
        { name: "--color-brand", value: "#2563eb" },
        { name: "--radius", value: "6px" },
      ],
    });
    expect(blueprint.limitations).toStrictEqual([]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("sanitizes and bounds the values and names it takes from the page", () => {
    const blueprint = derive(page(), {
      styles: [
        styled("DIV", {
          boxShadow: `${fakeJwt} 0px 1px`,
          letterSpacing: `  ${"x ".repeat(300)}`,
          borderTopLeftRadius: "x".repeat(150),
          borderTopRightRadius: "y".repeat(150),
        }),
      ],
      css: [
        {
          text: `:root { --token: ${fakeJwt}; --k-0123456789ABCDEF0123456789ABCDEF: 1; --long: ${"z".repeat(500)} }`,
        },
      ],
    });
    const { tokens } = blueprint;

    expect(tokens.shadows[0]?.value).toBe("[redacted] 0px 1px");
    expect(tokens.typography[0]?.letterSpacing.length).toBeLessThanOrEqual(
      blueprintLimits.styleValueLength,
    );
    expect(tokens.radii[0]?.value).toHaveLength(
      blueprintLimits.styleValueLength,
    );
    expect(tokens.customProperties).toStrictEqual([
      { name: "--token", value: "[redacted]" },
      { name: "--long", value: "z".repeat(blueprintLimits.styleValueLength) },
    ]);
    expect(JSON.stringify(blueprint).toLowerCase()).not.toContain("eyj");
    expect(JSON.stringify(blueprint)).not.toContain("0123456789ABCDEF");
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("reads custom properties only from sheets that apply on screen whatever the page's state, and breakpoints from every sheet", () => {
    const sheet = (name: string, media?: string) => ({
      text: `:root { --${name}: 1 } @media (min-width: 600px) { a { b: c } }`,
      ...(media === undefined ? {} : { media }),
    });
    const blueprint = derive(page(), {
      css: [
        sheet("none"),
        sheet("empty", ""),
        sheet("all", " ALL "),
        sheet("screen", "screen"),
        sheet("list", "print, screen"),
        sheet("print", "print"),
        sheet("dark", "(prefers-color-scheme: dark)"),
        sheet("wide", "screen and (min-width: 1px)"),
        sheet("disabled", "not all"),
        sheet("comma", ","),
        sheet("listed", "print,, all"),
        sheet("only", " ONLY  screen"),
        sheet("onlyPrint", "only print"),
      ],
    });

    expect(
      blueprint.tokens.customProperties.map((property) => property.name),
    ).toStrictEqual([
      "--none",
      "--empty",
      "--all",
      "--screen",
      "--list",
      "--listed",
      "--only",
    ]);
    expect(blueprint.layout.breakpoints).toStrictEqual([
      { feature: "min-width", width: "600px", conditions: 13 },
    ]);
  });

  it("records tokens_truncated when a list of the tokens is cut or the style sheets are unread", () => {
    const shadows = Array.from(
      { length: blueprintLimits.shadows + 1 },
      (_, index) => styled("DIV", { boxShadow: `${String(index)}px 0px red` }),
    );

    expect(derive(page(), { styles: shadows }).limitations).toStrictEqual([
      "tokens_truncated",
    ]);
    expect(
      derive(page(), { styles: shadows.slice(1) }).limitations,
    ).toStrictEqual([]);
    expect(derive(page(), { css: undefined }).limitations).toStrictEqual([
      "layout_truncated",
      "tokens_truncated",
    ]);
  });
});

describe("deriveBlueprint accessibility", () => {
  const node = (role: string, styledAt = -1): AccessibleNode => ({
    role,
    name: "contents",
    level: role === "heading" ? 1 : null,
    element: "DIV",
    styled: styledAt,
  });

  it("derives it from the accessibility tree and the styled elements", () => {
    const blueprint = derive(page(), {
      styles: [
        styled("BODY", { backgroundColor: "rgb(255, 255, 255)" }),
        styled("BUTTON", {
          parent: 0,
          box: { x: 8, y: 8, width: 20, height: 20 },
          color: "rgb(150, 150, 150)",
          ownText: true,
        }),
      ],
      accessibility: [node("main"), node("button", 1), node("heading")],
    });

    expect(blueprint.accessibility?.roles).toMatchObject({
      main: 1,
      button: 1,
      heading: 1,
    });
    expect(blueprint.accessibility?.contrast.below.normal).toBe(1);
    expect(blueprint.accessibility?.targets.small.button).toBe(1);
    expect(blueprint.limitations).toStrictEqual([]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("reads the canvas from the page's first color-scheme meta element", () => {
    const meta = (name: string, content: string) =>
      element("META", [
        ["NAME", name],
        ["content", content],
      ]);
    const pageWith = (...head: DomNode[]): DomNode => ({
      kind: "document",
      children: [element("HTML", [], [element("HEAD", [], head)])],
    });
    const contrastOf = (document: DomNode) =>
      derive(document, {
        styles: [
          styled("HTML", { color: "rgb(255, 255, 255)", ownText: true }),
        ],
        accessibility: [],
      }).accessibility?.contrast;

    expect(
      contrastOf(
        pageWith(meta("Color-Scheme", "dark"), meta("color-scheme", "light")),
      ),
    ).toMatchObject({ checked: 0, unknown: 1 });
    expect(
      contrastOf(
        pageWith(meta("color-scheme", "light"), meta("color-scheme", "dark")),
      ),
    ).toMatchObject({ checked: 1, unknown: 0 });
    expect(contrastOf(pageWith(meta("theme-color", "dark")))).toMatchObject({
      checked: 1,
      unknown: 0,
    });
    expect(
      contrastOf(
        pageWith(
          element("svg", [], [meta("color-scheme", "dark")]),
          element("META", [["name", "color-scheme"]]),
        ),
      ),
    ).toMatchObject({ checked: 1, unknown: 0 });
  });

  it("records accessibility_not_captured when the tree was not read", () => {
    const blueprint = derive(page(), { accessibility: undefined });

    expect(blueprint.accessibility).toBeNull();
    expect(blueprint.limitations).toStrictEqual(["accessibility_not_captured"]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("records accessibility_truncated when nodes or styled elements are cut", () => {
    const nodes = Array.from(
      { length: blueprintLimits.accessibleNodes + 1 },
      () => node("link"),
    );
    const styles = Array.from(
      { length: blueprintLimits.styledElements + 1 },
      () => styled("DIV"),
    );

    expect(derive(page(), { accessibility: nodes }).limitations).toStrictEqual([
      "accessibility_truncated",
    ]);
    expect(
      derive(page(), { accessibility: nodes.slice(1) }).limitations,
    ).toStrictEqual([]);
    expect(derive(page(), { styles }).limitations).toStrictEqual([
      "accessibility_truncated",
      "components_truncated",
      "layout_truncated",
      "motion_truncated",
      "states_truncated",
      "styles_truncated",
      "tokens_truncated",
    ]);
    expect(
      derive(page(), { styles, accessibility: undefined }).limitations,
    ).toStrictEqual([
      "accessibility_not_captured",
      "components_truncated",
      "layout_truncated",
      "motion_truncated",
      "states_truncated",
      "styles_truncated",
      "tokens_truncated",
    ]);
  });

  it("cleans the element names it lists", () => {
    const blueprint = derive(page(), {
      accessibility: [
        { ...node("button"), name: null, element: `X-${fakeJwt}` },
      ],
    });

    expect(JSON.stringify(blueprint)).not.toContain(fakeJwt);
    expect(blueprint.accessibility?.names.examples[0]?.element).toContain(
      "[redacted",
    );
  });
});

describe("deriveBlueprint components", () => {
  /** Three cards in a grid, each with a heading and a link. */
  const cards = (classes: (index: number) => string) => [
    styled("BODY"),
    styled("MAIN", { parent: 0, display: "grid" }),
    ...[0, 1, 2].flatMap((index) => {
      const at = 2 + 3 * index;
      return [
        styled("ARTICLE", {
          parent: 1,
          box: { x: 400 * index, y: 0, width: 380, height: 200 },
          backgroundColor: "rgb(250, 250, 250)",
          classes: classes(index),
        }),
        styled("H3", { parent: at }),
        styled("A", { parent: at }),
      ];
    }),
  ];

  it("derives them from the styled elements, their classes and roles", () => {
    const blueprint = derive(page(), {
      styles: cards((index) => `card user-4821${String(index)}`),
      accessibility: [2, 5, 8].map((styledAt): AccessibleNode => ({
        role: "region",
        name: "contents",
        level: null,
        element: "ARTICLE",
        styled: styledAt,
      })),
    });

    expect(blueprint.components.found).toBe(1);
    expect(blueprint.components.items[0]).toMatchObject({
      id: "component-1",
      element: "article",
      role: "region",
      outline: "article > (h3, a)",
      classes: ["card"],
      instances: 3,
      parents: { total: 1, grid: 1, flex: 0, other: 0 },
      styles: { backgroundColor: "#fafafa" },
    });
    expect(blueprint.limitations).toStrictEqual([]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("keeps no class name that carries a secret", () => {
    const blueprint = derive(page(), {
      styles: cards(() => `card x-${fakeJwt}`),
    });

    expect(blueprint.components.items[0]?.classes).toStrictEqual(["card"]);
    expect(JSON.stringify(blueprint)).not.toContain(fakeJwt.slice(0, 20));
  });

  it("records components_truncated when more qualify than are listed", () => {
    // Groups of three `x-n > b`, each group a component of its own.
    const styles = [styled("BODY")];
    for (let group = 0; group <= blueprintLimits.components; group += 1) {
      const holder = styles.length;
      styles.push(styled("DIV", { parent: 0 }));
      for (let instance = 0; instance < 3; instance += 1) {
        const root = styles.length;
        styles.push(
          styled(`X-${String(group)}`, { parent: holder }),
          styled("B", { parent: root }),
        );
      }
    }
    const blueprint = derive(page(), { styles });

    expect(blueprint.components.found).toBe(blueprintLimits.components + 1);
    expect(blueprint.limitations).toStrictEqual(["components_truncated"]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });
});

describe("deriveBlueprint states", () => {
  const cards = [
    styled("BODY"),
    styled("MAIN", { parent: 0, display: "grid" }),
    ...[0, 1, 2].flatMap((index) => {
      const at = 2 + 2 * index;
      return [
        styled("ARTICLE", {
          parent: 1,
          box: { x: 400 * index, y: 0, width: 380, height: 200 },
        }),
        styled("A", {
          parent: at,
          box: { x: 400 * index, y: 8, width: 80, height: 20 },
        }),
      ];
    }),
  ];
  const values = (shadow: string, color = "rgb(0, 0, 0)") =>
    stateProperties.map((property) =>
      property === "box-shadow" ? shadow : property === "color" ? color : "0px",
    );
  const states = (changed: StatesCapture["hover"]["changed"]) => ({
    targets: 3,
    focusable: 3,
    truncated: false,
    hover: { changed, revealed: [] },
    focus: { changed: [], revealed: [] },
  });

  it("links a group to the component whose instance roots it holds, and gives its role", () => {
    const blueprint = derive(page(), {
      styles: cards,
      accessibility: [3, 5, 7].map((styledAt): AccessibleNode => ({
        role: "link",
        name: "contents",
        level: null,
        element: "A",
        styled: styledAt,
      })),
      states: states([
        ...[2, 4, 6].map((styledAt) => ({
          styled: styledAt,
          before: values("none"),
          after: values("rgb(0, 0, 0) 0px 2px 4px 0px"),
        })),
        ...[3, 5, 7].map((styledAt) => ({
          styled: styledAt,
          before: values("none"),
          after: values("none", "rgb(255, 0, 0)"),
        })),
      ]),
    });

    expect(blueprint.components.items[0]?.id).toBe("component-1");
    expect(
      blueprint.states?.hover.groups.map((group) => ({
        element: group.element,
        role: group.role,
        component: group.component,
        elements: group.elements,
      })),
    ).toStrictEqual([
      { element: "article", role: null, component: "component-1", elements: 3 },
      { element: "a", role: "link", component: null, elements: 3 },
    ]);
    expect(blueprint.limitations).toStrictEqual([]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("records states_not_captured when the states were not captured", () => {
    const blueprint = derive(page(), { styles: cards, states: undefined });

    expect(blueprint.states).toBeNull();
    expect(blueprint.limitations).toStrictEqual(["states_not_captured"]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("records states_truncated when targets were left out", () => {
    const blueprint = derive(page(), {
      styles: cards,
      states: { ...states([]), truncated: true },
    });

    expect(blueprint.states?.targets).toBe(3);
    expect(blueprint.limitations).toStrictEqual(["states_truncated"]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });
});

describe("deriveBlueprint motion", () => {
  const cards = [
    styled("BODY"),
    styled("MAIN", { parent: 0, display: "grid" }),
    ...[0, 1, 2].flatMap((index) => [
      styled("ARTICLE", {
        parent: 1,
        box: { x: 400 * index, y: 0, width: 380, height: 200 },
        animationName: "rise",
        animationDuration: "0.4s",
        animationTimingFunction: "ease-out",
        transitionProperty: "box-shadow",
        transitionDuration: "0.15s",
      }),
      styled("P", {
        parent: 2 + 2 * index,
        box: { x: 400 * index, y: 8, width: 80, height: 20 },
      }),
    ]),
  ];
  const css = [
    {
      text: "@keyframes rise{from{transform:translateY(8px)}to{transform:none}}",
    },
    { text: "@media (prefers-reduced-motion: reduce){*{animation:none}}" },
  ];

  it("derives the motion of the rendered elements, linked to their components", () => {
    const blueprint = derive(page(), {
      styles: cards,
      css,
      running: {
        animations: [2, 4, 6].map((styledAt) => ({
          type: "CSSAnimation" as const,
          styled: styledAt,
          duration: 400,
          delay: 0,
          iterations: 1,
          easing: "linear",
          direction: "normal",
          fill: "none",
          playState: "running",
        })),
        truncated: false,
      },
    });

    expect(blueprint.components.items[0]?.id).toBe("component-1");
    expect(blueprint.motion).toMatchObject({
      transitions: {
        elements: 3,
        groups: [{ element: "article", component: "component-1", elements: 3 }],
      },
      animations: {
        elements: 3,
        groups: [
          {
            element: "article",
            component: "component-1",
            elements: 3,
            animations: [{ name: "rise", duration: 400, declared: true }],
          },
        ],
      },
      keyframes: [{ name: "rise" }],
      running: { cssAnimations: 3, cssTransitions: 0, webAnimations: 0 },
      durations: [
        { milliseconds: 150, elements: 3 },
        { milliseconds: 400, elements: 3 },
      ],
      reducedMotion: { rules: 1 },
    });
    expect(blueprint.limitations).toStrictEqual([]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("records running_animations_not_captured when they were not read", () => {
    const blueprint = derive(page(), {
      styles: cards,
      css,
      running: undefined,
    });

    expect(blueprint.motion.running).toBeNull();
    expect(blueprint.limitations).toStrictEqual([
      "running_animations_not_captured",
    ]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("records motion_truncated when what was running was cut", () => {
    const blueprint = derive(page(), {
      styles: cards,
      running: { animations: [], truncated: true },
    });

    expect(blueprint.limitations).toStrictEqual(["motion_truncated"]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("knows no keyframes or reduced-motion rules when the sheets were too large", () => {
    const blueprint = derive(page(), { styles: cards, css: undefined });

    expect(blueprint.motion.keyframes).toBeNull();
    expect(blueprint.motion.reducedMotion).toBeNull();
    expect(
      blueprint.motion.animations.groups[0]?.animations[0]?.declared,
    ).toBeNull();
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });
});

describe("deriveBlueprint network", () => {
  const request = (url: string, status: number | null = 200) => ({
    url,
    type: "Script",
    outcome: status === null ? ("refused" as const) : ("finished" as const),
    status,
    protocol: "h2",
    mimeType: "text/javascript",
    bytes: 100,
    redirect: false,
  });

  it("locates requests as the page, its own origin first party, paths without query, fragment, dot segments or secrets", () => {
    const blueprint = derive(page(), {
      network: {
        requests: [
          request("https://APP.example:443/a/../app.js?token=private"),
          request(`https://cdn.example/t/${fakeJwt}.js#private`),
          request("ftp://files.example/data.js"),
          request("https://blocked.example/x.js", null),
        ],
        truncated: false,
      },
    });

    expect(blueprint.network?.requests).toBe(4);
    expect(blueprint.network?.origins).toStrictEqual([
      {
        origin: "https://app.example",
        firstParty: true,
        requests: 1,
        bytes: 100,
      },
      {
        origin: "https://cdn.example",
        firstParty: false,
        requests: 1,
        bytes: 100,
      },
    ]);
    expect(
      blueprint.network?.largest.map((resource) => resource.path),
    ).toStrictEqual(["/app.js", "/t/[redacted]"]);
    expect(JSON.stringify(blueprint)).not.toContain("private");
    expect(JSON.stringify(blueprint)).not.toContain(fakeJwt);
    expect(blueprint.limitations).toStrictEqual([]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("derives origins its check takes, token-like labels before a port included", () => {
    const token = ["a0123456789", "bcdefghijk"].join("");
    const blueprint = derive(page(), {
      url: `https://${token}.internalservices:8443/`,
      network: {
        requests: [request(`https://${token}.internalservices:8443/app.js`)],
        truncated: false,
      },
    });

    expect(blueprint.network?.origins).toStrictEqual([
      {
        origin: "https://[redacted].internalservices:8443",
        firstParty: true,
        requests: 1,
        bytes: 100,
      },
    ]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("never keeps a request's credentials, and counts its origin", () => {
    const blueprint = derive(page(), {
      network: {
        requests: [request("https://user:private@cdn.example/lib.js")],
        truncated: false,
      },
    });

    expect(blueprint.network?.origins.map((o) => o.origin)).toStrictEqual([
      "https://cdn.example",
    ]);
    expect(JSON.stringify(blueprint)).not.toContain("private");
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("takes no origin as first party when the page has none", () => {
    const blueprint = derive(page(), {
      url: "about:blank",
      network: {
        requests: [request("https://app.example/app.js")],
        truncated: false,
      },
    });

    expect(blueprint.network?.origins[0]?.firstParty).toBe(false);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("records network_not_captured when the requests were not read", () => {
    const blueprint = derive(page(), { network: undefined });

    expect(blueprint.network).toBeNull();
    expect(blueprint.limitations).toStrictEqual(["network_not_captured"]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("records network_truncated when requests were left out", () => {
    const blueprint = derive(page(), {
      network: { requests: [], truncated: true },
    });

    expect(blueprint.network?.requests).toBe(0);
    expect(blueprint.limitations).toStrictEqual(["network_truncated"]);
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });
});

describe("deriveBlueprint identity, coverage and provenance", () => {
  it("states what it covers, what it does not, and where it comes from", () => {
    const blueprint = derive(page(), {
      limitations: ["shadow_roots_not_captured", "frames_not_captured"],
    });

    expect(blueprint).toMatchObject({
      schemaVersion: 9,
      kind: "reference",
      id: ids.blueprint,
      projectId: ids.project,
      referenceId: ids.reference,
      revision: 1,
      target: {
        url: "https://app.example/docs/guide",
        viewport: { width: 1280, height: 800 },
        capturedAt: "2026-11-30T10:00:00.000Z",
        state: "default",
        section: null,
      },
      coverage: {
        pages: 1,
        viewports: [{ width: 1280, height: 800 }],
        states: ["default"],
        notCovered: [
          "other_pages",
          "other_viewports",
          "other_states",
          "interactions",
          "hidden_content",
          "frames",
          "shadow_roots",
          "canvas_content",
        ],
      },
      limitations: ["frames_not_captured", "shadow_roots_not_captured"],
      provenance: {
        snapshotId: ids.snapshot,
        evidence: [{ id: ids.evidence, kind: "dom", sha256: "a".repeat(64) }],
        producer: { name: "velltric", version: "0.1.0" },
        derivedAt: "2026-11-30T10:00:01.000Z",
      },
    });
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });
});

describe("deriveBlueprint of a section", () => {
  const card = element(
    "SECTION",
    [["class", "card"]],
    [
      element("H2", [], [text("Inside")]),
      element("A", [["href", "/inside"]], [text("in")]),
      element("IMG", [["src", "/in.png"]]),
      element("FORM", [], [element("INPUT", [["type", "email"]])]),
      element("BUTTON", [], [text("Go")]),
      element("NAV"),
    ],
  );
  const document: DomNode = {
    kind: "document",
    children: [
      { kind: "doctype" },
      element(
        "HTML",
        [["lang", "pt-BR"]],
        [
          element("HEAD", [], [element("TITLE", [], [text("The page")])]),
          element(
            "BODY",
            [],
            [
              element("H1", [], [text("Outside")]),
              element("A", [["href", "/outside"]], [text("out")]),
              element("IMG", [["src", "/out.png"]]),
              element("HEADER"),
              element("BUTTON", [], [text("Out")]),
              card,
              element("H3", [], [text("After")]),
              element("FOOTER"),
            ],
          ),
        ],
      ),
    ],
  };
  const section = {
    element: card,
    selector: "main .card",
    matches: 2,
    box: { x: 0.4, y: 900, width: 1279.5, height: 400.2 },
    ancestors: [],
  };

  it("counts the structure within the section only, and reads the title and language from the page", () => {
    const blueprint = derive(document, { section });

    expect(blueprint.target.title).toBe("The page");
    expect(blueprint.target.language).toBe("pt-BR");
    expect(blueprint.structure.headings).toStrictEqual([
      { level: 2, text: "Inside" },
    ]);
    expect(blueprint.structure.links).toMatchObject({
      total: 1,
      sameOriginPaths: ["/inside"],
    });
    expect(blueprint.structure.images).toStrictEqual({
      total: 1,
      withoutAlt: 1,
    });
    expect(blueprint.structure.forms).toMatchObject({ total: 1, buttons: 1 });
    expect(blueprint.structure.forms.fields.email).toBe(1);
    expect(blueprint.structure.landmarks.elements).toMatchObject({
      section: 1,
      nav: 1,
      header: 0,
      footer: 0,
    });
    expect(parseBlueprint(blueprint)).toBe(blueprint);
  });

  it("records the section with its box, and does not cover the rest of the page", () => {
    const blueprint = derive(document, { section });

    expect(blueprint.target.section).toStrictEqual({
      selector: "main .card",
      matches: 2,
      box: { x: 0, y: 900, width: 1280, height: 400 },
    });
    expect(blueprint.coverage.notCovered).toContain("outside_section");
    expect(derive(document).coverage.notCovered).not.toContain(
      "outside_section",
    );
    expect(derive(document).structure.headings).toHaveLength(3);
  });

  it.each([0, -1, 1.5, Number.NaN])(
    "records at least one match when the browser reports %s",
    (matches) => {
      const blueprint = derive(document, {
        section: { ...section, matches },
      });

      expect(blueprint.target.section?.matches).toBe(1);
      expect(parseBlueprint(blueprint)).toBe(blueprint);
    },
  );

  it("observes nothing of the page when the section is not in its document", () => {
    const blueprint = derive(document, {
      section: { ...section, element: element("SECTION") },
    });

    expect(blueprint.target.title).toBe("The page");
    expect(blueprint.structure.headings).toStrictEqual([]);
    expect(blueprint.structure.links.total).toBe(0);
  });

  describe("contrast", () => {
    // White text in a section with no background of its own.
    const styles = [
      styled("SECTION"),
      styled("P", { parent: 0, color: "rgb(255, 255, 255)", ownText: true }),
    ];
    const contrastOf = (ancestors: readonly StyledElement[] | undefined) =>
      derive(document, { section: { ...section, ancestors }, styles })
        .accessibility?.contrast;
    const html = styled("HTML");
    const darkBody = styled("BODY", {
      parent: 0,
      backgroundColor: "rgb(17, 17, 17)",
    });

    it("reads the background behind the section from what it is within", () => {
      expect(contrastOf([html, darkBody])).toMatchObject({
        checked: 1,
        unknown: 0,
        below: { normal: 0, large: 0 },
      });
      // A section of the root element has only the canvas behind it.
      expect(contrastOf([])).toMatchObject({
        checked: 1,
        below: { normal: 1 },
      });
    });

    it("reads the section's own background before what it is within", () => {
      expect(
        derive(document, {
          section: {
            ...section,
            ancestors: [
              html,
              styled("BODY", {
                parent: 0,
                backgroundColor: "rgb(255, 255, 255)",
              }),
            ],
          },
          styles: [
            styled("SECTION", { backgroundColor: "rgb(17, 17, 17)" }),
            styled("P", {
              parent: 0,
              color: "rgb(255, 255, 255)",
              ownText: true,
            }),
          ],
        }).accessibility?.contrast,
      ).toMatchObject({ checked: 1, below: { normal: 0 } });
    });

    it("finds a section's dark text on a dark page", () => {
      expect(
        derive(document, {
          section: { ...section, ancestors: [html, darkBody] },
          styles: [
            styled("SECTION"),
            styled("P", { parent: 0, color: "rgb(40, 40, 40)", ownText: true }),
          ],
        }).accessibility?.contrast,
      ).toMatchObject({ checked: 1, below: { normal: 1 } });
    });

    it.each([
      ["not known", undefined],
      ["faded", [html, styled("BODY", { parent: 0, opacity: "0.5" })]],
      ["SVG content", [html, darkBody, styled("svg", { parent: 1 })]],
      ["on a dark canvas", [styled("HTML", { colorScheme: "dark" })]],
    ])(
      "leaves the contrast unknown when what the section is within is %s",
      (_description, ancestors) => {
        expect(contrastOf(ancestors)).toMatchObject({ checked: 0, unknown: 1 });
      },
    );
  });

  it("finds no components in a section within SVG content", () => {
    // Three bars, each a group of a rectangle and a label.
    const styles = [
      styled("g"),
      ...[1, 4, 7].flatMap((at) => [
        styled("g", { parent: 0 }),
        styled("rect", { parent: at }),
        styled("text", { parent: at }),
      ]),
    ];
    const foundWithin = (ancestors: readonly StyledElement[]) =>
      derive(document, { section: { ...section, ancestors }, styles })
        .components.found;

    expect(foundWithin([styled("HTML"), styled("svg", { parent: 0 })])).toBe(0);
    expect(foundWithin([styled("HTML")])).toBe(1);
  });

  it("takes a section's samples from HTML names when its page has a body", () => {
    const styles = [
      styled("SECTION"),
      styled("a", { parent: 0, color: "rgb(255, 0, 0)" }),
    ];
    const samplesOf = (ancestors: readonly StyledElement[]) =>
      derive(document, {
        section: { ...section, ancestors },
        styles,
      }).style.samples.map((sample) => sample.element);

    expect(
      samplesOf([styled("HTML"), styled("BODY", { parent: 0 })]),
    ).toStrictEqual([]);
    // Without a body anywhere, every name is taken as written.
    expect(samplesOf([])).toStrictEqual(["a"]);
  });
});

describe("deriveBlueprint on hostile input", () => {
  const timed = (work: () => unknown): number => {
    const started = Date.now();
    work();
    return Date.now() - started;
  };

  it("walks a 100 000-level document without recursion", () => {
    let node: DomNode = text("deep");
    for (let depth = 0; depth < 100_000; depth += 1) {
      node = element(depth % 2 === 0 ? "H2" : "DIV", [], [node]);
    }

    const blueprint = derive(page(node));
    expect(blueprint.structure.headings).toHaveLength(blueprintLimits.headings);
    expect(blueprint.limitations).toContain("headings_truncated");
  });

  it("stays linear with many links, headings, texts and styles", () => {
    const nodes: DomNode[] = [];
    for (let index = 0; index < 100_000; index += 1) {
      nodes.push(
        element("A", [["href", `/p/${String(index)}?q=${String(index)}`]]),
        element("H3", [], [text("x".repeat(50))]),
      );
    }
    const styles = Array.from({ length: 50_000 }, (_, index) =>
      styled("DIV", { color: `rgb(${String(index % 256)}, 0, 0)` }),
    );

    expect(timed(() => derive(pageOf(nodes), { styles }))).toBeLessThan(5_000);
  });
});
