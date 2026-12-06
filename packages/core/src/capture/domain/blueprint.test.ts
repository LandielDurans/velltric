import { describe, expect, it } from "vitest";

import type { UrlParser } from "../../workspace/index.js";
import {
  type Blueprint,
  blueprintLimits,
  parseBlueprint,
} from "./blueprint.js";
import { CaptureValidationError } from "./capture-validation-error.js";
import { deriveBlueprint } from "./derive-blueprint.js";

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
};

const parser: UrlParser = {
  parse: (text) =>
    text.startsWith("https://app.example/")
      ? {
          scheme: "https",
          username: "",
          password: "",
          host: "app.example",
          port: "",
          path: text.slice("https://app.example".length),
          hasQuery: false,
          hasFragment: false,
        }
      : undefined,
};

const valid: Blueprint = deriveBlueprint(
  {
    id: "01890000-0000-7000-a000-000000000009",
    projectId: "01890000-0000-7000-8000-00000000000a",
    referenceId: null,
    url: "https://app.example/",
    viewport: { width: 1280, height: 800 },
    pageSize: { width: 1280, height: 800 },
    capturedAt: "2026-11-30T10:00:00.000Z",
    document: {
      kind: "element",
      name: "H1",
      attributes: [],
      children: [{ kind: "text", value: "Hello" }],
    },
    styles: [
      {
        name: "BODY",
        color: "rgb(0, 0, 0)",
        backgroundColor: "rgb(255, 255, 255)",
        borderColor: "rgb(0, 0, 0)",
        fontFamily: "serif",
        fontSize: "16px",
        fontWeight: "400",
        lineHeight: "normal",
        ...blockLayout,
      },
      {
        name: "HEADER",
        color: "rgb(0, 0, 0)",
        backgroundColor: "rgb(255, 255, 255)",
        borderColor: "rgb(0, 0, 0)",
        fontFamily: "serif",
        fontSize: "16px",
        fontWeight: "400",
        lineHeight: "normal",
        ...blockLayout,
        box: { x: 0, y: 0, width: 1280, height: 60 },
        parent: 0,
        display: "flex",
        position: "sticky",
        paddingLeft: "24px",
      },
      {
        name: "SECTION",
        color: "rgb(0, 0, 0)",
        backgroundColor: "rgb(255, 255, 255)",
        borderColor: "rgb(0, 0, 0)",
        fontFamily: "serif",
        fontSize: "16px",
        fontWeight: "400",
        lineHeight: "normal",
        ...blockLayout,
        box: { x: 0, y: 60, width: 960, height: 400 },
        parent: 0,
        display: "grid",
        gridTemplateColumns: "300px 300px 300px",
        gridTemplateRows: "200px 200px",
        rowGap: "8px",
        columnGap: "8px",
      },
    ],
    css: ["@media (min-width: 768px) { section { gap: 8px } }"],
    limitations: ["frames_not_captured"],
    snapshotId: "01890000-0000-7000-a000-000000000001",
    evidence: [
      {
        id: "01890000-0000-7000-a000-000000000002",
        kind: "screenshot",
        sha256: "b".repeat(64),
      },
    ],
    producer: { name: "velltric", version: "0.1.0" },
    derivedAt: "2026-11-30T10:00:01.000Z",
  },
  parser,
);

type Path = readonly (string | number)[];
const remove = Symbol("remove");

/**
 * A deep copy of `valid` with the value at `path` replaced, or removed, or
 * with `extra` pushed onto the array there.
 */
function changed(path: Path, value: unknown): unknown {
  const copy = JSON.parse(JSON.stringify(valid)) as unknown;
  let parent = copy as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) {
    parent = parent[key] as Record<string | number, unknown>;
  }
  const last = path.at(-1) ?? "";
  if (value === remove) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete parent[last];
  } else {
    parent[last] = value;
  }
  return copy;
}

