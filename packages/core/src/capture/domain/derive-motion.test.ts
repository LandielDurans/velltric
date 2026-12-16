import { describe, expect, it } from "vitest";

import { blueprintLimits, type MotionValues } from "./blueprint.js";
import {
  deriveMotion,
  listItems,
  type MotionElement,
  type MotionSource,
  type RunningAnimation,
} from "./derive-motion.js";
import { encodeUtf8 } from "./sanitize.js";

/** The computed motion values of an element that declares none. */
const still: MotionValues = {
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
};

const element = (
  name: string,
  values: Partial<MotionValues> = {},
  x = 0,
): MotionElement => ({
  name,
  box: { x, y: 10, width: 100, height: 20 },
  ...still,
  ...values,
});

const fade: Partial<MotionValues> = {
  animationName: "fade",
  animationDuration: "0.6s",
  animationTimingFunction: "ease-out",
  animationDelay: "200ms",
  animationFillMode: "both",
};

/** Marks what it cleans, so that a test sees every value is cleaned. */
const clean = (raw: string) => raw.replace(/secret/g, "[redacted]");

const derive = (overrides: Partial<MotionSource> = {}) =>
  deriveMotion({
    elements: [],
    running: { animations: [], truncated: false },
    css: [],
    components: new Map(),
    clean,
    ...overrides,
  });

const running = (
  type: RunningAnimation["type"],
  styled: number,
  overrides: Partial<RunningAnimation> = {},
): RunningAnimation => ({
  type,
  styled,
  duration: 800,
  delay: 0,
  iterations: 1,
  easing: "ease-in",
  direction: "normal",
  fill: "none",
  playState: "running",
  ...overrides,
});

describe("listItems", () => {
  it.each([
    ["a", ["a"]],
    ["a, b", ["a", "b"]],
    ["", [""]],
    [
      "cubic-bezier(0.4, 0, 0.2, 1), steps(4, end)",
      ["cubic-bezier(0.4, 0, 0.2, 1)", "steps(4, end)"],
    ],
    ['"a, b", c', ['"a, b"', "c"]],
    ["'a\\', b', c", ["'a\\', b'", "c"]],
    ["linear(0, 0.5 50%, 1), ease", ["linear(0, 0.5 50%, 1)", "ease"]],
    ["[a, b], c", ["[a, b]", "c"]],
    ["a), b", ["a)", "b"]],
    // What a backslash escapes splits nothing and opens no string.
    ["a\\,b, c", ["a\\,b", "c"]],
    ['a\\"b, c', ['a\\"b', "c"]],
    ["a\\(, b", ["a\\(", "b"]],
  ])("splits %j", (value, items) => {
    expect(listItems(value)).toStrictEqual(items);
  });
});

