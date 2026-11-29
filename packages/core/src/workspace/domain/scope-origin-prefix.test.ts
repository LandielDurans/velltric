import { describe, expect, it } from "vitest";

import type { UrlParts } from "./reference-url.js";
import { ScopeOrigin } from "./scope-origin.js";
import { ScopePathPrefix } from "./scope-path-prefix.js";
import { WorkspaceValidationError } from "./workspace-validation-error.js";

const base: UrlParts = {
  scheme: "https",
  username: "",
  password: "",
  host: "app.example.com",
  port: "",
  path: "/",
  hasQuery: false,
  hasFragment: false,
};

describe("ScopeOrigin.from", () => {
  it.each([
    ["an https origin", base, "https://app.example.com"],
    ["a default port", { ...base, port: "443" }, "https://app.example.com"],
    ["another port", { ...base, port: "8443" }, "https://app.example.com:8443"],
    [
      "uppercase",
      { ...base, scheme: "HTTP", host: "App.Example.com" },
      "http://app.example.com",
    ],
    [
      "a loopback literal",
      { ...base, host: "127.0.0.1", port: "3000" },
      "https://127.0.0.1:3000",
    ],
  ])("normalizes %s", (_description, parts, expected) => {
    expect(ScopeOrigin.from("https://text.example", parts).value).toBe(
      expected,
    );
  });

  it.each([
    ["text that is not a URL", undefined],
    ["a path", { ...base, path: "/app" }],
    ["a query string", { ...base, hasQuery: true }],
    ["a fragment", { ...base, hasFragment: true }],
    ["credentials", { ...base, username: "u" }],
    ["a password", { ...base, password: "p" }],
    ["a trailing dot", { ...base, host: "app.example.com." }],
    ["another scheme", { ...base, scheme: "ftp" }],
    ["an inherited key as scheme", { ...base, scheme: "constructor" }],
    ["no host", { ...base, host: "" }],
  ])("rejects %s", (_description, parts) => {
    expect(() =>
      ScopeOrigin.from("https://secret@app.example.com/x", parts),
    ).toThrow(
      expect.objectContaining({
        code: "invalid_scope_origin",
        message: expect.not.stringContaining("secret") as unknown,
      }),
    );
  });

  it.each([
    "https://app.example.com/x/..",
    "https://app.example.com/.",
    "https://app.example.com\\",
    "  https://app.example.com",
    "https://app.example.com\t",
    "http://127.0.0.1./",
    "http://127.0.0.1.:8080",
    "https://app.example.com?",
    "https://app.example.com#",
  ])("rejects the text %j even when it parses as an origin", (text) => {
    expect(() => ScopeOrigin.from(text, base)).toThrow(
      expect.objectContaining({ code: "invalid_scope_origin" }),
    );
  });

  it.each([
    "https://app.example.com",
    "https://app.example.com/",
    "http://[::1]:3000/",
    "HTTPS://App.Example.com:443",
  ])("accepts the text %j", (text) => {
    expect(ScopeOrigin.from(text, base).value).toBe("https://app.example.com");
  });

  it("rejects text longer than 2048 characters", () => {
    expect(() => ScopeOrigin.from("x".repeat(2049), base)).toThrow(
      WorkspaceValidationError,
    );
  });
});

describe("ScopeOrigin.ofUrl", () => {
  it("ignores path, query and fragment", () => {
    expect(
      ScopeOrigin.ofUrl({
        ...base,
        path: "/a/b",
        hasQuery: true,
        hasFragment: true,
      })?.value,
    ).toBe("https://app.example.com");
  });

  it("refuses credentials and other schemes", () => {
    expect(ScopeOrigin.ofUrl({ ...base, username: "u" })).toBeUndefined();
    expect(
      ScopeOrigin.ofUrl({ ...base, scheme: "javascript" }),
    ).toBeUndefined();
  });
});

describe("ScopePathPrefix", () => {
  it.each([
    ["/", "/"],
    ["/app", "/app"],
    ["/app/", "/app"],
    ["/a%20b/c;v=1", "/a%20b/c;v=1"],
  ])("accepts %j as %j", (text, value) => {
    expect(ScopePathPrefix.from(text).value).toBe(value);
  });

  it.each([
    "",
    "app",
    "/a//b",
    "/a/../b",
    "/./a",
    "/a?x",
    "/a#x",
    "/café",
    "/a b",
    "/a%2",
    "/a\\b",
    "/a%2Fb",
    "/a/%5Cb",
    "/a/%2e%2E",
    "/a/..;x",
    "/a/.;",
  ])("rejects %j", (text) => {
    expect(() => ScopePathPrefix.from(text)).toThrow(
      expect.objectContaining({ code: "invalid_scope_path_prefix" }),
    );
  });

  it.each([
    ["/", "/", true],
    ["/", "/anything/at/all", true],
    ["/app", "/app", true],
    ["/app", "/app/", true],
    ["/app", "/app/x/y", true],
    ["/app", "/apples", false],
    ["/app", "/ap", false],
    ["/app", "/", false],
    ["/app/x", "/app", false],
    ["/app", "/app/..;/admin", false],
    ["/app", "/app/..%2fadmin", false],
    ["/app", "/app/%2E%2E%2Fadmin", false],
    ["/app", "/app/..%5cadmin", false],
    ["/app", "/app/%2e%2e/admin", false],
    ["/app", "/app/x;v=1/y", true],
    ["/", "/app/..;/admin", true],
  ])("prefix %j covers %j: %s", (prefix, path, expected) => {
    expect(ScopePathPrefix.from(prefix).covers(path)).toBe(expected);
  });
});
