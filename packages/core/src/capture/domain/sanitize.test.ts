import { describe, expect, it } from "vitest";

import {
  type DomNode,
  encodeUtf8,
  redactSecrets,
  sanitizeCss,
  sanitizeDocument,
  sanitizeUrl,
} from "./sanitize.js";

const element = (
  name: string,
  attributes: [string, string][] = [],
  children: DomNode[] = [],
): DomNode => ({ kind: "element", name, attributes, children });
const text = (value: string): DomNode => ({ kind: "text", value });
const html = (node: DomNode) => sanitizeDocument(node).html;

describe("redactSecrets", () => {
  it.each([
    ["write to ana.silva+x@example.co.uk now", "write to [redacted] now"],
    [
      "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl",
      "Bearer [redacted]",
    ],
    ["sha 0123456789abcdef0123456789ABCDEF here", "sha [redacted] here"],
    ["key sk_live_51HxYz2AbCdEfGhIjKlMnOpQrStUvWx9 end", "key [redacted] end"],
  ])("redacts %j", (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
  });

  it.each([
    "a plain sentence with ordinary words",
    "/blog/how-to-build-a-very-long-article-title-2024",
    "abcdef0123456789abcdef0123456789abc".slice(0, 31),
    "supercalifragilisticexpialidociousword",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJ",
    // Runs without lowercase letters are kept: the rule needs all three.
    "ABCDEFGH12345678ABCDEFGH12345678",
  ])("keeps %j", (input) => {
    expect(redactSecrets(input)).toBe(input);
  });
});

describe("sanitizeUrl", () => {
  it.each([
    ["https://user:pass@a.example/p?token=x#f", "https://a.example/p"],
    ["//user@a.example/p", "//a.example/p"],
    ["/path/page?session=1", "/path/page"],
    ["page.html#section", "page.html"],
    ["relative/path", "relative/path"],
    ["javascript:alert(1)", "[redacted-url]"],
    ["  JavaScript:alert(1)", "[redacted-url]"],
    ["java\tscript:alert(1)", "[redacted-url]"],
    ["jav\nascript:alert(1)", "[redacted-url]"],
    ["\u0001javascript:alert(1)", "[redacted-url]"],
    ["vbscript:msgbox", "[redacted-url]"],
    ["data:text/html,<script>", "[redacted-url]"],
    ["DATA:image/png;base64,AAAA", "[redacted-url]"],
    ["blob:https://a.example/123", "[redacted-url]"],
    ["file:///etc/passwd", "[redacted-url]"],
    [
      "https://a.example/reset/0123456789abcdef0123456789abcdef",
      "https://a.example/reset/[redacted]",
    ],
    ["https://a.example/u/ana@example.com", "https://a.example/u/[redacted]"],
    ["https:\\\\admin:hunter2@127.0.0.1\\x", "https:\\\\127.0.0.1\\x"],
    ["\\\\admin:hunter2@intranet/x", "\\\\intranet/x"],
    ["https:user:pw@host/p", "https:host/p"],
  ])("sanitizes %j", (input, expected) => {
    expect(sanitizeUrl(input)).toBe(expected);
  });
});

