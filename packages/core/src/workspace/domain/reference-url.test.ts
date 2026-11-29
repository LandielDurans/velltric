import { describe, expect, it } from "vitest";

import { ReferenceUrl, type UrlParts } from "./reference-url.js";
import { WorkspaceValidationError } from "./workspace-validation-error.js";

const base: UrlParts = {
  scheme: "https",
  username: "",
  password: "",
  host: "app.example.com",
  port: "",
  path: "/dashboard",
  hasQuery: false,
  hasFragment: false,
};

const message =
  "A reference URL must be an absolute http or https URL with a host, without credentials, query string or fragment, and at most 2048 characters long.";

function rejection(text: string, parts: UrlParts | undefined): unknown {
  try {
    ReferenceUrl.from(text, parts);
  } catch (error) {
    return error;
  }
  throw new Error("Expected the URL to be rejected.");
}

describe("ReferenceUrl", () => {
  it.each([
    ["https with a path", base, "https://app.example.com/dashboard"],
    [
      "http on its default port",
      { ...base, scheme: "http", port: "80" },
      "http://app.example.com/dashboard",
    ],
    [
      "https on its default port",
      { ...base, port: "443" },
      "https://app.example.com/dashboard",
    ],
    [
      "another port",
      { ...base, port: "8443" },
      "https://app.example.com:8443/dashboard",
    ],
    [
      "uppercase scheme and host",
      { ...base, scheme: "HTTPS", host: "App.Example.COM" },
      "https://app.example.com/dashboard",
    ],
    ["the root path", { ...base, path: "/" }, "https://app.example.com/"],
    [
      "an IPv6 host",
      { ...base, host: "[::1]", port: "3000" },
      "https://[::1]:3000/dashboard",
    ],
    [
      "an encoded path",
      { ...base, path: "/a%20b/%C3%A9" },
      "https://app.example.com/a%20b/%C3%A9",
    ],
  ])("normalizes %s", (_description, parts, expected) => {
    expect(ReferenceUrl.from("given text", parts).value).toBe(expected);
  });

  it.each([
    ["text that is not a URL", undefined],
    ["another scheme", { ...base, scheme: "ftp" }],
    ["a file URL", { ...base, scheme: "file", host: "" }],
    ["a javascript URL", { ...base, scheme: "javascript", host: "" }],
    ["the scheme constructor", { ...base, scheme: "constructor" }],
    ["the scheme __proto__", { ...base, scheme: "__proto__" }],
    ["the scheme tostring", { ...base, scheme: "toString" }],
    ["the scheme hasownproperty", { ...base, scheme: "hasOwnProperty" }],
    ["no host", { ...base, host: "" }],
    ["a user name", { ...base, username: "admin" }],
    ["a password", { ...base, password: "secret" }],
    ["a query string", { ...base, hasQuery: true }],
    ["a fragment", { ...base, hasFragment: true }],
    ["a path that does not start with a slash", { ...base, path: "dashboard" }],
  ])("rejects %s", (_description, parts) => {
    const error = rejection(
      "https://admin:secret@app.example.com/x?token=abc#f",
      parts,
    );

    expect(error).toBeInstanceOf(WorkspaceValidationError);
    expect(error).toHaveProperty("code", "invalid_reference_url");
    expect(error).toHaveProperty("message", message);
  });

  it("rejects text longer than 2048 characters before reading its parts", () => {
    expect(
      rejection(`https://a.example/${"x".repeat(2048)}`, base),
    ).toBeInstanceOf(WorkspaceValidationError);
  });

  it("rejects a normalized URL longer than 2048 characters", () => {
    expect(
      rejection("short text", { ...base, path: `/${"x".repeat(2048)}` }),
    ).toHaveProperty("code", "invalid_reference_url");
  });

  it("accepts a URL of exactly 2048 characters", () => {
    const prefix = "https://app.example.com/";
    const path = `/${"x".repeat(2048 - prefix.length)}`;

    expect(
      ReferenceUrl.from(prefix + path.slice(1), { ...base, path }).value,
    ).toHaveLength(2048);
  });

  it("compares by normalized value", () => {
    const first = ReferenceUrl.from("a", base);

    expect(
      first.equals(
        ReferenceUrl.from("b", { ...base, host: "APP.example.com" }),
      ),
    ).toBe(true);
    expect(
      first.equals(ReferenceUrl.from("c", { ...base, path: "/other" })),
    ).toBe(false);
  });
});
