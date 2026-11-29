import { describe, expect, it } from "vitest";

import { WhatwgUrlParser } from "./whatwg-url-parser.js";

const parser = new WhatwgUrlParser();

describe("WhatwgUrlParser", () => {
  it("splits an absolute URL into parts", () => {
    expect(
      parser.parse("HTTPS://user:pass@App.Example.com:8443/a/b"),
    ).toStrictEqual({
      scheme: "https",
      username: "user",
      password: "pass",
      host: "app.example.com",
      port: "8443",
      path: "/a/b",
      hasQuery: false,
      hasFragment: false,
    });
  });

  it.each([
    ["an empty query", "https://a.example/?", true, false],
    ["a query", "https://a.example/?x=1", true, false],
    ["an empty fragment", "https://a.example/#", false, true],
    [
      "a fragment containing a question mark",
      "https://a.example/#a?b",
      false,
      true,
    ],
    ["both", "https://a.example/?x#y", true, true],
    ["neither", "https://a.example/a", false, false],
  ])("reports %s", (_description, text, hasQuery, hasFragment) => {
    expect(parser.parse(text)).toMatchObject({ hasQuery, hasFragment });
  });

  it("drops a default port and adds the root path", () => {
    expect(parser.parse("https://a.example:443")).toMatchObject({
      port: "",
      path: "/",
    });
  });

  it("keeps the brackets of an IPv6 host", () => {
    expect(parser.parse("http://[::1]:3000/")).toMatchObject({
      host: "[::1]",
      port: "3000",
    });
  });

  it.each(["", "not a url", "/relative/path", "example.com/path", "http://"])(
    "returns undefined for %j",
    (text) => {
      expect(parser.parse(text)).toBeUndefined();
    },
  );

  it("never throws, whatever the text", () => {
    for (const text of [
      "\u0000",
      "%",
      "http://%zz",
      "a".repeat(100_000),
      "https://exa mple.com/",
    ]) {
      expect(() => parser.parse(text)).not.toThrow();
    }
  });
});