describe("sanitizeCss", () => {
  it("removes comments, sanitizes url() and @import, and redacts secrets", () => {
    expect(
      sanitizeCss(
        `/* secret note */ @import "https://a.example/t.css?k=1"; a { background: url( '/bg.png?token=abc' ) } b { background: url(data:image/png;base64,AAAA) } c { content: "0123456789abcdef0123456789abcdef" } /* unterminated`,
      ),
    ).toBe(
      ` @import "https://a.example/t.css"; a { background: url("/bg.png") } b { background: url("[redacted-url]") } c { content: "[redacted]" } `,
    );
  });

  it.each([
    ["a{background:url(/x.png", "a{background:"],
    ["a{background:url('/x.png)}", "a{background:"],
    ['@import "/t.css', ""],
    ["@import url(/t.css?k=1);", '@import url("/t.css");'],
    ["a{b:URL( /x.png?k=1 )}", 'a{b:url("/x.png")}'],
  ])(
    "ends the text at an unterminated target, and handles %j",
    (input, expected) => {
      expect(sanitizeCss(input)).toBe(expected);
    },
  );

  it.each([
    [
      "an escaped url(",
      "a{b:\\75 rl(https://u:p@e.example/bg.png?token=x)}",
      'a{b:url("https://e.example/bg.png")}',
    ],
    [
      "an escaped @import",
      '@\\69mport "https://e.example/t.css?k=1";',
      '@import "https://e.example/t.css";',
    ],
    [
      "image-set strings",
      'a{b:image-set("/x.png?token=1" 1x, url(/y.png?k=2) 2x)}',
      'a{b:image-set("/x.png" 1x, url("/y.png") 2x)}',
    ],
    [
      "-webkit-image-set strings",
      "a{b:-webkit-image-set('https://e.example/i.png?t=1' 1x)}",
      'a{b:-webkit-image-set("https://e.example/i.png" 1x)}',
    ],
    [
      "strings outside image-set",
      'a::after{content:"?"}',
      'a::after{content:"?"}',
    ],
    [
      "escaped non-letters",
      ".a\\31 0 { color: red }",
      ".a\\31 0 { color: red }",
    ],
  ])("handles %s", (_description, input, expected) => {
    expect(sanitizeCss(input)).toBe(expected);
  });

  it("escapes quotes in a sanitized URL and refuses targets written with escapes", () => {
    expect(sanitizeCss('a{background:url(/a"b.png)}')).toBe(
      'a{background:url("/a\\22 b.png")}',
    );
    expect(sanitizeCss("a{background:url(/a\\3f token=x)}")).toBe(
      'a{background:url("[redacted-url]")}',
    );
  });
});

