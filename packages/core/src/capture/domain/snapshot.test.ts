import { describe, expect, it } from "vitest";

import {
  isNarrowerThanDesktop,
  namedViewports,
  parseViewport,
  viewportLabel,
} from "./snapshot.js";

describe("parseViewport", () => {
  it.each([
    ["mobile", { width: 390, height: 844 }],
    ["tablet", { width: 768, height: 1024 }],
    ["desktop", { width: 1280, height: 800 }],
    ["1440x900", { width: 1440, height: 900 }],
    ["320x320", { width: 320, height: 320 }],
    ["3840x2160", { width: 3840, height: 2160 }],
  ])("reads %s", (label, viewport) => {
    expect(parseViewport(label)).toStrictEqual(viewport);
  });

  it("reads a size with a name as that named viewport", () => {
    expect(parseViewport("390x844")).toBe(namedViewports.mobile);
    expect(parseViewport("1280x800")).toBe(namedViewports.desktop);
  });

  it.each([
    "",
    "Mobile",
    "watch",
    "319x800",
    "3841x800",
    "800x319",
    "800x2161",
    "99x99",
    "10000x900",
    "0390x844",
    "1440X900",
    "1440×900",
    " 1440x900",
    "1440x900 ",
    "1440x",
    "x900",
    "1440x900x2",
    "1440.5x900",
    "-1440x900",
    "1e3x900",
    "1440,900",
  ])("refuses %j", (label) => {
    expect(parseViewport(label)).toBeUndefined();
  });
});

describe("viewportLabel", () => {
  it("writes a named viewport by its name and another by its size", () => {
    expect(viewportLabel({ width: 768, height: 1024 })).toBe("tablet");
    expect(viewportLabel({ width: 768, height: 1000 })).toBe("768x1000");
  });

  it("writes what parseViewport reads back", () => {
    for (const label of ["mobile", "320x2160", "3840x320"]) {
      const viewport = parseViewport(label);
      expect(viewport && viewportLabel(viewport)).toBe(label);
    }
  });
});

describe("isNarrowerThanDesktop", () => {
  it("holds below 1280 pixels wide, whatever the height", () => {
    expect(isNarrowerThanDesktop({ width: 1279, height: 2160 })).toBe(true);
    expect(isNarrowerThanDesktop({ width: 1280, height: 320 })).toBe(false);
    expect(isNarrowerThanDesktop(namedViewports.tablet)).toBe(true);
  });
});