describe("deriveMotion transitions", () => {
  it("reads each element's transitions, repeating shorter lists as CSS does", () => {
    const { motion, truncated } = derive({
      elements: [
        element("BODY"),
        element("BUTTON", {
          transitionProperty: "background-color, transform, opacity",
          transitionDuration: "0.2s, 150ms",
          transitionTimingFunction: "ease-out, cubic-bezier(0.4, 0, 0.2, 1)",
          transitionDelay: "0s, -0.05s",
        }),
      ],
    });

    expect(truncated).toBe(false);
    expect(motion.transitions).toStrictEqual({
      elements: 1,
      groups: [
        {
          element: "button",
          component: null,
          elements: 1,
          boxes: [{ x: 0, y: 10, width: 100, height: 20 }],
          transitions: [
            {
              property: "background-color",
              duration: 200,
              delay: 0,
              easing: "ease-out",
            },
            {
              property: "transform",
              duration: 150,
              delay: -50,
              easing: "cubic-bezier(0.4, 0, 0.2, 1)",
            },
            {
              property: "opacity",
              duration: 200,
              delay: 0,
              easing: "ease-out",
            },
          ],
        },
      ],
    });
  });

  it.each<[string, Partial<MotionValues>]>([
    ["the default transition", {}],
    ["no property", { transitionProperty: "none", transitionDuration: "1s" }],
    ["NONE", { transitionProperty: "NONE", transitionDuration: "1s" }],
    ["no duration", { transitionProperty: "color", transitionDuration: "0s" }],
    [
      "a duration under half a millisecond",
      { transitionProperty: "color", transitionDuration: "0.0004s" },
    ],
    [
      "a negative duration",
      { transitionProperty: "color", transitionDuration: "-1s" },
    ],
    [
      "a duration not read",
      { transitionProperty: "color", transitionDuration: "fast" },
    ],
    [
      "a delay not read",
      {
        transitionProperty: "color",
        transitionDuration: "1s",
        transitionDelay: "1",
      },
    ],
    [
      "no easing",
      {
        transitionProperty: "color",
        transitionDuration: "1s",
        transitionTimingFunction: "",
      },
    ],
    [
      "an empty property",
      { transitionProperty: ", ", transitionDuration: "1s" },
    ],
  ])("reads no transition from %s", (_description, values) => {
    const { motion } = derive({ elements: [element("A", values)] });

    expect(motion.transitions).toStrictEqual({ elements: 0, groups: [] });
  });

  it.each([
    ["1S", 1000],
    ["1.5ms", 2],
    [".25s", 250],
    ["2e-1s", 200],
    ["+1s", 1000],
    ["1000000000000s", blueprintLimits.motionTime],
  ])("reads the duration %j as %j milliseconds", (duration, milliseconds) => {
    const { motion } = derive({
      elements: [
        element("A", {
          transitionProperty: "color",
          transitionDuration: duration,
        }),
      ],
    });

    expect(motion.transitions.groups[0]?.transitions[0]?.duration).toBe(
      milliseconds,
    );
  });

  it("groups elements of the same name and component that declare the same, ranked", () => {
    const button = {
      transitionProperty: "color",
      transitionDuration: "0.2s",
    };
    const elements = [
      element("A", { transitionProperty: "color", transitionDuration: "1s" }),
      ...Array.from({ length: 7 }, (_, index) =>
        element("BUTTON", button, index * 10),
      ),
      element("BUTTON", { ...button, transitionDelay: "1s" }),
    ];
    const { motion } = derive({
      elements,
      components: new Map([
        [7, "component-1"],
        [8, "component-1"],
      ]),
    });

    expect(motion.transitions.elements).toBe(9);
    expect(
      motion.transitions.groups.map((group) => [
        group.element,
        group.component,
        group.elements,
        group.boxes.map((box) => box.x),
      ]),
    ).toStrictEqual([
      ["button", null, 6, [0, 10, 20, 30, 40]],
      ["a", null, 1, [0]],
      ["button", "component-1", 1, [60]],
      ["button", "component-1", 1, [0]],
    ]);
  });

  it("cleans element names, properties and easings, then lowercases names", () => {
    const { motion } = derive({
      elements: [
        element("X-secret", {
          transitionProperty: "--secret",
          transitionDuration: "1s",
          transitionTimingFunction: "secret(1)",
        }),
      ],
    });

    expect(motion.transitions.groups[0]).toMatchObject({
      element: "x-[redacted]",
      transitions: [{ property: "--[redacted]", easing: "[redacted](1)" }],
    });
  });

  it("cleans animation names, those matched against keyframes too", () => {
    const { motion } = derive({
      elements: [
        element("A", { ...fade, animationName: "secret-fade" }),
        element("B", { ...fade, animationName: "a\\,secret" }),
      ],
      css: [],
    });

    expect(
      motion.animations.groups.map((group) => group.animations[0]?.name),
    ).toStrictEqual(["[redacted]-fade", "a,[redacted]"]);
  });

  it("lists at most motionEntries transitions of an element", () => {
    const { motionEntries } = blueprintLimits;
    const properties = (count: number) =>
      Array.from({ length: count }, (_, index) => `--p${String(index)}`).join(
        ", ",
      );
    const of = (count: number) =>
      derive({
        elements: [
          element("A", {
            transitionProperty: properties(count),
            transitionDuration: "1s",
          }),
        ],
      });

    expect(of(motionEntries).truncated).toBe(false);
    expect(
      of(motionEntries).motion.transitions.groups[0]?.transitions,
    ).toHaveLength(motionEntries);
    expect(of(motionEntries + 1).truncated).toBe(true);
    expect(
      of(motionEntries + 1).motion.transitions.groups[0]?.transitions,
    ).toHaveLength(motionEntries);
  });

  it("lists at most motionGroups groups, within motionBytes", () => {
    const { motionGroups, motionBytes } = blueprintLimits;
    const groups = (count: number, property = "color") =>
      derive({
        elements: Array.from({ length: count }, (_, index) =>
          element("A", {
            transitionProperty: property,
            transitionDuration: `${String(index + 1)}ms`,
          }),
        ),
      });

    expect(groups(motionGroups).truncated).toBe(false);
    expect(groups(motionGroups).motion.transitions.groups).toHaveLength(
      motionGroups,
    );
    const cut = groups(motionGroups + 1);
    expect(cut.truncated).toBe(true);
    expect(cut.motion.transitions.groups).toHaveLength(motionGroups);
    expect(cut.motion.transitions.elements).toBe(motionGroups + 1);

    const large = groups(motionGroups, `--${"p".repeat(1_000)}`);
    expect(large.truncated).toBe(true);
    expect(
      encodeUtf8(JSON.stringify(large.motion.transitions.groups)).length,
    ).toBeLessThanOrEqual(motionBytes);
    expect(large.motion.transitions.groups.length).toBeGreaterThan(0);
  });

  it("skips a group past the bytes left, and lists the smaller ones after it", () => {
    const { motionBytes } = blueprintLimits;
    const { motion, truncated } = derive({
      elements: [
        // Ranked first by its elements, and larger than the bytes a list takes.
        ...Array.from({ length: 3 }, () =>
          element("A", {
            transitionProperty: `--${"p".repeat(motionBytes)}`,
            transitionDuration: "1ms",
          }),
        ),
        element("B", {
          transitionProperty: "color",
          transitionDuration: "2ms",
        }),
        element("I", {
          transitionProperty: "color",
          transitionDuration: "3ms",
        }),
      ],
    });

    expect(truncated).toBe(true);
    expect(motion.transitions.elements).toBe(5);
    expect(
      motion.transitions.groups.map((group) => group.element),
    ).toStrictEqual(["b", "i"]);
  });
});