describe("sanitizeDocument", () => {
  it("rebuilds a document with doctype, lowercase HTML names and case-kept SVG names", () => {
    const document: DomNode = {
      kind: "document",
      children: [
        { kind: "doctype" },
        element(
          "HTML",
          [],
          [
            element(
              "BODY",
              [["class", "page"]],
              [
                text("Hi & <you>"),
                element(
                  "svg",
                  [["viewBox", "0 0 1 1"]],
                  [element("linearGradient", [["id", "g"]])],
                ),
                element("BR"),
              ],
            ),
          ],
        ),
      ],
    };

    expect(html(document)).toBe(
      '<!DOCTYPE html><html><body class="page">Hi &amp; &lt;you&gt;<svg viewBox="0 0 1 1"><linearGradient id="g"></linearGradient></svg><br></body></html>',
    );
  });

  it("drops comments and the content of scripts, noscript and text areas", () => {
    expect(
      html(
        element(
          "DIV",
          [],
          [
            { kind: "comment" },
            element(
              "SCRIPT",
              [["src", "/app.js?v=1"]],
              [text('var token="x"')],
            ),
            element("NOSCRIPT", [], [text("secret")]),
            element("TEXTAREA", [["name", "message"]], [text("typed text")]),
          ],
        ),
      ),
    ).toBe(
      '<div><script></script><noscript></noscript><textarea name="message"></textarea></div>',
    );
  });

  it.each([
    ["an event handler", ["ONCLICK", "steal()"]],
    ["another event handler", ["onmouseover", "x"]],
    ["a nonce", ["nonce", "r4nd0m"]],
    ["an integrity hash", ["Integrity", "sha384-abc"]],
    ["srcdoc", ["srcdoc", "<p>secret</p>"]],
    ["an attribute name with a quote", ['a"b', "x"]],
    ["an attribute name with a space", ["a b", "x"]],
    ["an attribute name with a slash", ["a/b", "x"]],
    ["an empty attribute name", ["", "x"]],
    ["an attribute name with a control character", ["a\u0001b", "x"]],
  ] as const)("removes %s", (_description, attribute) => {
    expect(html(element("IFRAME", [[...attribute], ["id", "f"]]))).toBe(
      '<iframe id="f"></iframe>',
    );
  });

  it.each([
    ["a text input", "text", '<input type="text">'],
    ["an input without type", undefined, "<input>"],
    ["a password", "password", '<input type="password">'],
    ["a hidden field", "HIDDEN", '<input type="HIDDEN">'],
    ["a checkbox", "checkbox", '<input type="checkbox">'],
    [
      "a submit button",
      "submit",
      '<input type="submit" value="Send [redacted]">',
    ],
    ["a button", "Button", '<input type="Button" value="Send [redacted]">'],
    [
      "a type with spaces, which browsers read as text",
      " button ",
      '<input type=" button ">',
    ],
  ])("handles the value of %s", (_description, type, expected) => {
    const attributes: [string, string][] =
      type === undefined ? [] : [["type", type]];
    attributes.push(["value", "Send ana@example.com"]);

    expect(html(element("INPUT", attributes))).toBe(expected);
  });

  it.each([
    ["data-api-key", "abc"],
    ["data-csrf-token", "abc"],
    ["data-xsrf", "abc"],
    ["data-secret", "abc"],
    ["aria-auth", "abc"],
    ["Data-Password", "abc"],
  ])("empties the sensitive attribute %s", (name, value) => {
    expect(html(element("DIV", [[name, value]]))).toBe(
      `<div ${name}=""></div>`,
    );
  });

  it.each([
    ["name", "csrf-token"],
    ["name", "api_key"],
    ["property", "og:auth"],
  ])("empties a meta content named %s=%s", (attribute, value) => {
    expect(
      html(
        element("META", [
          [attribute, value],
          ["content", "abc123"],
        ]),
      ),
    ).toBe(`<meta ${attribute}="${value}" content="">`);
  });

  it("keeps other meta contents with their secrets redacted, and sanitizes a refresh target", () => {
    expect(
      html(
        element(
          "HEAD",
          [],
          [
            element("META", [
              ["name", "description"],
              ["content", "Mail ana@example.com"],
            ]),
            element("META", [
              ["http-equiv", "refresh"],
              ["content", "5; url='/next?token=abc'"],
            ]),
          ],
        ),
      ),
    ).toBe(
      '<head><meta name="description" content="Mail [redacted]"><meta http-equiv="refresh" content="5; url=/next"></head>',
    );
  });

  it("sanitizes every URL attribute, srcset candidates and style attributes", () => {
    expect(
      html(
        element("A", [
          ["href", "https://u:p@a.example/x?q=1"],
          ["ping", "/track?id=1"],
          ["xlink:href", "javascript:x"],
          ["srcset", "/a.png?s=1 1x, data:image/png;base64,AA 2x"],
          ["style", "background:url(/b.png?t=1)/*c*/"],
          ["title", "contact ana@example.com"],
        ]),
      ),
    ).toBe(
      '<a href="https://a.example/x" ping="/track" xlink:href="[redacted-url]" srcset="/a.png 1x, [redacted-url] 2x" style="background:url(&quot;/b.png&quot;)" title="contact [redacted]"></a>',
    );
  });

  it("escapes attribute values so they cannot leave their quotes", () => {
    expect(
      html(element("DIV", [["title", '"><script>alert(1)</script>&']])),
    ).toBe(
      '<div title="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&amp;"></div>',
    );
  });

  it("sanitizes style elements and keeps them from closing early", () => {
    expect(
      html(
        element(
          "STYLE",
          [],
          [
            text(
              "/* c */ a{background:url(/x.png?k=1)} b::after{content:'</style><script>'}",
            ),
          ],
        ),
      ),
    ).toBe(
      "<style> a{background:url(\"/x.png\")} b::after{content:'\\3c /style>\\3c script>'}</style>",
    );
  });

  it.each(["svg", "math"])(
    "keeps a style element inside %s from turning into markup",
    (namespace) => {
      const output = html(
        element(
          namespace,
          [],
          [
            element(
              "style",
              [],
              [text('<img src=x onerror="document.title=1">')],
            ),
          ],
        ),
      );

      expect(output).not.toContain("<img");
      expect(output).toBe(
        `<${namespace}><style>\\3c img src=x onerror="document.title=1"></style></${namespace}>`,
      );
    },
  );

  it.each([
    ["script", "src", "/app.js"],
    ["script", "href", "/app.js"],
    ["script", "xlink:href", "/app.js"],
    ["BASE", "href", "https://a.example/"],
    ["IFRAME", "src", "/loaded-frame"],
    ["FRAME", "src", "/loaded-frame"],
    ["EMBED", "src", "/loaded-plugin"],
    ["OBJECT", "data", "/loaded-plugin"],
    ["OBJECT", "codebase", "/loaded-plugin"],
  ])(
    "removes the %s %s that would load code or a document",
    (name, attribute, value) => {
      expect(
        html(
          element(name, [
            [attribute, value],
            ["id", "x"],
          ]),
        ),
      ).not.toContain(value);
    },
  );

  it.each(["animate", "set", "animateMotion", "animateTransform"])(
    "removes the values of the SVG animation %s",
    (name) => {
      expect(
        html(
          element(name, [
            ["attributeName", "href"],
            ["values", "javascript:alert(1)"],
            ["to", "javascript:alert(2)"],
            ["from", "javascript:alert(3)"],
            ["by", "javascript:alert(4)"],
          ]),
        ),
      ).toBe(`<${name} attributeName="href"></${name}>`);
    },
  );

  it.each([
    "formaction",
    "poster",
    "data",
    "cite",
    "background",
    "longdesc",
    "manifest",
    "codebase",
    "action",
    "ping",
    "href",
    "src",
    "xlink:href",
  ])("sanitizes the URL attribute %s", (attribute) => {
    expect(
      html(element("DIV", [[attribute, "https://u:p@a.example/x?q=1#f"]])),
    ).toBe(`<div ${attribute}="https://a.example/x"></div>`);
  });

  it.each(["srcset", "imagesrcset"])(
    "sanitizes the URL list %s",
    (attribute) => {
      expect(
        html(element("LINK", [[attribute, "/a.png?q=1 1x, /b.png?q=2 2x"]])),
      ).toBe(`<link ${attribute}="/a.png 1x, /b.png 2x">`);
    },
  );

  it("redacts srcset descriptors and splits candidates only on ASCII whitespace", () => {
    expect(
      html(
        element("IMG", [
          ["srcset", "a.png owner@example.com, b.png eyJh.eyJi.c 2x"],
          ["imagesrcset", "/a\u00a0b?token=x 1x"],
        ]),
      ),
    ).toBe(
      '<img srcset="a.png [redacted], b.png [redacted] 2x" imagesrcset="/a&nbsp;b 1x">',
    );
  });

  it.each([
    [
      "0; https://user:pw@evil.example/p?token=abc#f",
      "0; https://evil.example/p",
    ],
    ["0;javascript:alert(1)", "0;[redacted-url]"],
    ["5,URL = '/next?x=1'", "5,URL = /next"],
    ["3", "3"],
  ])("sanitizes the refresh target in %j", (content, expected) => {
    expect(
      html(
        element("META", [
          ["http-equiv", "Refresh"],
          ["content", content],
        ]),
      ),
    ).toBe(
      `<meta http-equiv="Refresh" content="${expected.replace(/'/g, "'")}">`,
    );
  });

  it("serializes a very deep document without recursion", () => {
    let node: DomNode = text("bottom");
    for (let depth = 0; depth < 100_000; depth += 1) {
      node = element("DIV", [], [node]);
    }

    const output = html(node);

    expect(output.startsWith("<div><div>")).toBe(true);
    expect(output).toContain("bottom");
  });

  it("drops elements whose names HTML cannot carry, with their content", () => {
    expect(
      html(
        element(
          "DIV",
          [],
          [
            element('x"><script>', [], [text("inside")]),
            element("1abc", [], [text("inside")]),
            text("kept"),
          ],
        ),
      ),
    ).toBe("<div>kept</div>");
  });

  it("reports frames and canvases, which the evidence does not show", () => {
    expect(sanitizeDocument(element("DIV")).hasFrames).toBe(false);
    for (const name of ["IFRAME", "FRAME", "OBJECT", "EMBED"]) {
      expect(
        sanitizeDocument(element("DIV", [], [element(name)])).hasFrames,
      ).toBe(true);
    }
    expect(
      sanitizeDocument(element("DIV", [], [element("CANVAS")])).hasCanvas,
    ).toBe(true);
  });

  it("escapes no-break spaces as entities", () => {
    expect(html(element("P", [["title", "a b"]], [text("c d")]))).toBe(
      '<p title="a&nbsp;b">c&nbsp;d</p>',
    );
  });
});

