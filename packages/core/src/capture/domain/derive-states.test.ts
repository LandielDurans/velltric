import { describe, expect, it } from "vitest";

import {
  blueprintLimits,
  stateProperties,
  type StateProperty,
} from "./blueprint.js";
import type { AccessibleNode } from "./derive-accessibility.js";
import {
  deriveStates,
  type StateElement,
  type StateObservation,
  type StatesCapture,
  type StatesSource,
  stateTarget,
} from "./derive-states.js";
import { encodeUtf8 } from "./sanitize.js";

const defaults: Readonly<Record<StateProperty, string>> = {
  color: "rgb(0, 0, 0)",
  "background-color": "rgba(0, 0, 0, 0)",
  "background-image": "none",
  "border-color": "rgb(0, 0, 0)",
  "border-top-width": "0px",
  "border-right-width": "0px",
  "border-bottom-width": "0px",
  "border-left-width": "0px",
  "border-top-left-radius": "0px",
  "border-top-right-radius": "0px",
  "border-bottom-right-radius": "0px",
  "border-bottom-left-radius": "0px",
  "box-shadow": "none",
  opacity: "1",
  visibility: "visible",
  "font-weight": "400",
  "text-decoration-line": "none",
  "outline-style": "none",
  "outline-color": "rgb(0, 0, 0)",
  "outline-width": "0px",
};

/** Values of `stateProperties`: the defaults, changed. */
const values = (changes: Partial<Record<StateProperty, string>> = {}) =>
  stateProperties.map((property) => changes[property] ?? defaults[property]);

const change = (
  styled: number,
  after: Partial<Record<StateProperty, string>>,
  before: Partial<Record<StateProperty, string>> = {},
) => ({ styled, before: values(before), after: values(after) });

const nothing: StateObservation = { changed: [], revealed: [] };

const element = (name: string, x = 0): StateElement => ({
  name,
  box: { x, y: 10, width: 100, height: 20 },
});

const elements = [
  element("BODY"),
  element("A", 0),
  element("A", 120),
  element("BUTTON", 240),
  element("A", 360),
];

function derive(
  states: Partial<StatesCapture> | undefined,
  overrides: Partial<StatesSource> = {},
) {
  return deriveStates({
    states:
      states === undefined
        ? undefined
        : {
            targets: 4,
            focusable: 4,
            truncated: false,
            hover: nothing,
            focus: nothing,
            ...states,
          },
    elements,
    nodes: undefined,
    components: new Map(),
    clean: (raw) => raw,
    ...overrides,
  });
}

const hover = (observation: StateObservation) =>
  derive({ hover: observation }).states?.hover;

describe("stateTarget", () => {
  const attributes =
    (entries: Record<string, string>) =>
    (name: string): string | undefined =>
      entries[name];

  it.each([
    ["A", { href: "/" }],
    ["a", { href: "" }],
    ["AREA", { href: "/" }],
    ["BUTTON", {}],
    ["INPUT", {}],
    ["INPUT", { type: "checkbox" }],
    ["SELECT", {}],
    ["TEXTAREA", {}],
    ["SUMMARY", {}],
    ["DIV", { tabindex: "0" }],
    ["SPAN", { tabindex: "-1" }],
  ])("takes %s %j as focusable", (name, entries) => {
    expect(stateTarget(name, attributes(entries))).toBe("focusable");
  });

  it.each([
    ["BUTTON", { disabled: "" }],
    ["INPUT", { disabled: "disabled" }],
    ["DIV", { role: "button" }],
    ["LI", { role: " MenuItem extra" }],
    ["SPAN", { role: "tab" }],
    ["DIV", { role: "textbox" }],
  ])("takes %s %j as hoverable only", (name, entries) => {
    expect(stateTarget(name, attributes(entries))).toBe("hoverable");
  });

  it.each([
    ["A", {}],
    ["INPUT", { type: "Hidden" }],
    ["DIV", {}],
    ["DIV", { role: "presentation" }],
    ["DIV", { role: "list button" }],
    ["LABEL", {}],
    ["IMG", { alt: "x" }],
  ])("does not take %s %j", (name, entries) => {
    expect(stateTarget(name, attributes(entries))).toBeUndefined();
  });
});