describe("deriveMotion animations", () => {
  it("reads each element's animations, and whether their keyframes are declared", () => {
    const { motion } = derive({
      elements: [
        element("H1", {
          animationName: 'fade, spin, "quoted", ghost',
          animationDuration: "0.6s, 1s",
          animationTimingFunction: "ease-out, linear",
          animationDelay: "200ms, 0s",
          animationIterationCount: "1, infinite, 2.5",
          animationDirection: "normal, alternate-reverse",
          animationFillMode: "both, NONE",
          animationPlayState: "running, paused",
        }),
      ],
      css: [
        {
          text: "@keyframes fade{to{opacity:1}}@keyframes spin{to{transform:rotate(1turn)}}@keyframes quoted{to{opacity:1}}",
        },
      ],
    });

    expect(motion.animations.groups[0]?.animations).toStrictEqual([
      {
        name: "fade",
        duration: 600,
        delay: 200,
        easing: "ease-out",
        iterations: 1,
        direction: "normal",
        fillMode: "both",
        playState: "running",
        declared: true,
      },
      {
        name: "spin",
        duration: 1000,
        delay: 0,
        easing: "linear",
        iterations: null,
        direction: "alternate-reverse",
        fillMode: "none",
        playState: "paused",
        declared: true,
      },
      {
        name: "quoted",
        duration: 600,
        delay: 200,
        easing: "ease-out",
        iterations: 2.5,
        direction: "normal",
        fillMode: "both",
        playState: "running",
        declared: true,
      },
      {
        name: "ghost",
        duration: 1000,
        delay: 0,
        easing: "linear",
        iterations: 1,
        direction: "alternate-reverse",
        fillMode: "none",
        playState: "paused",
        declared: false,
      },
    ]);
  });

  it("knows no declared keyframes when the sheets were too large to read", () => {
    const { motion } = derive({
      elements: [element("A", fade)],
      css: undefined,
    });

    expect(motion.animations.groups[0]?.animations[0]?.declared).toBeNull();
    expect(motion.keyframes).toBeNull();
    expect(motion.reducedMotion).toBeNull();
  });

  it("reads keyframes from no disabled sheet", () => {
    const { motion } = derive({
      elements: [element("A", fade)],
      css: [{ text: "@keyframes fade{to{a:1}}", media: "not all" }],
    });

    expect(motion.animations.groups[0]?.animations[0]?.declared).toBe(false);
    expect(motion.keyframes).toStrictEqual([]);
  });

  it("names an animation with escapes as CSS reads it, matching its keyframes", () => {
    const { motion } = derive({
      elements: [element("A", { ...fade, animationName: "\\31 23" })],
      css: [{ text: "@keyframes \\31 23{to{a:1}}" }],
    });

    expect(motion.animations.groups[0]?.animations[0]).toMatchObject({
      name: "123",
      declared: true,
    });
    expect(motion.keyframes?.map((rule) => rule.name)).toStrictEqual(["123"]);
  });

  it.each<[string, Partial<MotionValues>]>([
    ["no name", { animationName: "none" }],
    ["NONE", { animationName: "NONE" }],
    ["an empty name", { animationName: "" }],
    ["a duration not read", { animationDuration: "1" }],
    ["a negative duration", { animationDuration: "-1s" }],
    ["a delay not read", { animationDelay: "soon" }],
    ["no easing", { animationTimingFunction: "" }],
    ["an iteration count not read", { animationIterationCount: "many" }],
    ["a negative iteration count", { animationIterationCount: "-1" }],
    ["an unknown direction", { animationDirection: "sideways" }],
    ["an unknown fill mode", { animationFillMode: "always" }],
    ["an unknown play state", { animationPlayState: "stopped" }],
  ])("reads no animation with %s", (_description, values) => {
    const { motion } = derive({
      elements: [element("A", { ...fade, ...values })],
    });

    expect(motion.animations).toStrictEqual({ elements: 0, groups: [] });
  });

  it("reads an animation of no duration, and bounds iteration counts", () => {
    const { motion } = derive({
      elements: [
        element("A", {
          ...fade,
          animationDuration: "0s",
          animationIterationCount: "1e12",
        }),
      ],
    });

    expect(motion.animations.groups[0]?.animations[0]).toMatchObject({
      duration: 0,
      iterations: blueprintLimits.motionTime,
    });
    expect(motion.durations).toStrictEqual([]);
  });

  it("lists at most motionEntries animations of an element", () => {
    const { motionEntries } = blueprintLimits;
    const names = Array.from(
      { length: motionEntries + 1 },
      (_, index) => `a${String(index)}`,
    ).join(", ");
    const { motion, truncated } = derive({
      elements: [element("A", { ...fade, animationName: names })],
    });

    expect(truncated).toBe(true);
    expect(motion.animations.groups[0]?.animations).toHaveLength(motionEntries);
  });
});

