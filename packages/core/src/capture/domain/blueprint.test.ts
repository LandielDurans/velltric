import { describe, expect, it } from "vitest";

import type { UrlParser } from "../../workspace/index.js";
import {
  type Blueprint,
  blueprintLimits,
  parseBlueprint,
} from "./blueprint.js";
import { CaptureValidationError } from "./capture-validation-error.js";
import { deriveBlueprint } from "./derive-blueprint.js";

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
      },
    ],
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

  it.each([
    ["a newer schema version", ["schemaVersion"], 2],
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
