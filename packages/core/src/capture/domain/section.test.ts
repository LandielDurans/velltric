import { describe, expect, it } from "vitest";

import {
  isSectionSelector,
  recordedSection,
  sectionSelectorLength,
} from "./section.js";

describe("isSectionSelector", () => {
  it.each([
    "main",
    "#pricing > .card:nth-child(2)",
    '[data-x="a b"]',
    " .card ",
    "a".repeat(sectionSelectorLength),
    "section.preço",
  ])("takes %j", (selector) => {
    expect(isSectionSelector(selector)).toBe(true);
  });

  it.each([
    ["an empty selector", ""],
    ["whitespace only", " \t "],
    ["a selector over 300 characters", "a".repeat(sectionSelectorLength + 1)],
    ["a line break", "main\n.card"],
    ["a NUL", "main\u0000"],
    ["an escape", "main\u001b[31m"],
    ["a DEL", "main\u007f"],
    ["a number", 1],
    ["null", null],
    ["undefined", undefined],
  ])("rejects %s", (_description, selector) => {
    expect(isSectionSelector(selector)).toBe(false);
  });
});

describe("recordedSection", () => {
  it("keeps an ordinary selector as it is", () => {
    expect(recordedSection("#pricing > .card")).toBe("#pricing > .card");
  });

  it("redacts the secrets a selector holds", () => {
    const hex = "0123456789abcdef".repeat(2);

    expect(recordedSection('[data-mail="ana@example.io"]')).toBe(
      '[data-mail="[redacted]"]',
    );
    expect(recordedSection(`[data-key="${hex}"]`)).toBe(
      '[data-key="[redacted]"]',
    );
  });

  it("cuts a selector its redactions lengthen to 300 characters, never splitting a surrogate pair", () => {
    const filler = "x".repeat(288);
    const even = recordedSection(`a@b.io ${filler}yz`);
    const split = recordedSection(`a@b.io ${filler}\u{1F600}`);

    expect(even).toHaveLength(sectionSelectorLength);
    expect(even).toBe(`[redacted] ${filler}y`);
    expect(split).toBe(`[redacted] ${filler}`);
    expect(isSectionSelector(even)).toBe(true);
  });
});
