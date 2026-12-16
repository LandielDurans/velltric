import { describe, expect, it } from "vitest";

import type { UrlParser } from "../../workspace/index.js";
import {
  type Blueprint,
  blueprintLimits,
  parseBlueprint,
  stateProperties,
  type StateProperty,
} from "./blueprint.js";
import { CaptureValidationError } from "./capture-validation-error.js";
import { deriveBlueprint } from "./derive-blueprint.js";
import type { NetworkRequest } from "./derive-network.js";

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
  letterSpacing: "normal",
  borderTopWidth: "0px",
  borderRightWidth: "0px",
  borderBottomWidth: "0px",
  borderLeftWidth: "0px",
  borderTopLeftRadius: "0px",
  borderTopRightRadius: "0px",
  borderBottomRightRadius: "0px",
  borderBottomLeftRadius: "0px",
  boxShadow: "none",
  backgroundImage: "none",
  opacity: "1",
  visibility: "visible",
  colorScheme: "normal",
  transitionProperty: "all",
  transitionDuration: "0s",
  transitionTimingFunction: "ease",
  transitionDelay: "0s",
  animationName: "none",
  animationDuration: "0s",
  animationTimingFunction: "ease",
  animationDelay: "0s",
  animationIterationCount: "1",
  animationDirection: "normal",
  animationFillMode: "none",
  animationPlayState: "running",
  classes: "",
  ownText: false,
};

/** Values of `stateProperties` of an element in the default state, changed. */
const stateValues = (changes: Partial<Record<StateProperty, string>>) =>
  stateProperties.map(
    (property) =>
      changes[property] ??
      {
        color: "rgb(0, 0, 0)",
        "background-color": "rgb(255, 255, 255)",
        "background-image": "none",
        "border-color": "rgb(0, 0, 0)",
        "box-shadow": "none",
        opacity: "1",
        visibility: "visible",
        "font-weight": "400",
        "text-decoration-line": "none",
        "outline-style": "none",
        "outline-color": "rgb(0, 0, 0)",
      }[property as string] ??
      "0px",
  );

const parser: UrlParser = {
  parse: (text) => {
    const host = /^https:\/\/((?:app|cdn)\.example)\//.exec(text)?.[1];
    return host === undefined
      ? undefined
      : {
          scheme: "https",
          username: "",
          password: "",
          host,
          port: "",
          path: text.slice(`https://${host}`.length),
          hasQuery: false,
          hasFragment: false,
        };
  },
};