describe("deriveMotion keyframes", () => {
  it("lists the keyframes the animations name, most named first, sanitized", () => {
    const { motion, truncated } = derive({
      elements: [
        element("A", { ...fade, animationName: "pulse" }),
        element("A", { ...fade, animationName: "fade, pulse" }),
        element("B", { ...fade, animationName: "secret" }),
      ],
      css: [
        {
          text: "@keyframes fade{to{opacity:1}}@keyframes pulse{from{background:url(https://a.example/x.png?t=1) no-repeat}50%{content:'hello';--secret:secret}}@keyframes secret{to{a:1}}@keyframes unused{to{a:1}}",
        },
      ],
    });

    expect(truncated).toBe(false);
    expect(motion.keyframes).toStrictEqual([
      {
        name: "pulse",
        steps: [
          {
            offsets: [0],
            declarations: [
              { property: "background", value: "url() no-repeat" },
            ],
          },
          {
            offsets: [50],
            declarations: [
              { property: "content", value: '""' },
              { property: "--[redacted]", value: "[redacted]" },
            ],
          },
        ],
      },
      {
        name: "fade",
        steps: [
          {
            offsets: [100],
            declarations: [{ property: "opacity", value: "1" }],
          },
        ],
      },
      {
        name: "[redacted]",
        steps: [
          { offsets: [100], declarations: [{ property: "a", value: "1" }] },
        ],
      },
    ]);
  });

  it("empties every address and string a keyframe value holds", () => {
    const { motion } = derive({
      elements: [element("A", fade)],
      css: [
        {
          text: `@keyframes fade{to{a:URL( "x.png" ) src('y') image-set("z.png" 1x) url(a\\)b) "q\\"r"}}`,
        },
      ],
    });

    expect(motion.keyframes?.[0]?.steps[0]?.declarations[0]?.value).toBe(
      'URL() src() image-set("" 1x) url()b) ""',
    );
  });

  it("lists names that clean alike once", () => {
    const { motion } = derive({
      elements: [
        element("A", { ...fade, animationName: "secret1" }),
        element("A", { ...fade, animationName: "secret1, secret2" }),
      ],
      css: [{ text: "@keyframes secret1{to{a:1}}@keyframes secret2{to{a:2}}" }],
      clean: (raw) => raw.replace(/secret\d/g, "[redacted]"),
    });

    expect(motion.keyframes?.map((rule) => rule.name)).toStrictEqual([
      "[redacted]",
    ]);
  });

  it("lists at most keyframes rules, and records cut steps", () => {
    const { keyframes, keyframeSteps } = blueprintLimits;
    const names = Array.from(
      { length: keyframes + 1 },
      (_, index) => `k${String(index)}`,
    );
    const many = derive({
      elements: [element("A", { ...fade, animationName: names.join(", ") })],
      css: [
        {
          text: names.map((name) => `@keyframes ${name}{to{a:1}}`).join(""),
        },
      ],
    });
    // The element lists at most motionEntries animations: only those count.
    expect(many.motion.keyframes).toHaveLength(blueprintLimits.motionEntries);

    const counted = derive({
      elements: names.map((name) =>
        element("A", { ...fade, animationName: name }),
      ),
      css: [
        {
          text: names.map((name) => `@keyframes ${name}{to{a:1}}`).join(""),
        },
      ],
    });
    expect(counted.truncated).toBe(true);
    expect(counted.motion.keyframes).toHaveLength(keyframes);

    const steps = derive({
      elements: [element("A", fade)],
      css: [
        { text: `@keyframes fade{${"to{a:1}".repeat(keyframeSteps + 1)}}` },
      ],
    });
    expect(steps.truncated).toBe(true);
    expect(steps.motion.keyframes?.[0]?.steps).toHaveLength(keyframeSteps);
  });
});

