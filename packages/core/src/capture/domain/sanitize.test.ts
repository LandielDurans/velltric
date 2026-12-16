import { describe, expect, it } from "vitest";

import {
  documentSize,
  type DomNode,
  encodeUtf8,
  evidencePolicy,
  blockedOriginLimit,
  redactSecrets,
  reportedOrigins,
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
const html = (node: DomNode) =>
  sanitizeDocument(node).html.replace(evidencePolicy, "");

// Fake token shapes, assembled at run time so that no source line looks like
// a credential to secret scanners: {"alg":"none"}.{"sub":"1"}.signature.
const fakeJwt = [
  "eyJ",
  "hbGciOiJub25lIn0",
  ".eyJ",
  "zdWIiOiIxIn0",
  ".c2lnbmF0dXJl",
].join("");
const fakeKey = ["tok", "demo", "51HxYz2AbCdEfGhIjKlMnOpQrStUvWx9"].join("_");

describe("redactSecrets", () => {
  it.each([
    ["write to ana.silva+x@example.co.uk now", "write to [redacted] now"],
    [`Bearer ${fakeJwt}`, "Bearer [redacted]"],
    ["sha 0123456789abcdef0123456789ABCDEF here", "sha [redacted] here"],
    [`key ${fakeKey} end`, "key [redacted] end"],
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

describe("reportedOrigins", () => {
  it("reports an origin it reported unchanged, redacted labels and ports included", () => {
    const token = ["a0123456789", "bcdefghijk"].join("");
    for (const origin of [
      `https://${token}.internalservices:8443`,
      `https://${token}.example`,
      `https://cdn.${token}:8443`,
      "https://[2001:db8:85a3:0:0:8a2e:370:7334]:8443",
      "https://[2001:db8::1]:8443",
      "http://[::ffff:127.0.0.1]",
    ]) {
      const [once] = reportedOrigins([origin]);

      expect(once).toBeDefined();
      expect(reportedOrigins([once ?? ""])).toStrictEqual([once]);
    }
    expect(
      reportedOrigins([`https://${token}.internalservices:8443`]),
    ).toStrictEqual(["https://[redacted].internalservices:8443"]);
  });

  it("keeps distinct http and https origins in lowercase, in the order given", () => {
    expect(
      reportedOrigins([
        "https://fonts.example",
        "HTTPS://Fonts.Example",
        "http://cdn.example:8080",
        "https://[2001:db8::1]:8443",
        "https://fonts.example",
      ]),
    ).toStrictEqual([
      "https://fonts.example",
      "http://cdn.example:8080",
      "https://[2001:db8::1]:8443",
    ]);
  });

  it("leaves out anything that is not an origin alone", () => {
    expect(
      reportedOrigins([
        "null",
        "",
        "data:text/html,x",
        "javascript:alert(1)",
        "wss://socket.example",
        "https://a.example/",
        "https://a.example/path",
        "https://a.example?token=x",
        "https://a.example#f",
        "https://user:pass@a.example",
        "https://a.example\\x",
        "https://a b.example",
        `https://${"a".repeat(300)}.example`,
        "https://[::1]abcdefghij0123456789abc",
        "https://[::1].abcdefghij0123456789abc.example",
        "https://[::1]:8443x",
      ]),
    ).toStrictEqual([]);
  });

  it("redacts host labels that look like tokens, and keeps words, numbers and ports", () => {
    const base64ish = ["aB3dE5gH7jK9mN1pQ3", "sT5vW7xY3z"].join("");
    const uuid = "123e4567-e89b-42d3-a456-426614174000";
    // Digits only: too few letters for the 20-character rule.
    const digitsUuid = "12345678-1234-4234-8234-123456789012";

    expect(
      reportedOrigins([
        `https://${base64ish}.cdn.example`,
        `https://${uuid}.tracker.example:8443`,
        `https://${digitsUuid}.static.example`,
        "https://fonts-googleapis-cdn-static.example",
        "https://cdn2.example:8080",
        "http://127.0.0.1:9",
        "https://[2001:db8::1]:8443",
      ]),
    ).toStrictEqual([
      "https://[redacted].cdn.example",
      "https://[redacted].tracker.example:8443",
      "https://[redacted].static.example",
      "https://fonts-googleapis-cdn-static.example",
      "https://cdn2.example:8080",
      "http://127.0.0.1:9",
      "https://[2001:db8::1]:8443",
    ]);
  });

  it("redacts a host that looks like a token, and keeps at most the limit", () => {
    const hex = "0123456789abcdef".repeat(2);
    const many = Array.from(
      { length: blockedOriginLimit + 5 },
      (_, index) => `https://s${String(index)}.example`,
    );

    expect(reportedOrigins([`https://${hex}.tracker.example`])).toStrictEqual([
      "https://[redacted].tracker.example",
    ]);
    expect(reportedOrigins(many)).toStrictEqual(
      many.slice(0, blockedOriginLimit),
    );
    expect(blockedOriginLimit).toBe(10);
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
    ["\u0001https://admin:hunter2@intranet/", "https://intranet/"],
    ["ht\ttps://admin:hunter2@intranet/", "https://intranet/"],
    ["https:/\t/admin:hunter2@intranet/", "https://intranet/"],
    ["https://admin:p@ss-W0rd@10.0.0.1/", "https://10.0.0.1/"],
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
      `  @import "https://a.example/t.css"; a { background: url( "/bg.png" ) } b { background: url("[redacted-url]") } c { content: "[redacted]" }  `,
    );
  });

  it.each([
    ["a{background:url(/x.png?k=1", 'a{background:url("/x.png")'],
    ["a{background:url('/x.png?k=1)}", 'a{background:url(""'],
    ['@import "/t.css?k=1', '@import ""'],
    ["@import url(/t.css?k=1);", '@import url("/t.css");'],
    ["a{b:URL( /x.png?k=1 )}", 'a{b:url("/x.png")}'],
  ])(
    "reads an unterminated or unusual target as browsers do: %j",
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
      '@\\69mport "https://e.example/t.css";',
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

  it("escapes quotes in a sanitized URL and decodes escapes in its target", () => {
    expect(sanitizeCss('a{background:url("/a\\"b.png")}')).toBe(
      'a{background:url("/a\\22 b.png")}',
    );
    expect(sanitizeCss("a{background:url(/a\\3f token=x)}")).toBe(
      'a{background:url("/a")}',
    );
    // A quote inside an unquoted URL makes it invalid to browsers.
    expect(sanitizeCss('a{background:url(/a"b.png)}')).toBe(
      'a{background:url("[redacted-url]")}',
    );
  });
});

describe("sanitizeCss on unquoted URLs", () => {
  it.each([
    ["whitespace inside", "a{b:url(http://e.example/h7 x?s=7)}"],
    ["an escape after whitespace", "a{b:url(/a.png \\62)}"],
    ["a non-printable character", "a{b:url(/a\u0001b.png)}"],
    ["a delete character", "a{b:url(/a\u007fb.png)}"],
  ])(
    "writes an invalid one with %s as a redacted URL, never a valid one",
    (_description, input) => {
      expect(sanitizeCss(input)).toBe('a{b:url("[redacted-url]")}');
    },
  );

  it("keeps a valid one with whitespace around its target", () => {
    expect(sanitizeCss("a{b:url(  /a.png?q=1\t )}")).toBe('a{b:url("/a.png")}');
  });
});

describe("sanitizeCss against inputs that once got past it", () => {
  const leak = "background-image:url(http://e.example/leak?secret=1)";
  it.each([
    ["an escaped quote outside a string", `--a:\\";${leak};--b:"`],
    ["a form feed ending a string", `--a:"x\f;${leak};--b:"`],
    ["a lone carriage return ending a string", `--a:"x\r;${leak};--b:"`],
    ["a backslash before CRLF", `--a:"x\\\r\n";${leak};--b:"`],
    ["a letter that lowercases to two characters", `İ\\'X;${leak};--b:X`],
    ["an escaped url function", `a{b:u\\72l(http://e.example/leak?secret=1)}`],
    [
      "an escaped url in a string function",
      `a{b:\\75 rl("http://e.example/leak?secret=1")}`,
    ],
  ])("removes the query string after %s", (_description, input) => {
    expect(sanitizeCss(input)).not.toContain("secret");
  });

  it.each([
    [
      "a var() fallback",
      'a{b:image-set(var(--u, "http://e.example/a?secret=1") 1x)}',
    ],
    ["a custom property", ':root{--u:"http://e.example/a?secret=1"}'],
    [
      "an if() branch",
      'a{b:image-set(if(else: "http://e.example/a?secret=1") 1x)}',
    ],
    [
      "an @property initial value",
      '@property --u{syntax:"*";inherits:false;initial-value:"http://e.example/a?secret=1"}',
    ],
    [
      "a block in an @property initial value",
      '@property --u{syntax:"*";initial-value:{content:"http://e.example/a?secret=1"}}',
    ],
    [
      "a var() fallback in content",
      'a{content:image-set(var(--u, "http://e.example/a?secret=1") 1x)}',
    ],
    [
      "a block in a custom property",
      ':root{--u:{content:"http://e.example/a?secret=1"}}',
    ],
    [
      "a commented custom property",
      'a{--u/**/ :"http://e.example/a?secret=1"}',
    ],
    [
      "an escaped custom property",
      'a{\\2d\\2du:"http://e.example/a?secret=1"}',
    ],
    [
      "an @function result after a semicolon in if()",
      '@function --f(){result:if(media(print):url(data:,a);else:url(data:,b)) 2x, "http://e.example/a?secret=1" 1x}',
    ],
    [
      "a semicolon inside brackets",
      ':root{--u:[;]"http://e.example/a?secret=1"}',
    ],
    [
      "a custom property after stray closing braces",
      '}}{} :root{--u:if(media(print):url(data:,a);else:url(data:,b)) 2x, "http://e.example/a?secret=1" 1x}',
    ],
    [
      "a custom property after a stray brace in a style attribute",
      '};--u:if(media(print):url(data:,a);else:url(data:,b)) 2x, "http://e.example/a?secret=1" 1x;b:c',
    ],
    [
      "a custom property after braces inside parentheses",
      ':root{--a:(}});--u:if(media(print):url(data:,a);else:url(data:,b)) 2x, "http://e.example/a?secret=1" 1x}',
    ],
    [
      "a block as an @function result",
      '@function --f(){result:{"http://e.example/a?secret=1"}}',
    ],
    [
      "a block in a custom property after stray braces",
      '}}{} :root{--u:{"http://e.example/a?secret=1"}}',
    ],
    [
      "a string after a closed parenthesis holding a brace",
      ':root{--u:(})"http://e.example/a?secret=1"}',
    ],
    [
      "an @function parameter default",
      '@function --f(--a: "http://e.example/a?secret=1"){result:var(--a)}',
    ],
    [
      "a string directly in a prelude",
      'background:"http://e.example/a?secret=1"{}',
    ],
    [
      "a parenthesis closed inside brackets",
      'a{--u:[);content:"http://e.example/a?secret=1"]}',
    ],
    [
      "a bracket closed inside parentheses",
      'a{--u:(];content:"http://e.example/a?secret=1")}',
    ],
    [
      "a block in an @function result",
      '@function --f(){result:{content:"http://e.example/a?secret=1"}}',
    ],
    [
      "a semicolon in brackets before a name",
      ':root{--u:[;content:"http://e.example/a?secret=1"]}',
    ],
    [
      "a property name inside a value",
      'a{--u:x content:"http://e.example/a?secret=1"}',
    ],
    ["a block in brackets in a prelude", '[{"http://e.example/a?secret=1"}]{}'],
    [
      "a block inside a function",
      'a{b:if(x:{content:"http://e.example/a?secret=1"})}',
    ],
    [
      "a block inside parentheses",
      'a{--u:({content:"http://e.example/a?secret=1"})}',
    ],
  ])(
    "removes the query string of a string that %s could make a URL",
    (_description, input) => {
      expect(sanitizeCss(input)).not.toContain("secret");
    },
  );

  it("keeps text strings, selector strings and strings a URL check leaves alone", () => {
    const input = [
      'a[href^="#"]{content:"Why? #1";quotes:"«" "»"}',
      'li::marker{content:counter(c, ". ")}',
      '@font-face{font-family:"Open Sans";src:local("Open Sans") format("woff2")}',
      ':root{--gap:"  "}',
    ].join("");

    expect(sanitizeCss(input)).toBe(input);
  });

  it("keeps an unterminated string that sanitizing leaves alone, and drops one it would change", () => {
    expect(sanitizeCss('5" screen (new)')).toBe('5" screen (new)');
    expect(sanitizeCss('--u:"http://e.example/a?secret=1')).toBe('--u:""');
  });

  it("keeps a text property's strings around a semicolon in brackets", () => {
    expect(sanitizeCss('a{content:"Why?" [;] "a?b"}')).toBe(
      'a{content:"Why?" [;] "a?b"}',
    );
  });

  it("keeps a text property's strings at the end of a style attribute", () => {
    expect(sanitizeCss('color:red;content:"Why? #1"')).toBe(
      'color:red;content:"Why? #1"',
    );
  });

  it("keeps a text property's strings after braces and semicolons nested in other values", () => {
    expect(
      sanitizeCss(
        'a{--a:(});--b:[;]{c:d};content:"y?2"}}b[title="x?1"]{content:"z?3"}',
      ),
    ).toBe(
      'a{--a:(});--b:[;]{c:d};content:"y?2"}}b[title="x?1"]{content:"z?3"}',
    );
  });

  it("ends a custom property at its own semicolon or block end, not at one in its blocks", () => {
    expect(
      sanitizeCss(':root{--u:{a:b;"x?1"};content:"y?2"}p{content:"z?3"}'),
    ).toBe(':root{--u:{a:b;"x"};content:"y?2"}p{content:"z?3"}');
    expect(sanitizeCss(':root{--u:"x?1"}p{content:"z?3"}')).toBe(
      ':root{--u:"x"}p{content:"z?3"}',
    );
  });

  it("does not rebuild a comment by removing another: what follows stays a string", () => {
    // To CSS, "*/background…--x:" is one string token: no URL function is
    // read from it, and as a string outside a text property it is cut like a
    // URL.
    expect(sanitizeCss(`//**/*"*/${leak};--x:"`)).toBe(
      `/ *"*/background-image:url(http://e.example/leak"`,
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
      '<head><meta name="description" content="Mail [redacted]"><meta http-equiv="refresh" content="5"></head>',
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
      '<a href="https://a.example/x" ping="/track" xlink:href="[redacted-url]" srcset="/a.png 1x, [redacted-url] 2x" style="background:url(&quot;/b.png&quot;) " title="contact [redacted]"></a>',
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
      "<style>  a{background:url(\"/x.png\")} b::after{content:'\\3c /style>\\3c script>'}</style>",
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

  it("ends srcset descriptors at a comma outside parentheses, as browsers do", () => {
    expect(
      html(
        element("IMG", [
          ["srcset", "a (,x),http://user:pw@127.0.0.1/s1?q=1 1x"],
        ]),
      ),
    ).toBe('<img srcset="a (,x), http://127.0.0.1/s1 1x">');
  });

  it.each([
    ["0; https://user:pw@evil.example/p?token=abc#f", "0"],
    ["0;javascript:alert(1)", "0"],
    ["5,URL = '/next?x=1'", "5"],
    [" 3", " 3"],
  ])("keeps only the delay of the refresh %j", (content, expected) => {
    expect(
      html(
        element("META", [
          ["http-equiv", "Refresh"],
          ["content", content],
        ]),
      ),
    ).toBe(`<meta http-equiv="Refresh" content="${expected}">`);
  });

  it("writes the evidence policy first, after the doctype", () => {
    const output = sanitizeDocument({
      kind: "document",
      children: [{ kind: "doctype" }, element("HTML")],
    }).html;

    expect(output).toBe(`<!DOCTYPE html>${evidencePolicy}<html></html>`);
    expect(evidencePolicy).toContain("default-src 'none'");
    expect(evidencePolicy).toContain("form-action 'none'");
    expect(sanitizeDocument(element("P")).html).toBe(
      `${evidencePolicy}<p></p>`,
    );
  });

  it.each([
    [
      "fill",
      "url(http://e.example/x.svg?secret=1#x)",
      'url("http://e.example/x.svg")',
    ],
    ["filter", "URL('/f.svg?k=1#f')", 'url("/f.svg")'],
    ["cursor", "url(/c.png?k=1), auto", 'url("/c.png"), auto'],
    ["marker-start", "u\\72l(/m.svg?k=1)", 'url("/m.svg")'],
  ])("sanitizes CSS in the attribute %s", (name, value, expected) => {
    expect(html(element("rect", [[name, value]]))).toBe(
      `<rect ${name}="${expected.replace(/"/g, "&quot;")}"></rect>`,
    );
  });

  it("escapes & as well as < in a style element", () => {
    expect(
      html(
        element("svg", [], [element("style", [], [text("a{b:u&#114;l(x)}")])]),
      ),
    ).toBe("<svg><style>a{b:u\\26 #114;l(x)}</style></svg>");
  });

  it("keeps the first of attributes that differ only in case", () => {
    expect(
      html(
        element("INPUT", [
          ["TYPE", "text"],
          ["type", "submit"],
          ["value", "typed"],
        ]),
      ),
    ).toBe('<input TYPE="text">');
  });

  it("sanitizes each URL of ping and attributionsrc", () => {
    expect(
      html(
        element("A", [
          ["ping", "/p?x=1 https://admin:hunter2@10.0.0.1/x?y=2"],
          ["attributionsrc", "https://e.example/a?k=1"],
        ]),
      ),
    ).toBe(
      '<a ping="/p https://10.0.0.1/x" attributionsrc="https://e.example/a"></a>',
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
    ["CSS full of escapes and quotes", "\\\"\\'".repeat(size / 4)],
    ["many closed url()", "a{b:url(x)}".repeat(size / 11)],
    ["many @import strings", '@import "x";'.repeat(size / 12)],
    ["many escapes", "\\75 ".repeat(size / 4)],
    ["deeply nested image-set", "image-set(".repeat(size / 10)],
    ["many custom properties", '--a:"x";'.repeat(size / 8)],
    ["names before comments", "a/**/".repeat(size / 5)],
    ["names before spaces", `a${" ".repeat(size)}:`],
  ])("sanitizes CSS with %s in linear time", (_description, input) => {
    expect(timed(() => sanitizeCss(input))).toBeLessThan(3_000);
  });

  it.each([
    ["spaces", ` ${" ".repeat(size)}a@b`],
    ["no-break spaces", `${"\u00a0".repeat(size)}a@b`],
    ["ideographic spaces", `${"\u3000".repeat(size)}a@b`],
    ["slashes", `https:${"/".repeat(size)}a@b`],
  ])("sanitizes URLs led by %s in linear time", (_description, url) => {
    expect(
      timed(() =>
        sanitizeDocument(
          element("A", [
            ["href", url],
            ["srcset", url],
            ["ping", url],
          ]),
        ),
      ),
    ).toBeLessThan(3_000);
  });

  it("measures and sanitizes an element with a million children", () => {
    const wide = element(
      "DIV",
      [],
      Array.from({ length: 1_000_000 }, () => element("B")),
    );

    expect(documentSize(wide)).toBe(1_000_003);
    expect(timed(() => sanitizeDocument(wide))).toBeLessThan(5_000);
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
        element("IMG", [["srcset", `a ${"(,".repeat(size / 2)}`]]),
        text("x@".repeat(size / 2)),
      ],
    );

    expect(timed(() => sanitizeDocument(document))).toBeLessThan(5_000);
  });
});