describe("deriveStates", () => {
  it("is null when the states were not captured", () => {
    expect(derive(undefined)).toStrictEqual({ states: null, truncated: false });
  });

  it("records nothing for a page whose states change nothing", () => {
    expect(derive({})).toStrictEqual({
      states: {
        targets: 4,
        focusable: 4,
        hover: { changed: 0, groups: [], revealed: { elements: 0, boxes: [] } },
        focus: { changed: 0, groups: [], revealed: { elements: 0, boxes: [] } },
      },
      truncated: false,
    });
  });

  it("groups elements changed the same way, most elements first, then by their first element", () => {
    const state = hover({
      changed: [
        change(3, { "background-color": "rgb(0, 0, 255)" }),
        change(4, { color: "rgb(255, 0, 0)" }),
        change(1, { color: "rgb(255, 0, 0)" }),
        change(2, { color: "rgb(0, 128, 0)" }),
      ],
      revealed: [],
    });

    expect(state).toStrictEqual({
      changed: 4,
      groups: [
        {
          element: "a",
          role: null,
          component: null,
          elements: 2,
          boxes: [elements[1]?.box, elements[4]?.box],
          changes: [{ property: "color", from: "#000000", to: "#ff0000" }],
        },
        {
          element: "a",
          role: null,
          component: null,
          elements: 1,
          boxes: [elements[2]?.box],
          changes: [{ property: "color", from: "#000000", to: "#008000" }],
        },
        {
          element: "button",
          role: null,
          component: null,
          elements: 1,
          boxes: [elements[3]?.box],
          changes: [
            {
              property: "background-color",
              from: "rgba(0, 0, 0, 0)",
              to: "#0000ff",
            },
          ],
        },
      ],
      revealed: { elements: 0, boxes: [] },
    });
  });

  it("separates elements by role and component, an element taking its first known role", () => {
    const nodes: AccessibleNode[] = [
      { role: "link", name: null, level: null, element: "A", styled: 1 },
      { role: "button", name: null, level: null, element: "A", styled: 1 },
      { role: "generic", name: null, level: null, element: "A", styled: 2 },
      { role: "menuitem", name: null, level: null, element: "A", styled: 2 },
      { role: "link", name: null, level: null, element: "A", styled: 4 },
    ];
    const red = { color: "rgb(255, 0, 0)" };
    const { states } = derive(
      {
        hover: {
          changed: [change(1, red), change(2, red), change(4, red)],
          revealed: [],
        },
      },
      { nodes, components: new Map([[4, "component-3"]]) },
    );

    expect(
      states?.hover.groups.map((group) => [
        group.role,
        group.component,
        group.elements,
      ]),
    ).toStrictEqual([
      ["link", null, 1],
      ["menuitem", null, 1],
      ["link", "component-3", 1],
    ]);
  });

  it("writes border widths and radii as their shorthands, and keeps the other values apart", () => {
    const state = hover({
      changed: [
        change(3, {
          "border-top-width": "2px",
          "border-right-width": "2px",
          "border-bottom-width": "4px",
          "border-left-width": "2px",
          "border-color": "rgb(1, 2, 3)",
          "border-top-left-radius": "8px",
          "border-top-right-radius": "8px",
          "border-bottom-right-radius": "8px",
          "border-bottom-left-radius": "8px",
          "box-shadow": "rgb(0, 0, 0) 0px 1px 2px 0px",
          opacity: "0.8",
          visibility: "hidden",
          "font-weight": "700",
          "text-decoration-line": "underline",
        }),
      ],
      revealed: [],
    });

    expect(state?.groups[0]?.changes).toStrictEqual([
      { property: "border-color", from: "#000000", to: "#010203" },
      { property: "border-width", from: "0px", to: "2px 2px 4px" },
      { property: "border-radius", from: "0px", to: "8px" },
      {
        property: "box-shadow",
        from: "none",
        to: "rgb(0, 0, 0) 0px 1px 2px 0px",
      },
      { property: "opacity", from: "1", to: "0.8" },
      { property: "visibility", from: "visible", to: "hidden" },
      { property: "font-weight", from: "400", to: "700" },
      { property: "text-decoration-line", from: "none", to: "underline" },
    ]);
  });

  it("ignores a border color where no border is drawn, and an outline's color and width where no outline is", () => {
    const state = hover({
      changed: [
        change(1, {
          color: "rgb(255, 0, 0)",
          "border-color": "rgb(255, 0, 0)",
          "outline-color": "rgb(255, 0, 0)",
          "outline-width": "3px",
        }),
        change(
          3,
          {
            "border-top-width": "1px",
            "border-color": "rgb(255, 0, 0)",
            "outline-style": "auto",
          },
          { "border-top-width": "1px" },
        ),
        change(4, { "border-color": "rgb(255, 0, 0)" }),
      ],
      revealed: [],
    });

    expect(state?.changed).toBe(2);
    expect(state?.groups.map((group) => group.changes)).toStrictEqual([
      [{ property: "color", from: "#000000", to: "#ff0000" }],
      [
        { property: "border-color", from: "#000000", to: "#ff0000" },
        { property: "outline-style", from: "none", to: "auto" },
      ],
    ]);
  });

  it("counts a border color when the state draws the border, and an outline's color when it draws the outline", () => {
    const state = hover({
      changed: [
        change(3, {
          "border-color": "rgb(255, 0, 0)",
          "border-top-width": "1px",
          "outline-style": "solid",
          "outline-color": "rgb(0, 0, 255)",
        }),
        change(
          4,
          { "outline-style": "none", "outline-color": "rgb(0, 0, 255)" },
          { "outline-style": "dotted" },
        ),
      ],
      revealed: [],
    });

    expect(
      state?.groups.map((group) =>
        group.changes.map((entry) => entry.property),
      ),
    ).toStrictEqual([
      ["border-color", "border-width", "outline-style", "outline-color"],
      ["outline-style", "outline-color"],
    ]);
  });

  it("leaves every address out of a background image", () => {
    const state = hover({
      changed: [
        change(3, {
          "background-image":
            'url("https://cdn.example/a.png?token=x") , linear-gradient(red, blue), url(\'b".png\'), url(c.png)',
        }),
      ],
      revealed: [],
    });

    expect(state?.groups[0]?.changes).toStrictEqual([
      {
        property: "background-image",
        from: "none",
        to: "url() , linear-gradient(red, blue), url(), url()",
      },
    ]);
  });

  it("cleans names and values, and compares them cleaned", () => {
    const { states } = derive(
      {
        hover: {
          changed: [
            change(3, { color: "rgb(255, 0, 0) SECRET" }),
            change(1, { color: "rgb(0, 0, 0) SECRET" }),
          ],
          revealed: [],
        },
      },
      {
        clean: (raw) => raw.replace(/ SECRET$/, "").replace("BUTTON", "X-BTN"),
      },
    );

    expect(states?.hover.groups).toStrictEqual([
      {
        element: "x-btn",
        role: null,
        component: null,
        elements: 1,
        boxes: [elements[3]?.box],
        changes: [{ property: "color", from: "#000000", to: "#ff0000" }],
      },
    ]);
  });

  it("skips elements it does not know, values of the wrong length and repeated elements", () => {
    const red = { color: "rgb(255, 0, 0)" };
    const state = hover({
      changed: [
        change(-1, red),
        change(elements.length, red),
        { styled: 1, before: values().slice(1), after: values(red) },
        { styled: 2, before: values(), after: [...values(red), "x"] },
        change(3, red),
        change(3, { color: "rgb(0, 0, 255)" }),
      ],
      revealed: [],
    });

    expect(state?.changed).toBe(1);
    expect(state?.groups[0]?.changes).toStrictEqual([
      { property: "color", from: "#000000", to: "#ff0000" },
    ]);
  });

  it("lists at most the bound of groups and boxes, and records the cut", () => {
    const many = Array.from(
      { length: blueprintLimits.stateGroups + 1 },
      (_, index) => element("A", index),
    );
    const repeated = Array.from({ length: 7 }, () => element("LI"));
    const all = [...many, ...repeated];
    const { states, truncated } = derive(
      {
        hover: {
          changed: [
            ...many.map((_, index) =>
              change(index, { opacity: `0.${String(index + 1)}` }),
            ),
            ...repeated.map((_, index) =>
              change(many.length + index, { opacity: "0" }),
            ),
          ],
          revealed: Array.from({ length: 7 }, (_, index) => ({
            x: index,
            y: 0,
            width: 1,
            height: 1,
          })),
        },
      },
      { elements: all },
    );

    expect(truncated).toBe(true);
    expect(states?.hover.changed).toBe(all.length);
    expect(states?.hover.groups).toHaveLength(blueprintLimits.stateGroups);
    expect(states?.hover.groups[0]?.elements).toBe(7);
    expect(states?.hover.groups[0]?.boxes).toHaveLength(
      blueprintLimits.stateBoxes,
    );
    expect(states?.hover.groups[1]?.changes[0]?.to).toBe("0.1");
    expect(states?.hover.revealed.elements).toBe(7);
    expect(states?.hover.revealed.boxes.map((box) => box.x)).toStrictEqual([
      0, 1, 2, 3, 4,
    ]);
  });

  it("lists as many groups as the bound without recording a cut", () => {
    const many = Array.from({ length: blueprintLimits.stateGroups }, (_, i) =>
      element("A", i),
    );
    const { states, truncated } = derive(
      {
        focus: {
          changed: many.map((_, index) =>
            change(index, { opacity: `0.${String(index + 1)}` }),
          ),
          revealed: [],
        },
      },
      { elements: many },
    );

    expect(truncated).toBe(false);
    expect(states?.focus.groups).toHaveLength(blueprintLimits.stateGroups);
  });

  it("lists no more groups than the bytes a state may take, and records the cut", () => {
    const many = Array.from({ length: blueprintLimits.stateGroups }, (_, i) =>
      element("A", 100 + i),
    );
    const shadow = (index: number) =>
      `0px 0px ${"9".repeat(3000)}px rgb(${String(100 + index)}, 0, 0)`;
    const observe = (count: number) =>
      derive(
        {
          hover: {
            changed: many
              .slice(0, count)
              .map((_, index) =>
                change(index, { "box-shadow": shadow(index) }),
              ),
            revealed: [],
          },
        },
        { elements: many },
      );
    const one = observe(1).states?.hover.groups ?? [];
    const size = encodeUtf8(JSON.stringify(one[0])).length;
    const fit = Math.floor(blueprintLimits.stateBytes / size);

    const { states, truncated } = observe(many.length);
    const exact = observe(fit);

    expect(fit).toBeGreaterThan(0);
    expect(fit).toBeLessThan(many.length);
    expect(truncated).toBe(true);
    expect(states?.hover.changed).toBe(many.length);
    expect(states?.hover.groups).toHaveLength(fit);
    expect(size * fit).toBeLessThanOrEqual(blueprintLimits.stateBytes);
    expect(size * (fit + 1)).toBeGreaterThan(blueprintLimits.stateBytes);
    expect(exact.truncated).toBe(false);
    expect(exact.states?.hover.groups).toHaveLength(fit);
  });

  it("takes the cut of targets from the capture, and bounds its counts", () => {
    expect(derive({ truncated: true }).truncated).toBe(true);
    expect(derive({ targets: 900, focusable: 950 }).states).toMatchObject({
      targets: blueprintLimits.stateTargets,
      focusable: blueprintLimits.stateTargets,
    });
    expect(derive({ targets: 3, focusable: 5 }).states).toMatchObject({
      targets: 3,
      focusable: 3,
    });
    expect(derive({ targets: -2, focusable: Number.NaN }).states).toMatchObject(
      { targets: 0, focusable: 0 },
    );
  });

  it("rounds and bounds revealed boxes", () => {
    const state = hover({
      changed: [],
      revealed: [
        { x: 1.6, y: -2.4, width: -5, height: Number.POSITIVE_INFINITY },
        { x: 1e12, y: 0, width: 3.5, height: 2 },
      ],
    });

    expect(state?.revealed).toStrictEqual({
      elements: 2,
      boxes: [
        { x: 2, y: -2, width: 0, height: 0 },
        { x: blueprintLimits.coordinate, y: 0, width: 4, height: 2 },
      ],
    });
  });
});