describe("deriveMotion running animations", () => {
  const elements = [
    element("BODY"),
    element("DIV", {}, 10),
    element("P", {}, 20),
  ];

  it("counts what was running by kind, and groups the Web Animations", () => {
    const { motion, truncated } = derive({
      elements,
      components: new Map([[2, "component-1"]]),
      running: {
        animations: [
          running("WebAnimation", 2),
          running("CSSAnimation", 1),
          running("CSSTransition", 1),
          running("WebAnimation", 1),
          running("WebAnimation", 1),
          running("WebAnimation", 1, { iterations: null, delay: -0.4 }),
          running("WebAnimation", 9),
          running("WebAnimation", 1, { direction: "sideways" }),
        ],
        truncated: false,
      },
    });

    expect(truncated).toBe(false);
    expect(motion.running).toStrictEqual({
      cssAnimations: 1,
      cssTransitions: 1,
      webAnimations: 6,
      groups: [
        {
          element: "div",
          component: null,
          elements: 1,
          boxes: [{ x: 10, y: 10, width: 100, height: 20 }],
          timing: {
            duration: 800,
            delay: 0,
            easing: "ease-in",
            iterations: 1,
            direction: "normal",
            fillMode: "none",
            playState: "running",
          },
        },
        {
          element: "div",
          component: null,
          elements: 1,
          boxes: [{ x: 10, y: 10, width: 100, height: 20 }],
          timing: {
            duration: 800,
            delay: 0,
            easing: "ease-in",
            iterations: null,
            direction: "normal",
            fillMode: "none",
            playState: "running",
          },
        },
        {
          element: "p",
          component: "component-1",
          elements: 1,
          boxes: [{ x: 20, y: 10, width: 100, height: 20 }],
          timing: {
            duration: 800,
            delay: 0,
            easing: "ease-in",
            iterations: 1,
            direction: "normal",
            fillMode: "none",
            playState: "running",
          },
        },
      ],
    });
  });

  it.each<[string, Partial<RunningAnimation>]>([
    ["a duration that is not finite", { duration: Number.POSITIVE_INFINITY }],
    ["a negative duration", { duration: -1 }],
    ["a delay that is not a number", { delay: Number.NaN }],
    ["negative iterations", { iterations: -1 }],
    ["iterations that are not a number", { iterations: Number.NaN }],
    ["an unknown fill", { fill: "always" }],
    ["an unknown play state", { playState: "stopped" }],
  ])(
    "groups no Web Animation with %s, but counts it",
    (_description, values) => {
      const { motion } = derive({
        elements,
        running: {
          animations: [running("WebAnimation", 1, values)],
          truncated: false,
        },
      });

      expect(motion.running?.webAnimations).toBe(1);
      expect(motion.running?.groups).toStrictEqual([]);
    },
  );

  it("lists a Web Animation group's elements in document order", () => {
    const { motion } = derive({
      elements: [
        element("I", {}, 10),
        element("I", {}, 20),
        element("I", {}, 30),
      ],
      running: {
        animations: [
          running("WebAnimation", 2),
          running("WebAnimation", 0),
          running("WebAnimation", 1),
          running("WebAnimation", 0),
        ],
        truncated: false,
      },
    });

    expect(motion.running?.groups).toHaveLength(1);
    expect(motion.running?.groups[0]?.elements).toBe(3);
    expect(motion.running?.groups[0]?.boxes.map((box) => box.x)).toStrictEqual([
      10, 20, 30,
    ]);
  });

  it("cleans a Web Animation's easing, and bounds its times", () => {
    const { motion } = derive({
      elements,
      running: {
        animations: [
          running("WebAnimation", 1, {
            easing: "secret",
            duration: 1e12,
            delay: -1e12,
            iterations: 1e12,
            fill: "AUTO",
            playState: "finished",
          }),
        ],
        truncated: false,
      },
    });

    expect(motion.running?.groups[0]?.timing).toStrictEqual({
      duration: blueprintLimits.motionTime,
      delay: -blueprintLimits.motionTime,
      easing: "[redacted]",
      iterations: blueprintLimits.motionTime,
      direction: "normal",
      fillMode: "auto",
      playState: "finished",
    });
  });

  it("is null when the running animations were not read, and records what was cut", () => {
    expect(derive({ running: undefined }).motion.running).toBeNull();
    expect(
      derive({ running: { animations: [], truncated: true } }).truncated,
    ).toBe(true);

    const many = derive({
      elements,
      running: {
        animations: Array.from(
          { length: blueprintLimits.runningAnimations + 1 },
          () => running("CSSTransition", 1),
        ),
        truncated: false,
      },
    });
    expect(many.motion.running?.cssTransitions).toBe(
      blueprintLimits.runningAnimations,
    );
  });

  it("lists at most motionGroups Web Animation groups", () => {
    const { motionGroups } = blueprintLimits;
    const { motion, truncated } = derive({
      elements,
      running: {
        animations: Array.from({ length: motionGroups + 1 }, (_, index) =>
          running("WebAnimation", 1, { duration: index }),
        ),
        truncated: false,
      },
    });

    expect(truncated).toBe(true);
    expect(motion.running?.groups).toHaveLength(motionGroups);
  });
});