function rejection(value: unknown): CaptureValidationError {
  try {
    parseBlueprint(value);
  } catch (error) {
    if (error instanceof CaptureValidationError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected a rejection.");
}

describe("parseBlueprint", () => {
  it("accepts a derived blueprint and its JSON round trip", () => {
    expect(parseBlueprint(valid)).toBe(valid);
    expect(parseBlueprint(JSON.parse(JSON.stringify(valid)))).toStrictEqual(
      valid,
    );
  });

  it("accepts a blueprint of schema version 1, which has no layout, as it is", () => {
    const version1 = changed(["layout"], remove) as Record<string, unknown>;
    version1["schemaVersion"] = 1;

    expect(parseBlueprint(version1)).toBe(version1);
  });

  it("takes layout_truncated only in a blueprint of schema version 2", () => {
    const version1 = changed(["layout"], remove) as Record<string, unknown>;
    version1["schemaVersion"] = 1;
    version1["limitations"] = ["layout_truncated"];

    expect(rejection(version1).code).toBe("invalid_blueprint");
    expect(
      parseBlueprint(changed(["limitations"], ["layout_truncated"])),
    ).toBeDefined();
  });

  it("holds a layout with every kind of entry, to check them one by one", () => {
    expect(valid.schemaVersion).toBe(2);
    const { layout } = valid;
    expect(layout.regions.map((region) => region.element)).toStrictEqual([
      "header",
      "section",
    ]);
    // The grid section is larger than the flex header.
    expect(
      layout.containers.map((container) => container.display),
    ).toStrictEqual(["grid", "flex"]);
    expect(layout.spacing.padding).toHaveLength(1);
    expect(layout.spacing.gap).toHaveLength(1);
    expect(layout.breakpoints).toHaveLength(1);
  });

  it.each(["0.5em", "0.0001px", "767.98px", "99999.9999rem", "48em", "1px"])(
    "accepts the breakpoint width %s",
    (width) => {
      expect(
        parseBlueprint(changed(["layout", "breakpoints", 0, "width"], width)),
      ).toBeDefined();
    },
  );

  it.each([
    "768",
    "768PX",
    "0px",
    "0.0px",
    ".5em",
    "00.5em",
    "0768px",
    "768.0px",
    "768.10px",
    "1e3px",
    "100000px",
    "768.12345px",
    "-768px",
    "768 px",
    "768vw",
    "",
  ])("rejects the breakpoint width %j", (width) => {
    expect(
      rejection(changed(["layout", "breakpoints", 0, "width"], width)).code,
    ).toBe("invalid_blueprint");
  });

  it.each([
    ["a newer schema version", ["schemaVersion"], 3],
    ["version 1 with a layout", ["schemaVersion"], 1],
    ["version 2 without a layout", ["layout"], remove],
    ["a page width of zero", ["layout", "page", "width"], 0],
    [
      "a page beyond the coordinate bound",
      ["layout", "page", "height"],
      blueprintLimits.coordinate + 1,
    ],
    [
      "an overflow that is not a boolean",
      ["layout", "page", "horizontalOverflow"],
      "no",
    ],
    ["a fractional coordinate", ["layout", "regions", 0, "box", "x"], 1.5],
    [
      "a coordinate beyond its bound",
      ["layout", "regions", 0, "box", "y"],
      -blueprintLimits.coordinate - 1,
    ],
    ["a negative width", ["layout", "regions", 0, "box", "width"], -1],
    [
      "a size beyond its bound",
      ["layout", "regions", 0, "box", "height"],
      blueprintLimits.coordinate + 1,
    ],
    ["an unknown region element", ["layout", "regions", 0, "element"], "div"],
    [
      "a region display that is too long",
      ["layout", "regions", 0, "display"],
      "x".repeat(blueprintLimits.styleValueLength + 1),
    ],
    [
      "too many regions",
      ["layout", "regions"],
      Array.from({ length: blueprintLimits.regions + 1 }, () => ({
        element: "section",
        box: { x: 0, y: 0, width: 1, height: 1 },
        display: "block",
        position: "static",
      })),
    ],
    ["an unknown display", ["layout", "display", "contents"], 1],
    ["a missing display count", ["layout", "display", "other"], remove],
    ["a count of static positions", ["layout", "positioned", "static"], 1],
    ["a flex container with tracks", ["layout", "containers", 1, "columns"], 3],
    [
      "a flex container without a direction",
      ["layout", "containers", 1, "direction"],
      null,
    ],
    [
      "a grid container with a direction",
      ["layout", "containers", 0, "direction"],
      "row",
    ],
    [
      "a grid container without its tracks",
      ["layout", "containers", 0, "rows"],
      null,
    ],
    [
      "a grid container shown as flex",
      ["layout", "containers", 0, "display"],
      "flex",
    ],
    [
      "a container of another display",
      ["layout", "containers", 0, "display"],
      "block",
    ],
    ["a negative child count", ["layout", "containers", 0, "children"], -1],
    [
      "too many containers",
      ["layout", "containers"],
      Array.from(
        { length: blueprintLimits.containers + 1 },
        () => valid.layout.containers[0],
      ),
    ],
    [
      "an unused spacing value",
      ["layout", "spacing", "margin"],
      [{ value: "8px", uses: 0 }],
    ],
    [
      "a spacing value counted by elements",
      ["layout", "spacing", "padding", 0],
      { value: "24px", elements: 1 },
    ],
    [
      "too many spacing values",
      ["layout", "spacing", "gap"],
      Array.from({ length: blueprintLimits.spacingValues + 1 }, (_, index) => ({
        value: `${String(index + 1)}px`,
        uses: 1,
      })),
    ],
    ["a missing spacing list", ["layout", "spacing", "gap"], remove],
    [
      "an unknown breakpoint feature",
      ["layout", "breakpoints", 0, "feature"],
      "min-height",
    ],
    [
      "a breakpoint no condition declares",
      ["layout", "breakpoints", 0, "conditions"],
      0,
    ],
    [
      "too many breakpoints",
      ["layout", "breakpoints"],
      Array.from({ length: blueprintLimits.breakpoints + 1 }, (_, index) => ({
        feature: "min-width",
        width: `${String(index + 1)}px`,
        conditions: 1,
      })),
    ],
    ["another kind", ["kind"], "composite"],
    ["another revision", ["revision"], 2],
    ["an extra field", ["extra"], true],
    ["a missing field", ["style"], remove],
    ["a missing nested field", ["target", "title"], remove],
    ["an extra nested field", ["structure", "links", "query"], "x"],
    ["an identifier that is not UUID v7", ["id"], "not-a-uuid"],
    ["a malformed reference", ["referenceId"], 1],
    [
      "a heading level of 7",
      ["structure", "headings"],
      [{ level: 7, text: "" }],
    ],
    [
      "a heading that is too long",
      ["structure", "headings"],
      [{ level: 1, text: "x".repeat(blueprintLimits.headingLength + 1) }],
    ],
    [
      "too many headings",
      ["structure", "headings"],
      Array.from({ length: blueprintLimits.headings + 1 }, () => ({
        level: 1,
        text: "",
      })),
    ],
    [
      "a repeated link path",
      ["structure", "links", "sameOriginPaths"],
      ["/a", "/a"],
    ],
    ["a negative count", ["structure", "images", "total"], -1],
    ["a fractional count", ["structure", "images", "total"], 1.5],
    ["an unknown landmark", ["structure", "landmarks", "elements", "div"], 1],
    ["an unknown field kind", ["structure", "forms", "fields", "other"], 0],
    ["an unused color", ["style", "colors"], [{ value: "red", elements: 0 }]],
    ["an unknown sample element", ["style", "samples", 0, "element"], "div"],
    ["an unknown limitation", ["limitations"], ["made_up"]],
    [
      "a repeated limitation",
      ["limitations"],
      ["frames_not_captured", "frames_not_captured"],
    ],
    ["a time that is not ISO 8601", ["provenance", "derivedAt"], "yesterday"],
    ["a digest that is not one", ["provenance", "evidence", 0, "sha256"], "x"],
    ["another state", ["coverage", "states"], ["hover"]],
    [
      "a second viewport",
      ["coverage", "viewports"],
      [
        { width: 1280, height: 800 },
        { width: 1, height: 1 },
      ],
    ],
    ["a zero viewport", ["target", "viewport", "width"], 0],
    ["no viewport", ["coverage", "viewports"], []],
    [
      "a date that does not exist",
      ["target", "capturedAt"],
      "2026-02-30T00:00:00.000Z",
    ],
    ["the hour 24", ["provenance", "derivedAt"], "2026-01-01T24:00:00.000Z"],
  ] as [string, Path, unknown][])(
    "rejects %s, naming no value",
    (_description, path, value) => {
      const error = rejection(changed(path, value));

      expect(error.code).toBe("invalid_blueprint");
      expect(error.message).not.toContain("not-a-uuid");
      expect(error.message).not.toContain("made_up");
    },
  );

  it.each([null, [], "blueprint", 1, undefined])(
    "rejects %j, which is not an object",
    (value) => {
      expect(rejection(value).code).toBe("invalid_blueprint");
    },
  );

  it("does not read inherited keys", () => {
    const inherited = Object.create(
      changed(["id"], valid.id) as object,
    ) as object;

    expect(rejection(inherited).code).toBe("invalid_blueprint");
  });
});
