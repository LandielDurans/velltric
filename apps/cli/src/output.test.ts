import { describe, expect, it } from "vitest";

import { terminalJson, terminalText } from "./output.js";

const character = (code: number) => String.fromCharCode(code);
/** Code points a terminal would act on, or that reorder what it shows. */
const unsafeCodes = [
  0x1b, 0x7f, 0x85, 0x9b, 0x61c, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202e,
  0x2066, 0x2069,
];

describe("terminalJson", () => {
  it("escapes the characters a terminal would act on, keeping valid JSON", () => {
    const text = unsafeCodes.map((code) => `${character(code)}x`).join("|");

    const printed = terminalJson({ text }, 2);

    for (const code of unsafeCodes) {
      expect(printed).not.toContain(character(code));
      expect(printed).toContain(`\\u${code.toString(16).padStart(4, "0")}x`);
    }
    expect(JSON.parse(printed)).toStrictEqual({ text });
  });

  it("leaves other text as JSON writes it, compact or indented", () => {
    expect(terminalJson({ name: "Café ü 日本" })).toBe(
      '{"name":"Café ü 日本"}',
    );
    expect(terminalJson([1], 2)).toBe("[\n  1\n]");
  });
});

describe("terminalText", () => {
  it("escapes the characters a terminal would act on, keeping lines and tabs", () => {
    const text = [0, 7, 8, 0x0b, 0x0d, 0x1f, ...unsafeCodes]
      .map((code) => `${character(code)}x`)
      .join("|");

    const printed = terminalText(`${text}\n\tCafé ü 日本`);

    for (const code of [0, 7, 8, 0x0b, 0x0d, 0x1f, ...unsafeCodes]) {
      expect(printed).not.toContain(character(code));
      expect(printed).toContain(`\\u${code.toString(16).padStart(4, "0")}x`);
    }
    expect(printed.endsWith("\n\tCafé ü 日本")).toBe(true);
  });
});