describe("encodeUtf8", () => {
  it.each([
    ["", []],
    ["A", [0x41]],
    ["é", [0xc3, 0xa9]],
    ["€", [0xe2, 0x82, 0xac]],
    ["😀", [0xf0, 0x9f, 0x98, 0x80]],
    ["\ud800", [0xef, 0xbf, 0xbd]],
    ["\udc00x", [0xef, 0xbf, 0xbd, 0x78]],
  ])("encodes %j", (input, bytes) => {
    expect([...encodeUtf8(input)]).toStrictEqual(bytes);
  });
});

describe("sanitization of hostile input", () => {
  // A page may send text built to make patterns backtrack; every step must
  // stay linear, so a few megabytes are sanitized in well under a second each.
  const size = 2 * 1024 * 1024;
  const timed = (work: () => unknown): number => {
    const started = Date.now();
    work();
    return Date.now() - started;
  };

  it.each([
    ["letters without an @", "a".repeat(size)],
    ["many @ signs", "a@".repeat(size / 2)],
    ["letters and dots after an @", `x@${"a.".repeat(size / 2)}`],
    ["many eyJ prefixes", "eyJ".repeat(size / 3)],
    ["one long eyJ segment", `eyJ${"a".repeat(size)}`],
    ["hexadecimal digits", "0123456789abcdef".repeat(size / 16)],
    ["mixed tokens", "aB3".repeat(size / 3)],
  ])("redacts secrets from %s in linear time", (_description, input) => {
    expect(timed(() => redactSecrets(input))).toBeLessThan(3_000);
  });

  it.each([
    ["unclosed url(", "url(".repeat(size / 4)],
    ["unclosed quoted url(", "url('".repeat(size / 5)],
    ["unclosed @import", '@import "'.repeat(size / 9)],
    ["unclosed comments", "/*".repeat(size / 2)],
    ["many closed url()", "a{b:url(x)}".repeat(size / 11)],
    ["many @import strings", '@import "x";'.repeat(size / 12)],
    ["many escapes", "\\75 ".repeat(size / 4)],
    ["deeply nested image-set", "image-set(".repeat(size / 10)],
  ])("sanitizes CSS with %s in linear time", (_description, input) => {
    expect(timed(() => sanitizeCss(input))).toBeLessThan(3_000);
  });

  it("sanitizes huge srcset, refresh and attribute values in linear time", () => {
    const document = element(
      "DIV",
      [
        ["srcset", "a.png 1x,".repeat(size / 9)],
        ["imagesrcset", `a${",".repeat(size)}b,`],
        ["title", "a@b".repeat(size / 3)],
      ],
      [
        element("META", [
          ["http-equiv", "refresh"],
          ["content", `0; url=${"url=".repeat(size / 4)}`],
        ]),
        text("x@".repeat(size / 2)),
      ],
    );

    expect(timed(() => sanitizeDocument(document))).toBeLessThan(5_000);
  });
});