/** A request the page made, finished unless told otherwise. */
const request = (
  url: string,
  type: string,
  status: number | null,
  bytes: number,
  fields: Partial<NetworkRequest> = {},
): NetworkRequest => ({
  url,
  type,
  outcome: "finished",
  status,
  protocol: "h2",
  mimeType: "",
  bytes,
  redirect: false,
  ...fields,
});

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
        letterSpacing: "0.5px",
        borderBottomWidth: "1px",
        borderTopLeftRadius: "8px",
        borderTopRightRadius: "8px",
        borderBottomRightRadius: "8px",
        borderBottomLeftRadius: "8px",
        boxShadow: "rgba(0, 0, 0, 0.2) 0px 1px 2px 0px",
      },
      {
        name: "SECTION",
        backgroundColor: "rgb(255, 255, 255)",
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
        color: "rgb(170, 170, 170)",
        borderColor: "rgb(0, 0, 0)",
        ownText: true,
      },
      {
        name: "BUTTON",
        color: "rgb(0, 0, 0)",
        backgroundColor: "rgb(255, 255, 255)",
        borderColor: "rgb(0, 0, 0)",
        fontFamily: "serif",
        fontSize: "16px",
        fontWeight: "400",
        lineHeight: "normal",
        ...blockLayout,
        box: { x: 8, y: 68, width: 16, height: 16 },
        parent: 2,
        display: "inline-block",
        transitionProperty: "background-color, transform",
        transitionDuration: "0.2s, 0.15s",
        transitionTimingFunction: "ease-out, cubic-bezier(0.4, 0, 0.2, 1)",
        transitionDelay: "0s, 0.05s",
      },
      // Three cards in the grid: a component.
      ...[0, 1, 2].flatMap((index) => {
        const x = 308 * index;
        return [
          {
            name: "ARTICLE",
            color: "rgb(0, 0, 0)",
            backgroundColor: "rgb(255, 255, 255)",
            borderColor: "rgb(0, 0, 0)",
            fontFamily: "serif",
            fontSize: "16px",
            fontWeight: "400",
            lineHeight: "normal",
            ...blockLayout,
            box: { x, y: 260, width: 300, height: 200 + index },
            animationName: "fade-in",
            animationDuration: "0.6s",
            animationTimingFunction: "ease-out",
            animationDelay: "0.2s",
            animationFillMode: "both",
            parent: 2,
            classes: ["card a", "card", "b card"][index] ?? "",
          },
          {
            name: "IMG",
            color: "rgb(0, 0, 0)",
            backgroundColor: "rgba(0, 0, 0, 0)",
            borderColor: "rgb(0, 0, 0)",
            fontFamily: "serif",
            fontSize: "16px",
            fontWeight: "400",
            lineHeight: "normal",
            ...blockLayout,
            box: { x, y: 260, width: 300, height: 100 },
            parent: 4 + 2 * index,
          },
        ];
      }),
    ],
    states: {
      targets: 4,
      focusable: 1,
      truncated: false,
      hover: {
        changed: [
          {
            styled: 3,
            before: stateValues({}),
            after: stateValues({ color: "rgb(0, 0, 255)" }),
          },
          ...[4, 6, 8].map((styled) => ({
            styled,
            before: stateValues({}),
            after: stateValues({
              "box-shadow": "rgba(0, 0, 0, 0.3) 0px 4px 8px 0px",
            }),
          })),
        ],
        revealed: [{ x: 8, y: 84, width: 120, height: 40 }],
      },
      focus: {
        changed: [
          {
            styled: 3,
            before: stateValues({}),
            after: stateValues({
              "outline-style": "solid",
              "outline-color": "rgb(0, 0, 255)",
              "outline-width": "3px",
            }),
          },
        ],
        revealed: [],
      },
    },
    running: {
      animations: [
        ...[4, 6, 8].map((styled) => ({
          type: "CSSAnimation" as const,
          styled,
          duration: 600,
          delay: 200,
          iterations: 1,
          easing: "linear",
          direction: "normal",
          fill: "both",
          playState: "running",
        })),
        {
          type: "WebAnimation",
          styled: 1,
          duration: 800,
          delay: 0,
          iterations: null,
          easing: "ease-in",
          direction: "normal",
          fill: "none",
          playState: "running",
        },
      ],
      truncated: false,
    },
    network: {
      requests: [
        request("https://app.example/", "Document", 200, 5000, {
          mimeType: "text/html",
        }),
        request("https://app.example/site.css", "Stylesheet", 200, 2000, {
          mimeType: "text/css",
        }),
        request("https://cdn.example/lib.js", "Script", 200, 9000, {
          protocol: "h3",
          mimeType: "text/javascript",
        }),
        request("https://app.example/old.png", "Image", 301, 300, {
          redirect: true,
        }),
        request("https://app.example/new.png", "Image", 200, 1200, {
          mimeType: "image/png",
        }),
        request("https://tracker.example/pixel", "Image", null, Number.NaN, {
          outcome: "refused",
        }),
        request("data:image/png;base64,AAAA", "Image", 200, 0),
        request("https://cdn.example/font.woff2", "Font", null, Number.NaN, {
          outcome: "pending",
        }),
        request("https://app.example/missing", "XHR", 404, 100, {
          protocol: "http/1.1",
          mimeType: "text/plain",
        }),
      ],
      truncated: false,
    },
    accessibility: [
      { role: "banner", name: null, level: null, element: "HEADER", styled: 1 },
      {
        role: "heading",
        name: "contents",
        level: 1,
        element: "H1",
        styled: -1,
      },
      {
        role: "heading",
        name: "contents",
        level: 3,
        element: "H3",
        styled: -1,
      },
      { role: "button", name: null, level: null, element: "DIV", styled: -1 },
      {
        role: "button",
        name: "attribute",
        level: null,
        element: "BUTTON",
        styled: 3,
      },
      { role: "link", name: null, level: null, element: "A", styled: 2 },
    ],
    css: [
      { text: "@media (min-width: 768px) { section { gap: 8px } }" },
      { text: ":root { --brand: #123456 }" },
      {
        text: "@keyframes fade-in { from { opacity: 0 } to { opacity: 1 } } @media (prefers-reduced-motion: reduce) { * { animation: none } }",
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

if (valid.states === null) {
  throw new Error("Expected states.");
}
const { states } = valid;
const firstGroup = ["states", "hover", "groups", 0] as const;
const { motion } = valid;
const transitionPath = ["motion", "transitions", "groups", 0] as const;
const animationPath = ["motion", "animations", "groups", 0] as const;
const firstBox = motion.transitions.groups[0]?.boxes[0];
if (valid.network === null) {
  throw new Error("Expected a network.");
}
const { network } = valid;
const originPath = ["network", "origins", 0] as const;
const resourcePath = ["network", "largest", 0] as const;
const buttonPath = ["states", "hover", "groups", 1] as const;
const focusPath = ["states", "focus", "groups", 0] as const;
const [, buttonGroup] = states.hover.groups;
const [focusGroup] = states.focus.groups;
if (buttonGroup === undefined || focusGroup === undefined) {
  throw new Error("Expected state groups.");
}

describe("parseBlueprint", () => {
  it("accepts a derived blueprint and its JSON round trip", () => {
    expect(parseBlueprint(valid)).toBe(valid);
    expect(parseBlueprint(JSON.parse(JSON.stringify(valid)))).toStrictEqual(
      valid,
    );
  });

  /** `valid` as an older schema version wrote it. */
  const older = (
    schemaVersion: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8,
  ): Record<string, unknown> => {
    const copy = changed(["network"], remove) as Record<string, unknown> & {
      target: Record<string, unknown>;
    };
    copy["schemaVersion"] = schemaVersion;
    copy["limitations"] = [];
    if (schemaVersion <= 7) {
      delete copy["motion"];
    }
    if (schemaVersion <= 6) {
      delete copy.target["section"];
    }
    if (schemaVersion <= 5) {
      delete copy["states"];
    }
    if (schemaVersion <= 4) {
      delete copy["components"];
    }
    if (schemaVersion <= 3) {
      delete copy["accessibility"];
    }
    if (schemaVersion <= 2) {
      delete copy["tokens"];
    }
    if (schemaVersion === 1) {
      delete copy["layout"];
    }
    return copy;
  };

  it("accepts a blueprint of schema version 1, which has no layout, as it is", () => {
    const version1 = older(1);

    expect(parseBlueprint(version1)).toBe(version1);
  });

  it("accepts a blueprint of schema version 2, which has no tokens, as it is", () => {
    const version2 = older(2);

    expect(parseBlueprint(version2)).toBe(version2);
  });

  it("accepts a blueprint of schema version 3, which has no accessibility, as it is", () => {
    const version3 = older(3);

    expect(parseBlueprint(version3)).toBe(version3);
  });

  it("accepts a blueprint of schema version 4, which has no components, as it is", () => {
    const version4 = older(4);

    expect(parseBlueprint(version4)).toBe(version4);
    version4["accessibility"] = null;
    expect(parseBlueprint(version4)).toBe(version4);
  });

  it("accepts a blueprint of schema version 5, which has no states, as it is", () => {
    const version5 = older(5);

    expect(parseBlueprint(version5)).toBe(version5);
  });

  it("accepts a blueprint of schema version 6, which has no section, as it is", () => {
    const version6 = older(6);

    expect(parseBlueprint(version6)).toBe(version6);
  });

  it("accepts a blueprint of schema version 7, which has no motion, as it is", () => {
    const version7 = older(7);

    expect(parseBlueprint(version7)).toBe(version7);
  });

  it("accepts a blueprint of schema version 8, which has no network, as it is", () => {
    const version8 = older(8);

    expect(parseBlueprint(version8)).toBe(version8);
  });

  it.each(["network_truncated", "network_not_captured"])(
    "takes %s only from schema version 9",
    (limitation) => {
      const version8 = older(8);
      version8["limitations"] = [limitation];

      expect(rejection(version8).code).toBe("invalid_blueprint");
      expect(
        parseBlueprint(changed(["limitations"], [limitation])),
      ).toBeDefined();
    },
  );

  it.each(["motion_truncated", "running_animations_not_captured"])(
    "takes %s only from schema version 8",
    (limitation) => {
      for (const version of [6, 7] as const) {
        const previous = older(version);
        previous["limitations"] = [limitation];

        expect(rejection(previous).code).toBe("invalid_blueprint");
      }
      expect(
        parseBlueprint(changed(["limitations"], [limitation])),
      ).toBeDefined();
    },
  );

  it("holds motion of every kind, to check it entry by entry", () => {
    expect(valid.schemaVersion).toBe(9);
    expect(motion.transitions.groups).toHaveLength(1);
    expect(motion.animations.groups).toHaveLength(1);
    expect(motion.keyframes).toHaveLength(1);
    expect(motion.running?.groups).toHaveLength(1);
    expect(motion.durations).toHaveLength(4);
    expect(motion.easings).toHaveLength(3);
    expect(motion.reducedMotion).toStrictEqual({ rules: 1 });
  });

  it("holds a network of every kind of request, to check it entry by entry", () => {
    expect(network).toStrictEqual({
      requests: 8,
      bytes: 17_600,
      inline: 1,
      redirects: 1,
      types: {
        document: { requests: 1, refused: 0, bytes: 5000 },
        stylesheet: { requests: 1, refused: 0, bytes: 2000 },
        script: { requests: 1, refused: 0, bytes: 9000 },
        image: { requests: 3, refused: 1, bytes: 1500 },
        font: { requests: 1, refused: 0, bytes: 0 },
        media: { requests: 0, refused: 0, bytes: 0 },
        fetch: { requests: 0, refused: 0, bytes: 0 },
        xhr: { requests: 1, refused: 0, bytes: 100 },
        websocket: { requests: 0, refused: 0, bytes: 0 },
        other: { requests: 0, refused: 0, bytes: 0 },
      },
      statuses: {
        "2xx": 4,
        "3xx": 1,
        "4xx": 1,
        "5xx": 0,
        other: 0,
        failed: 0,
        refused: 1,
        pending: 1,
      },
      protocols: { "http/1.1": 1, h2: 4, h3: 1, other: 0 },
      origins: [
        {
          origin: "https://cdn.example",
          firstParty: false,
          requests: 2,
          bytes: 9000,
        },
        {
          origin: "https://app.example",
          firstParty: true,
          requests: 5,
          bytes: 8600,
        },
      ],
      largest: [
        {
          type: "script",
          origin: "https://cdn.example",
          path: "/lib.js",
          mimeType: "text/javascript",
          status: 200,
          bytes: 9000,
        },
        {
          type: "document",
          origin: "https://app.example",
          path: "/",
          mimeType: "text/html",
          status: 200,
          bytes: 5000,
        },
        {
          type: "stylesheet",
          origin: "https://app.example",
          path: "/site.css",
          mimeType: "text/css",
          status: 200,
          bytes: 2000,
        },
        {
          type: "image",
          origin: "https://app.example",
          path: "/new.png",
          mimeType: "image/png",
          status: 200,
          bytes: 1200,
        },
        {
          type: "image",
          origin: "https://app.example",
          path: "/old.png",
          mimeType: "",
          status: 301,
          bytes: 300,
        },
        {
          type: "xhr",
          origin: "https://app.example",
          path: "/missing",
          mimeType: "text/plain",
          status: 404,
          bytes: 100,
        },
      ],
    });
  });

  it("accepts a network that was not read, or of no requests", () => {
    expect(parseBlueprint(changed(["network"], null))).toBeDefined();
    const empty = {
      ...network,
      requests: 0,
      bytes: 0,
      redirects: 0,
      types: Object.fromEntries(
        Object.keys(network.types).map((type) => [
          type,
          { requests: 0, refused: 0, bytes: 0 },
        ]),
      ),
      statuses: Object.fromEntries(
        Object.keys(network.statuses).map((status) => [status, 0]),
      ),
      protocols: Object.fromEntries(
        Object.keys(network.protocols).map((protocol) => [protocol, 0]),
      ),
      origins: [],
      largest: [],
    };

    expect(parseBlueprint(changed(["network"], empty))).toBeDefined();
  });

  it("accepts motion whose sheets were not read, with nothing declared known", () => {
    const unread = changed(["motion", "keyframes"], null) as {
      motion: {
        animations: { groups: { animations: { declared: unknown }[] }[] };
        reducedMotion: unknown;
      };
    };
    unread.motion.reducedMotion = null;
    for (const group of unread.motion.animations.groups) {
      for (const animation of group.animations) {
        animation.declared = null;
      }
    }

    expect(parseBlueprint(unread)).toBe(unread);
    unread.motion.reducedMotion = { rules: 0 };
    expect(rejection(unread).code).toBe("invalid_blueprint");
  });

  it("accepts motion whose running animations were not read", () => {
    const unread = changed(["motion", "running"], null) as Record<
      string,
      unknown
    >;
    unread["limitations"] = ["running_animations_not_captured"];

    expect(parseBlueprint(unread)).toBe(unread);
  });

  it("accepts animations that play for ever, and fractional iterations", () => {
    for (const iterations of [null, 0, 2.5, blueprintLimits.motionTime]) {
      expect(
        parseBlueprint(
          changed(
            [...animationPath, "animations", 0, "iterations"],
            iterations,
          ),
        ),
      ).toBeDefined();
    }
    expect(
      parseBlueprint(
        changed([...transitionPath, "transitions", 1, "delay"], -50),
      ),
    ).toBeDefined();
  });

  /** `valid` as a blueprint of a section. */
  const sectioned = (): Record<string, unknown> => {
    const copy = changed(["target", "section"], {
      selector: "main > .card",
      matches: 2,
      box: { x: 0, y: 900, width: 1280, height: 400 },
    }) as { coverage: { notCovered: string[] } };
    copy.coverage.notCovered.push("outside_section");
    return copy;
  };

  it("accepts a blueprint of a section, which does not cover the rest of the page", () => {
    const section = sectioned();

    expect(parseBlueprint(section)).toBe(section);
    expect(valid.target.section).toBeNull();
    expect(valid.coverage.notCovered).not.toContain("outside_section");
  });

  it("takes a section only with outside_section, and outside_section only with a section", () => {
    const withoutCoverage = sectioned() as {
      coverage: { notCovered: string[] };
    };
    withoutCoverage.coverage.notCovered.pop();
    const withoutSection = changed(
      ["coverage", "notCovered"],
      [...valid.coverage.notCovered, "outside_section"],
    );

    expect(rejection(withoutCoverage).code).toBe("invalid_blueprint");
    expect(rejection(withoutSection).code).toBe("invalid_blueprint");
  });

  it("takes a section and outside_section only from schema version 7", () => {
    const withSection = older(6) as { target: Record<string, unknown> };
    withSection.target["section"] = null;
    const withCoverage = older(6) as { coverage: { notCovered: string[] } };
    withCoverage.coverage.notCovered.push("outside_section");

    expect(rejection(withSection).code).toBe("invalid_blueprint");
    expect(rejection(withCoverage).code).toBe("invalid_blueprint");
  });

  it.each([
    ["an empty selector", "selector", ""],
    ["a selector over 300 characters", "selector", "a".repeat(301)],
    ["no match", "matches", 0],
    ["a fractional match count", "matches", 1.5],
    ["a negative width", "box", { x: 0, y: 0, width: -1, height: 1 }],
    ["a box with a missing field", "box", { x: 0, y: 0, width: 1 }],
  ])("rejects a section with %s", (_description, field, value) => {
    const section = sectioned() as {
      target: { section: Record<string, unknown> };
    };
    section.target.section[field] = value;

    expect(rejection(section).code).toBe("invalid_blueprint");
  });

  it("rejects a section with an extra field, and accepts one of 300 characters", () => {
    const extra = sectioned() as {
      target: { section: Record<string, unknown> };
    };
    extra.target.section["text"] = "x";
    const longest = sectioned() as {
      target: { section: Record<string, unknown> };
    };
    longest.target.section["selector"] = "a".repeat(300);

    expect(rejection(extra).code).toBe("invalid_blueprint");
    expect(parseBlueprint(longest)).toBe(longest);
  });

  it("accepts a blueprint whose states were not captured", () => {
    const uncaptured = changed(["states"], null) as Record<string, unknown>;
    uncaptured["limitations"] = ["states_not_captured"];

    expect(parseBlueprint(uncaptured)).toBe(uncaptured);
  });

  it.each(["states_not_captured", "states_truncated"])(
    "takes %s only from schema version 6",
    (limitation) => {
      const version5 = older(5);
      version5["limitations"] = [limitation];

      expect(rejection(version5).code).toBe("invalid_blueprint");
      expect(
        parseBlueprint(changed(["limitations"], [limitation])),
      ).toBeDefined();
    },
  );

  it("accepts a blueprint whose accessibility tree was not read", () => {
    const unread = changed(["accessibility"], null) as Record<string, unknown>;
    unread["limitations"] = ["accessibility_not_captured"];

    expect(parseBlueprint(unread)).toBe(unread);
  });

  it("takes components_truncated only from schema version 5", () => {
    const version4 = older(4);
    version4["limitations"] = ["components_truncated"];

    expect(rejection(version4).code).toBe("invalid_blueprint");
    expect(
      parseBlueprint(changed(["limitations"], ["components_truncated"])),
    ).toBeDefined();
  });

  it.each(["accessibility_not_captured", "accessibility_truncated"])(
    "takes %s only from schema version 4",
    (limitation) => {
      const version3 = older(3);
      version3["limitations"] = [limitation];

      expect(rejection(version3).code).toBe("invalid_blueprint");
      expect(
        parseBlueprint(changed(["limitations"], [limitation])),
      ).toBeDefined();
    },
  );

  it("takes layout_truncated only from schema version 2", () => {
    const version1 = older(1);
    version1["limitations"] = ["layout_truncated"];
    const version2 = older(2);
    version2["limitations"] = ["layout_truncated"];

    expect(rejection(version1).code).toBe("invalid_blueprint");
    expect(parseBlueprint(version2)).toBe(version2);
    expect(
      parseBlueprint(changed(["limitations"], ["layout_truncated"])),
    ).toBeDefined();
  });

  it("takes tokens_truncated only from schema version 3", () => {
    const version2 = older(2);
    version2["limitations"] = ["tokens_truncated"];

    expect(rejection(version2).code).toBe("invalid_blueprint");
    expect(
      parseBlueprint(changed(["limitations"], ["tokens_truncated"])),
    ).toBeDefined();
  });

  it("holds a layout with every kind of entry, to check them one by one", () => {
    expect(valid.schemaVersion).toBe(9);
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

  it("holds tokens with every kind of entry, to check them one by one", () => {
    const { tokens } = valid;
    expect(tokens.colors.text).toHaveLength(2);
    expect(tokens.colors.background).toHaveLength(1);
    expect(tokens.colors.border).toHaveLength(1);
    expect(tokens.typography.map((style) => style.usedBy)).toStrictEqual([
      ["body", "button"],
      [],
    ]);
    expect(tokens.spacing).toHaveLength(2);
    expect(tokens.radii).toHaveLength(1);
    expect(tokens.borderWidths).toHaveLength(1);
    expect(tokens.shadows).toHaveLength(1);
    expect(tokens.customProperties).toHaveLength(1);
  });

  it("holds accessibility with every kind of entry, to check them one by one", () => {
    if (valid.accessibility === null) {
      throw new Error("Expected accessibility.");
    }
    const { names, contrast, targets } = valid.accessibility;
    expect(names.examples.map((example) => example.box === null)).toStrictEqual(
      [true, false],
    );
    expect(contrast.examples).toHaveLength(1);
    expect(targets.examples).toHaveLength(1);
  });

  it("holds states with every field, to check them one by one", () => {
    const button = { x: 8, y: 68, width: 16, height: 16 };
    expect(valid.states).toStrictEqual({
      targets: 4,
      focusable: 1,
      hover: {
        changed: 4,
        groups: [
          {
            element: "article",
            role: null,
            component: "component-1",
            elements: 3,
            boxes: [0, 1, 2].map((index) => ({
              x: 308 * index,
              y: 260,
              width: 300,
              height: 200 + index,
            })),
            changes: [
              {
                property: "box-shadow",
                from: "none",
                to: "rgba(0, 0, 0, 0.3) 0px 4px 8px 0px",
              },
            ],
          },
          {
            element: "button",
            role: "button",
            component: null,
            elements: 1,
            boxes: [button],
            changes: [{ property: "color", from: "#000000", to: "#0000ff" }],
          },
        ],
        revealed: {
          elements: 1,
          boxes: [{ x: 8, y: 84, width: 120, height: 40 }],
        },
      },
      focus: {
        changed: 1,
        groups: [
          {
            element: "button",
            role: "button",
            component: null,
            elements: 1,
            boxes: [button],
            changes: [
              { property: "outline-style", from: "none", to: "solid" },
              { property: "outline-color", from: "#000000", to: "#0000ff" },
              { property: "outline-width", from: "0px", to: "3px" },
            ],
          },
        ],
        revealed: { elements: 0, boxes: [] },
      },
    });
  });

  it("accepts as many state groups and targets as their bounds", () => {
    const hover = ["states", "hover"];
    const groups = Array.from({ length: blueprintLimits.stateGroups }, () => ({
      element: "a",
      role: null,
      component: null,
      elements: 1,
      boxes: [{ x: 0, y: 0, width: 1, height: 1 }],
      changes: [{ property: "opacity", from: "1", to: "0.5" }],
    }));

    expect(
      parseBlueprint(
        changed(hover, {
          changed: groups.length,
          groups,
          revealed: { elements: 0, boxes: [] },
        }),
      ),
    ).toBeDefined();
    expect(
      parseBlueprint(
        changed(["states", "targets"], blueprintLimits.stateTargets),
      ),
    ).toBeDefined();
    expect(parseBlueprint(changed(["states", "focusable"], 4))).toBeDefined();
  });

  it("holds a component with every field, to check them one by one", () => {
    expect(valid.components).toStrictEqual({
      found: 1,
      items: [
        {
          id: "component-1",
          element: "article",
          role: null,
          outline: "article > (img)",
          classes: ["card"],
          instances: 3,
          elements: { min: 2, max: 2 },
          parents: { total: 1, grid: 1, flex: 0, other: 0 },
          width: { min: 300, max: 300 },
          height: { min: 200, max: 202 },
          boxes: [0, 1, 2].map((index) => ({
            x: 308 * index,
            y: 260,
            width: 300,
            height: 200 + index,
          })),
          styles: {
            backgroundColor: "#ffffff",
            color: "#000000",
            fontSize: "16px",
            fontWeight: "400",
            padding: "0px",
            borderWidth: "0px",
            borderRadius: "0px",
            boxShadow: "none",
          },
        },
      ],
    });
  });

  it.each(["card", "Card-1_x", "a", `a${"b".repeat(31)}`, "x12y34"])(
    "accepts the class name %s",
    (name) => {
      expect(
        parseBlueprint(changed(["components", "items", 0, "classes"], [name])),
      ).toBeDefined();
    },
  );

  it.each([
    "",
    "1card",
    "-card",
    "_card",
    "card name",
    "card:hover",
    "carté",
    `a${"b".repeat(32)}`,
    "user-48213",
    "x123",
    1,
  ])("rejects the class name %j", (name) => {
    expect(
      rejection(changed(["components", "items", 0, "classes"], [name])).code,
    ).toBe("invalid_blueprint");
  });

  it("rejects a component of two instances, even with as many boxes", () => {
    const [first] = valid.components.items;
    if (first === undefined) {
      throw new Error("Expected a component.");
    }
    const withInstances = (instances: number) =>
      changed(["components", "items", 0], {
        ...first,
        instances,
        boxes: first.boxes.slice(0, instances),
      });

    expect(() => parseBlueprint(withInstances(3))).not.toThrow();
    expect(rejection(withInstances(2)).code).toBe("invalid_blueprint");
  });

  it("accepts as many components as its bound", () => {
    const [first] = valid.components.items;
    const items = Array.from(
      { length: blueprintLimits.components },
      (_, index) => ({ ...first, id: `component-${String(index + 1)}` }),
    );

    expect(
      parseBlueprint(changed(["components"], { found: items.length, items })),
    ).toBeDefined();
  });

  it.each([
    ["no components", { found: 0, items: [] }],
    ["more found than listed", { found: 30, items: [] }],
  ])("accepts %s", (_description, components) => {
    expect(parseBlueprint(changed(["components"], components))).toBeDefined();
  });

  it.each(["--a", "--A-b_9", "---", `--${"x".repeat(98)}`])(
    "accepts the custom property name %s",
    (name) => {
      expect(
        parseBlueprint(
          changed(["tokens", "customProperties", 0, "name"], name),
        ),
      ).toBeDefined();
    },
  );

  it.each([
    "--",
    "-a",
    "a",
    "--é",
    "--a b",
    "--a:b",
    "--a\\:b",
    `--${"x".repeat(99)}`,
    "",
    1,
  ])("rejects the custom property name %j", (name) => {
    expect(
      rejection(changed(["tokens", "customProperties", 0, "name"], name)).code,
    ).toBe("invalid_blueprint");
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
    ["a newer schema version", ["schemaVersion"], 10],
    ["version 7 with motion", ["schemaVersion"], 7],
    ["version 8 with network", ["schemaVersion"], 8],
    ["version 9 without network", ["network"], remove],
    ["an extra network field", ["network", "cookies"], []],
    ["requests beyond the bound", ["network", "requests"], 5001],
    ["requests not counted by type", ["network", "requests"], 9],
    [
      "a type counting a request twice",
      ["network", "types", "document", "requests"],
      2,
    ],
    [
      "requests beyond the bound, every count agreeing",
      ["network"],
      {
        ...network,
        requests: blueprintLimits.networkRequests + 1,
        types: {
          ...network.types,
          other: {
            requests: blueprintLimits.networkRequests + 1 - network.requests,
            refused: 0,
            bytes: 0,
          },
        },
        statuses: {
          ...network.statuses,
          other: blueprintLimits.networkRequests + 1 - network.requests,
        },
      },
    ],
    ["fractional bytes", ["network", "bytes"], 17600.5],
    ["bytes not counted by type", ["network", "bytes"], 17601],
    ["negative inline resources", ["network", "inline"], -1],
    ["a missing type", ["network", "types", "media"], remove],
    [
      "an unknown type",
      ["network", "types", "beacon"],
      { requests: 0, refused: 0, bytes: 0 },
    ],
    [
      "more refused than requests of a type",
      ["network", "types"],
      {
        ...network.types,
        image: { requests: 3, refused: 0, bytes: 1500 },
        font: { requests: 0, refused: 1, bytes: 0 },
        fetch: { requests: 1, refused: 0, bytes: 0 },
      },
    ],
    [
      "refused requests the statuses do not count",
      ["network", "types", "image", "refused"],
      0,
    ],
    ["statuses not counting every request", ["network", "statuses", "2xx"], 3],
    ["an unknown status", ["network", "statuses", "1xx"], 0],
    [
      "more responses by protocol than requests",
      ["network", "protocols", "other"],
      3,
    ],
    ["more redirects than 3xx statuses", ["network", "redirects"], 2],
    [
      "an origin with a path",
      [...originPath, "origin"],
      "https://cdn.example/x",
    ],
    [
      "an origin in uppercase",
      [...originPath, "origin"],
      "https://CDN.example",
    ],
    ["an origin of no requests", [...originPath, "requests"], 0],
    ["two first-party origins", [...originPath, "firstParty"], true],
    ["a repeated origin", [...originPath, "origin"], "https://app.example"],
    ["origins holding a refused request", [...originPath, "requests"], 3],
    ["origins holding more bytes than read", [...originPath, "bytes"], 9001],
    [
      "more origins than the bound",
      ["network", "origins"],
      Array.from({ length: blueprintLimits.networkOrigins + 1 }, (_, at) => ({
        origin: `https://host-${String(at)}.example`,
        firstParty: false,
        requests: 1,
        bytes: 0,
      })),
    ],
    ["a relative resource path", [...resourcePath, "path"], "lib.js"],
    [
      "a resource path beyond the bound",
      [...resourcePath, "path"],
      `/${"x".repeat(blueprintLimits.networkPathLength)}`,
    ],
    [
      "a MIME type beyond the bound",
      [...resourcePath, "mimeType"],
      "x".repeat(blueprintLimits.mimeTypeLength + 1),
    ],
    ["a status below 100", [...resourcePath, "status"], 99],
    ["a status above 599", [...resourcePath, "status"], 600],
    ["a resource of no bytes", [...resourcePath, "bytes"], 0],
    ["a resource larger than the total", [...resourcePath, "bytes"], 17601],
    ["a resource of an unknown type", [...resourcePath, "type"], "beacon"],
    [
      "more resources than the bound",
      ["network", "largest"],
      Array.from(
        { length: blueprintLimits.networkResources + 1 },
        () => network.largest[0],
      ),
    ],
    ["version 8 without motion", ["motion"], remove],
    ["motion that is null", ["motion"], null],
    ["an extra motion field", ["motion", "views"], []],
    [
      "transitions without a count",
      ["motion", "transitions", "elements"],
      remove,
    ],
    [
      "fewer transitioned elements than grouped",
      ["motion", "transitions", "elements"],
      0,
    ],
    [
      "fewer animated elements than grouped",
      ["motion", "animations", "elements"],
      2,
    ],
    [
      "more transition groups than the bound",
      ["motion", "transitions"],
      {
        elements: blueprintLimits.motionGroups + 1,
        groups: Array.from(
          { length: blueprintLimits.motionGroups + 1 },
          () => motion.transitions.groups[0],
        ),
      },
    ],
    ["a transition group of no elements", [...transitionPath, "elements"], 0],
    [
      "a transition group with fewer boxes than it can list",
      [...transitionPath, "boxes"],
      [],
    ],
    [
      "a transition group with more boxes than elements",
      [...transitionPath, "boxes"],
      [firstBox, firstBox],
    ],
    [
      "a transition group without transitions",
      [...transitionPath, "transitions"],
      [],
    ],
    [
      "more transitions than the bound",
      [...transitionPath, "transitions"],
      Array.from(
        { length: blueprintLimits.motionEntries + 1 },
        () => motion.transitions.groups[0]?.transitions[0],
      ),
    ],
    [
      "a transition of no duration",
      [...transitionPath, "transitions", 0, "duration"],
      0,
    ],
    [
      "a fractional duration",
      [...transitionPath, "transitions", 0, "duration"],
      0.5,
    ],
    [
      "a delay beyond the bound",
      [...transitionPath, "transitions", 0, "delay"],
      -blueprintLimits.motionTime - 1,
    ],
    [
      "a duration as text",
      [...transitionPath, "transitions", 0, "duration"],
      "200ms",
    ],
    [
      "an easing beyond its bound",
      [...transitionPath, "transitions", 0, "easing"],
      "x".repeat(blueprintLimits.styleValueLength + 1),
    ],
    [
      "a transition without a property",
      [...transitionPath, "transitions", 0, "property"],
      remove,
    ],
    ["a transition group with a role", [...transitionPath, "role"], null],
    ["a component that is not one", [...transitionPath, "component"], "card"],
    [
      "an animation group without animations",
      [...animationPath, "animations"],
      [],
    ],
    [
      "a negative animation duration",
      [...animationPath, "animations", 0, "duration"],
      -1,
    ],
    [
      "negative iterations",
      [...animationPath, "animations", 0, "iterations"],
      -1,
    ],
    [
      "iterations beyond the bound",
      [...animationPath, "animations", 0, "iterations"],
      blueprintLimits.motionTime + 1,
    ],
    [
      "infinite iterations as text",
      [...animationPath, "animations", 0, "iterations"],
      "infinite",
    ],
    [
      "an unknown direction",
      [...animationPath, "animations", 0, "direction"],
      "sideways",
    ],
    [
      "an unknown fill mode",
      [...animationPath, "animations", 0, "fillMode"],
      "always",
    ],
    [
      "an unknown play state",
      [...animationPath, "animations", 0, "playState"],
      "stopped",
    ],
    [
      "declared keyframes unknown while the sheets were read",
      [...animationPath, "animations", 0, "declared"],
      null,
    ],
    [
      "declared keyframes as text",
      [...animationPath, "animations", 0, "declared"],
      "yes",
    ],
    [
      "an animation group with more boxes than elements",
      [...animationPath, "boxes"],
      [firstBox, firstBox, firstBox, firstBox],
    ],
    [
      "more keyframes than the bound",
      ["motion", "keyframes"],
      Array.from({ length: blueprintLimits.keyframes + 1 }, (_, index) => ({
        name: `k${String(index)}`,
        steps: [],
      })),
    ],
    [
      "keyframes named twice",
      ["motion", "keyframes"],
      [motion.keyframes?.[0], motion.keyframes?.[0]],
    ],
    [
      "more steps than the bound",
      ["motion", "keyframes", 0, "steps"],
      Array.from(
        { length: blueprintLimits.keyframeSteps + 1 },
        () => motion.keyframes?.[0]?.steps[0],
      ),
    ],
    [
      "a step without offsets",
      ["motion", "keyframes", 0, "steps", 0, "offsets"],
      [],
    ],
    [
      "an offset above 100",
      ["motion", "keyframes", 0, "steps", 0, "offsets"],
      [101],
    ],
    [
      "a negative offset",
      ["motion", "keyframes", 0, "steps", 0, "offsets"],
      [-1],
    ],
    [
      "an offset as text",
      ["motion", "keyframes", 0, "steps", 0, "offsets"],
      ["50%"],
    ],
    [
      "more offsets than the bound",
      ["motion", "keyframes", 0, "steps", 0, "offsets"],
      Array.from({ length: blueprintLimits.keyframeSteps + 1 }, () => 0),
    ],
    [
      "more declarations than the bound",
      ["motion", "keyframes", 0, "steps", 0, "declarations"],
      Array.from({ length: blueprintLimits.keyframeDeclarations + 1 }, () => ({
        property: "opacity",
        value: "0",
      })),
    ],
    [
      "a declaration value beyond its bound",
      ["motion", "keyframes", 0, "steps", 0, "declarations", 0, "value"],
      "x".repeat(blueprintLimits.styleValueLength + 1),
    ],
    [
      "a declaration with a priority",
      ["motion", "keyframes", 0, "steps", 0, "declarations", 0, "important"],
      false,
    ],
    [
      "running animations without a count",
      ["motion", "running", "webAnimations"],
      remove,
    ],
    [
      "fewer Web Animations than grouped",
      ["motion", "running", "webAnimations"],
      0,
    ],
    [
      "more running animations than the bound",
      ["motion", "running", "cssTransitions"],
      blueprintLimits.runningAnimations,
    ],
    [
      "a Web Animation group without a timing",
      ["motion", "running", "groups", 0, "timing"],
      remove,
    ],
    [
      "a Web Animation group with a name",
      ["motion", "running", "groups", 0, "timing", "name"],
      "fade",
    ],
    [
      "a Web Animation group with an unknown fill mode",
      ["motion", "running", "groups", 0, "timing", "fillMode"],
      "always",
    ],
    [
      "a duration used by no element",
      ["motion", "durations", 0, "elements"],
      0,
    ],
    [
      "a zero duration on the scale",
      ["motion", "durations", 0, "milliseconds"],
      0,
    ],
    [
      "a duration listed twice",
      ["motion", "durations"],
      [motion.durations[0], motion.durations[0]],
    ],
    [
      "more durations than the bound",
      ["motion", "durations"],
      Array.from({ length: blueprintLimits.motionScale + 1 }, (_, index) => ({
        milliseconds: index + 1,
        elements: 1,
      })),
    ],
    [
      "an easing listed twice",
      ["motion", "easings"],
      [motion.easings[0], motion.easings[0]],
    ],
    [
      "a negative reduced-motion count",
      ["motion", "reducedMotion", "rules"],
      -1,
    ],
    [
      "reduced-motion rules unknown while the sheets were read",
      ["motion", "reducedMotion"],
      null,
    ],
    ["version 6 with a section", ["schemaVersion"], 6],
    ["version 1 with a layout and tokens", ["schemaVersion"], 1],
    ["version 2 with tokens", ["schemaVersion"], 2],
    ["version 3 with accessibility", ["schemaVersion"], 3],
    ["version 4 with components", ["schemaVersion"], 4],
    ["version 5 with states", ["schemaVersion"], 5],
    ["version 6 without a layout", ["layout"], remove],
    ["version 6 without tokens", ["tokens"], remove],
    ["version 6 without accessibility", ["accessibility"], remove],
    ["version 6 without components", ["components"], remove],
    ["version 6 without states", ["states"], remove],
    ["components that are null", ["components"], null],
    ["more targets than the bound", ["states", "targets"], 501],
    ["more focusable elements than targets", ["states", "focusable"], 5],
    ["a negative target count", ["states", "targets"], -1],
    ["an extra state", ["states", "active"], states.focus],
    [
      "a state without revealed elements",
      ["states", "focus", "revealed"],
      remove,
    ],
    ["fewer changed elements than grouped", ["states", "hover", "changed"], 3],
    [
      "more state groups than the bound",
      ["states", "hover"],
      {
        changed: blueprintLimits.stateGroups + 1,
        groups: Array.from({ length: blueprintLimits.stateGroups + 1 }, () => ({
          ...buttonGroup,
          elements: 1,
          boxes: buttonGroup.boxes.slice(0, 1),
        })),
        revealed: { elements: 0, boxes: [] },
      },
    ],
    ["a group of no elements", [...firstGroup, "elements"], 0],
    ["a group with fewer boxes than it can list", [...firstGroup, "boxes"], []],
    [
      "a group with more boxes than elements",
      [...buttonPath, "boxes"],
      [buttonGroup.boxes[0], buttonGroup.boxes[0]],
    ],
    ["a group without changes", [...buttonPath, "changes"], []],
    [
      "a change to the same value",
      [...buttonPath, "changes", 0, "to"],
      "#000000",
    ],
    [
      "a change of another property",
      [...buttonPath, "changes", 0, "property"],
      "transform",
    ],
    [
      "changes out of order",
      [...focusPath, "changes"],
      focusGroup.changes.toReversed(),
    ],
    [
      "a property changed twice",
      [...buttonPath, "changes"],
      [buttonGroup.changes[0], buttonGroup.changes[0]],
    ],
    ["a component that is not one", [...firstGroup, "component"], "card"],
    ["a role that is not counted", [...buttonPath, "role"], "presentation"],
    [
      "a value beyond its bound",
      [...buttonPath, "changes", 0, "to"],
      "x".repeat(blueprintLimits.styleValueLength + 1),
    ],
    ["an extra group field", [...buttonPath, "text"], "Buy"],
    [
      "revealed elements with fewer boxes than they can list",
      ["states", "hover", "revealed", "boxes"],
      [],
    ],
    [
      "revealed elements with more boxes than elements",
      ["states", "focus", "revealed", "boxes"],
      [{ x: 0, y: 0, width: 1, height: 1 }],
    ],
    ["components without a count", ["components", "found"], remove],
    ["fewer found than listed", ["components", "found"], 0],
    [
      "too many components",
      ["components", "items"],
      Array.from({ length: blueprintLimits.components + 1 }, (_, index) => ({
        ...valid.components.items[0],
        id: `component-${String(index + 1)}`,
      })),
    ],
    ["an extra component field", ["components", "items", 0, "name"], "Card"],
    [
      "a component numbered out of rank",
      ["components", "items", 0, "id"],
      "component-2",
    ],
    ["a component without an id", ["components", "items", 0, "id"], remove],
    [
      "an unknown component role",
      ["components", "items", 0, "role"],
      "generic",
    ],
    [
      "an outline too long",
      ["components", "items", 0, "outline"],
      "x".repeat(blueprintLimits.outlineLength + 1),
    ],
    [
      "too many class names",
      ["components", "items", 0, "classes"],
      ["a", "b", "c", "d"],
    ],
    ["repeated class names", ["components", "items", 0, "classes"], ["a", "a"]],
    ["two instances", ["components", "items", 0, "instances"], 2],
    [
      "one element per instance",
      ["components", "items", 0, "elements", "min"],
      1,
    ],
    [
      "elements whose least is above their greatest",
      ["components", "items", 0, "elements", "min"],
      3,
    ],
    [
      "a width whose least is above its greatest",
      ["components", "items", 0, "width", "min"],
      301,
    ],
    ["a negative height", ["components", "items", 0, "height", "min"], -1],
    [
      "parents that do not add up",
      ["components", "items", 0, "parents", "total"],
      2,
    ],
    [
      "more parents than instances",
      ["components", "items", 0, "parents"],
      { total: 4, grid: 4, flex: 0, other: 0 },
    ],
    [
      "fewer boxes than instances allow",
      ["components", "items", 0, "boxes"],
      [],
    ],
    [
      "a component style that is not text",
      ["components", "items", 0, "styles", "padding"],
      0,
    ],
    [
      "an unknown component style",
      ["components", "items", 0, "styles", "margin"],
      "0px",
    ],
    ["accessibility that is not an object", ["accessibility"], []],
    ["an unknown role", ["accessibility", "roles", "generic"], 1],
    ["a missing role count", ["accessibility", "roles", "search"], remove],
    ["a negative role count", ["accessibility", "roles", "link"], -1],
    [
      "a generic widget of a role that is not interactive",
      ["accessibility", "genericWidgets", "heading"],
      1,
    ],
    [
      "a name count of a role that needs none",
      ["accessibility", "names", "named", "heading"],
      1,
    ],
    [
      "a missing unnamed count",
      ["accessibility", "names", "unnamed", "button"],
      remove,
    ],
    [
      "an unknown name source",
      ["accessibility", "names", "sources", "title"],
      1,
    ],
    [
      "an unnamed example of a role that needs no name",
      ["accessibility", "names", "examples", 0, "role"],
      "heading",
    ],
    [
      "an unnamed example without a box",
      ["accessibility", "names", "examples", 0, "box"],
      remove,
    ],
    [
      "an unnamed example with a fractional box",
      ["accessibility", "names", "examples", 1, "box", "x"],
      0.5,
    ],
    [
      "an unnamed example with a name",
      ["accessibility", "names", "examples", 0, "name"],
      "Home",
    ],
    [
      "too many unnamed examples",
      ["accessibility", "names", "examples"],
      Array.from({ length: blueprintLimits.accessibilityExamples + 1 }, () => ({
        role: "button",
        element: "div",
        box: null,
      })),
    ],
    [
      "five heading levels",
      ["accessibility", "headings", "levels"],
      [0, 0, 0, 0, 0],
    ],
    [
      "seven heading levels",
      ["accessibility", "headings", "levels"],
      [0, 0, 0, 0, 0, 0, 0],
    ],
    [
      "a fractional heading count",
      ["accessibility", "headings", "levels", 0],
      0.5,
    ],
    ["a negative skip count", ["accessibility", "headings", "skipped"], -1],
    [
      "a missing count of large text",
      ["accessibility", "contrast", "below", "large"],
      remove,
    ],
    [
      "an unknown count that is not one",
      ["accessibility", "contrast", "unknown"],
      "1",
    ],
    [
      "a ratio below 1",
      ["accessibility", "contrast", "examples", 0, "ratio"],
      0.99,
    ],
    [
      "a ratio above 21",
      ["accessibility", "contrast", "examples", 0, "ratio"],
      21.01,
    ],
    [
      "a ratio with three decimals",
      ["accessibility", "contrast", "examples", 0, "ratio"],
      2.321,
    ],
    [
      "a color that is not #rrggbb",
      ["accessibility", "contrast", "examples", 0, "color"],
      "rgb(0, 0, 0)",
    ],
    [
      "an uppercase background",
      ["accessibility", "contrast", "examples", 0, "background"],
      "#FFFFFF",
    ],
    [
      "a contrast example without a box",
      ["accessibility", "contrast", "examples", 0, "box"],
      null,
    ],
    [
      "a size that is not a boolean",
      ["accessibility", "contrast", "examples", 0, "large"],
      "no",
    ],
    [
      "a contrast example with text",
      ["accessibility", "contrast", "examples", 0, "text"],
      "low",
    ],
    [
      "a small target of a role that is not interactive",
      ["accessibility", "targets", "small", "image"],
      1,
    ],
    [
      "a small target without a box",
      ["accessibility", "targets", "examples", 0, "box"],
      null,
    ],
    [
      "a small target of an unknown role",
      ["accessibility", "targets", "examples", 0, "role"],
      "image",
    ],
    [
      "an element name that is too long",
      ["accessibility", "targets", "examples", 0, "element"],
      "x".repeat(blueprintLimits.styleValueLength + 1),
    ],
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
    ["an unknown palette role", ["tokens", "colors", "accent"], []],
    ["a missing palette role", ["tokens", "colors", "border"], remove],
    ["an unused color", ["tokens", "colors", "text", 0, "elements"], 0],
    [
      "too many colors of a role",
      ["tokens", "colors", "background"],
      Array.from({ length: blueprintLimits.paletteColors + 1 }, (_, index) => ({
        value: `#00000${String(index % 10)}`,
        elements: 1,
      })),
    ],
    [
      "a text style no element uses",
      ["tokens", "typography", 0, "elements"],
      0,
    ],
    [
      "a text style used by an unknown element",
      ["tokens", "typography", 0, "usedBy"],
      ["div"],
    ],
    [
      "a text style used twice by one element",
      ["tokens", "typography", 0, "usedBy"],
      ["body", "body"],
    ],
    [
      "a text style without letter spacing",
      ["tokens", "typography", 0, "letterSpacing"],
      remove,
    ],
    [
      "a text style value beyond the bound",
      ["tokens", "typography", 0, "fontFamily"],
      "x".repeat(blueprintLimits.styleValueLength + 1),
    ],
    [
      "too many text styles",
      ["tokens", "typography"],
      Array.from(
        { length: blueprintLimits.textStyles + 1 },
        () => valid.tokens.typography[0],
      ),
    ],
    ["an unused spacing step", ["tokens", "spacing", 0, "uses"], 0],
    [
      "too many spacing steps",
      ["tokens", "spacing"],
      Array.from({ length: blueprintLimits.spacingScale + 1 }, (_, index) => ({
        value: `${String(index + 1)}px`,
        uses: 1,
      })),
    ],
    [
      "a radius counted by uses",
      ["tokens", "radii", 0],
      { value: "8px", uses: 1 },
    ],
    [
      "too many radii",
      ["tokens", "radii"],
      Array.from({ length: blueprintLimits.radii + 1 }, () => ({
        value: "8px",
        elements: 1,
      })),
    ],
    [
      "a border width counted by elements",
      ["tokens", "borderWidths", 0],
      { value: "1px", elements: 1 },
    ],
    [
      "too many border widths",
      ["tokens", "borderWidths"],
      Array.from({ length: blueprintLimits.borderWidths + 1 }, () => ({
        value: "1px",
        uses: 1,
      })),
    ],
    ["an unused shadow", ["tokens", "shadows", 0, "elements"], 0],
    [
      "too many shadows",
      ["tokens", "shadows"],
      Array.from({ length: blueprintLimits.shadows + 1 }, () => ({
        value: "none",
        elements: 1,
      })),
    ],
    [
      "a custom property value beyond the bound",
      ["tokens", "customProperties", 0, "value"],
      "x".repeat(blueprintLimits.styleValueLength + 1),
    ],
    [
      "a custom property without a value",
      ["tokens", "customProperties", 0, "value"],
      remove,
    ],
    [
      "a custom property listed twice",
      ["tokens", "customProperties"],
      [
        { name: "--a", value: "1" },
        { name: "--a", value: "2" },
      ],
    ],
    [
      "too many custom properties",
      ["tokens", "customProperties"],
      Array.from(
        { length: blueprintLimits.customProperties + 1 },
        (_, index) => ({ name: `--p${String(index)}`, value: "1" }),
      ),
    ],
    [
      "custom properties that are not a list",
      ["tokens", "customProperties"],
      {},
    ],
    ["an extra token list", ["tokens", "fonts"], []],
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