describe("deriveMotion scales and reduced motion", () => {
  it("counts each element's distinct non-zero durations and easings once", () => {
    const { motion } = derive({
      elements: [
        element("A", {
          transitionProperty: "color, opacity",
          transitionDuration: "0.2s",
          ...fade,
          animationDuration: "0s",
          animationTimingFunction: "ease-out",
        }),
        element("B", {
          transitionProperty: "color",
          transitionDuration: "0.2s, 1s",
          transitionTimingFunction: "linear",
        }),
        element("C", fade),
      ],
    });

    expect(motion.durations).toStrictEqual([
      { milliseconds: 200, elements: 2 },
      { milliseconds: 600, elements: 1 },
    ]);
    expect(motion.easings).toStrictEqual(
      [
        { value: "ease", elements: 1 },
        { value: "ease-out", elements: 2 },
        { value: "linear", elements: 1 },
      ].toSorted((a, b) => b.elements - a.elements),
    );
  });

  it("counts the Web Animations' timings in the scales, once per element", () => {
    const { motion } = derive({
      elements: [
        element("A", {
          transitionProperty: "color",
          transitionDuration: "0.8s",
          transitionTimingFunction: "ease-in",
        }),
        element("B"),
        element("C"),
      ],
      running: {
        animations: [
          running("WebAnimation", 0),
          running("WebAnimation", 1),
          running("WebAnimation", 1, { duration: 0, easing: "linear" }),
          // Counted by kind, never in the scales.
          running("CSSAnimation", 2, { duration: 300 }),
          running("CSSTransition", 2, { duration: 300 }),
          // Not grouped, and so not counted in the scales either.
          running("WebAnimation", 2, { duration: 400, direction: "sideways" }),
        ],
        truncated: false,
      },
    });

    expect(motion.durations).toStrictEqual([
      { milliseconds: 800, elements: 2 },
    ]);
    expect(motion.easings).toStrictEqual([
      { value: "ease-in", elements: 2 },
      { value: "linear", elements: 1 },
    ]);
  });

  it("lists at most motionScale durations and easings, most used first, then smallest", () => {
    const { motionScale } = blueprintLimits;
    const { motion } = derive({
      elements: Array.from({ length: motionScale + 2 }, (_, index) =>
        element("A", {
          transitionProperty: "color",
          transitionDuration: `${String(motionScale + 2 - index)}ms`,
          transitionTimingFunction: `steps(${String(index + 1)})`,
        }),
      ),
    });

    expect(motion.durations.map((entry) => entry.milliseconds)).toStrictEqual(
      Array.from({ length: motionScale }, (_, index) => index + 1),
    );
    expect(motion.easings).toHaveLength(motionScale);
  });

  it("counts reduced-motion rules and sheets, but not disabled ones", () => {
    const { motion } = derive({
      css: [
        { text: "@media (prefers-reduced-motion: reduce){*{animation:none}}" },
        { text: "a{}", media: "(prefers-reduced-motion: reduce)" },
        { text: "a{}", media: "screen" },
        {
          text: "@media (prefers-reduced-motion){}",
          media: "not all",
        },
      ],
    });

    expect(motion.reducedMotion).toStrictEqual({ rules: 2 });
  });
});
