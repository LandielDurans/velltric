import type { CDPSession } from "playwright-core";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  blueprintLimits,
  stateProperties,
  type StyledElement,
} from "@velltric/core";

import type { DomSnapshot, LightElement } from "./cdp-capture.js";
import {
  animationRate,
  observationOf,
  observeStates,
  renderedOf,
  stateTargetsOf,
} from "./cdp-states.js";

/** A node of a test snapshot: its parent's index, and an element's name. */
interface Node {
  readonly parent: number;
  readonly type?: number;
  readonly name?: string;
  readonly attributes?: Readonly<Record<string, string>>;
}

/**
 * A snapshot of `nodes`, node `index` having backend node identifier
 * `index + 100`, laid out as `layout` says: a node, its values in
 * `stateProperties` order and its box.
 */
function snapshot(
  nodes: readonly Node[],
  layout: readonly {
    readonly node: number;
    readonly values?: readonly string[];
    readonly box?: readonly number[];
  }[] = [],
  shadowRoots: readonly number[] = [],
): DomSnapshot {
  const strings: string[] = [];
  const at = (text: string) => {
    const found = strings.indexOf(text);
    return found >= 0 ? found : strings.push(text) - 1;
  };
  return {
    documents: [
      {
        nodes: {
          parentIndex: nodes.map((node) => node.parent),
          nodeType: nodes.map((node) => node.type ?? 1),
          nodeName: nodes.map((node) => at(node.name ?? "DIV")),
          backendNodeId: nodes.map((_, index) => index + 100),
          attributes: nodes.map((node) =>
            Object.entries(node.attributes ?? {}).flatMap(([key, value]) => [
              at(key),
              at(value),
            ]),
          ),
          shadowRootType: { index: [...shadowRoots] },
        },
        layout: {
          nodeIndex: layout.map((entry) => entry.node),
          styles: layout.map((entry) =>
            (entry.values ?? stateProperties.map(() => "x")).map(at),
          ),
          bounds: layout.map((entry) => [...(entry.box ?? [0, 0, 10, 10])]),
        },
      },
    ],
    strings,
  };
}

/** Positions of styled elements: each node listed, in order. */
const positionsOf = (...indices: number[]) =>
  new Map(indices.map((index, position) => [index, position]));

describe("stateTargetsOf", () => {
  // html > body > (nav > (a, a), div > button, p, div[role=button])
  const page = snapshot([
    { parent: -1, type: 9, name: "#document" },
    { parent: 0, name: "HTML" },
    { parent: 1, name: "BODY" },
    { parent: 2, name: "NAV" },
    { parent: 3, name: "A", attributes: { HREF: "/a" } },
    { parent: 3, name: "A", attributes: { href: "/b" } },
    { parent: 2, name: "DIV" },
    { parent: 6, name: "BUTTON", attributes: { disabled: "" } },
    { parent: 2, name: "P" },
    { parent: 2, name: "DIV", attributes: { role: "button" } },
    { parent: 9, name: "A", attributes: { href: "/c", tabindex: "0" } },
  ]);
  const backend = (index: number) => index + 100;

  it("takes the styled interactive elements in document order, and forces hover on them and every element above", () => {
    const targets = stateTargetsOf(page, positionsOf(2, 4, 5, 7, 8, 9, 10));

    expect(targets.targets).toStrictEqual([4, 5, 7, 9, 10].map(backend));
    expect(targets.focusable).toStrictEqual([4, 5, 10].map(backend));
    expect(targets.truncated).toBe(false);
    expect([...targets.hover].toSorted(([a], [b]) => a - b)).toStrictEqual(
      [1, 2, 3, 4, 5, 6, 7, 9, 10].map((index) => [backend(index), ["hover"]]),
    );
  });

  it("forces focus, focus-visible and focus-within on the focusable targets, and focus-within above them", () => {
    const { focus } = stateTargetsOf(page, positionsOf(4, 5, 7, 9, 10));

    expect([...focus].toSorted(([a], [b]) => a - b)).toStrictEqual([
      [backend(1), ["focus-within"]],
      [backend(2), ["focus-within"]],
      [backend(3), ["focus-within"]],
      [backend(4), ["focus", "focus-visible", "focus-within"]],
      [backend(5), ["focus", "focus-visible", "focus-within"]],
      [backend(9), ["focus-within"]],
      [backend(10), ["focus", "focus-visible", "focus-within"]],
    ]);
  });

  it("forces every pseudo-class a node needs once, on a target inside another", () => {
    const nested = snapshot([
      { parent: -1, type: 9 },
      { parent: 0, name: "A", attributes: { href: "/" } },
      { parent: 1, name: "BUTTON" },
    ]);

    const { hover, focus } = stateTargetsOf(nested, positionsOf(1, 2));

    expect(hover.get(backend(1))).toStrictEqual(["hover"]);
    expect(focus.get(backend(1))).toStrictEqual([
      "focus",
      "focus-visible",
      "focus-within",
    ]);
  });

  it("leaves out elements that are not styled", () => {
    const { targets } = stateTargetsOf(page, positionsOf(5));

    expect(targets).toStrictEqual([backend(5)]);
  });

  it("takes at most the bound of targets, and records the cut", () => {
    const many = (count: number) =>
      snapshot([
        { parent: -1, type: 9 },
        { parent: 0, name: "BODY" },
        ...Array.from({ length: count }, () => ({
          parent: 1,
          name: "BUTTON",
        })),
      ]);
    const all = (count: number) =>
      positionsOf(...Array.from({ length: count }, (_, index) => index + 2));
    const limit = blueprintLimits.stateTargets;

    const exact = stateTargetsOf(many(limit), all(limit));
    const over = stateTargetsOf(many(limit + 1), all(limit + 1));

    expect(exact.targets).toHaveLength(limit);
    expect(exact.truncated).toBe(false);
    expect(over.targets).toHaveLength(limit);
    expect(over.targets.at(-1)).toBe(backend(limit + 1));
    expect(over.truncated).toBe(true);
    expect(over.hover.has(backend(limit + 2))).toBe(false);
  });
});

describe("renderedOf", () => {
  it("reads elements with a box, outside shadow trees, pseudo-elements and other nodes apart", () => {
    const values = stateProperties.map((property) => `${property}-value`);
    const read = renderedOf(
      snapshot(
        [
          { parent: -1, type: 9 },
          { parent: 0, name: "BODY" },
          { parent: 1, name: "P" },
          { parent: 2, type: 3, name: "#text" },
          { parent: 1, name: "::before" },
          { parent: 1, name: "SPAN" },
          { parent: 1, name: "DIV" },
          { parent: 6, type: 11, name: "#document-fragment" },
          { parent: 7, name: "B" },
          { parent: 1, name: "I" },
        ],
        [
          { node: 1, values },
          { node: 2, box: [1, 2, 3, 4] },
          { node: 2, box: [9, 9, 9, 9] },
          { node: 3 },
          { node: 4 },
          { node: 5, box: [0, 0, 0, 10] },
          { node: 8 },
          { node: 9, box: [0, 0, 10, 0] },
        ],
        [7],
      ),
    );

    expect([...read.keys()]).toStrictEqual([101, 102]);
    expect(read.get(101)?.values).toStrictEqual(values);
    expect(read.get(102)?.box).toStrictEqual([1, 2, 3, 4]);
  });
});

describe("observationOf", () => {
  const values = (color: string, outline = "none") =>
    stateProperties.map((property) =>
      property === "color"
        ? color
        : property === "outline-style"
          ? outline
          : property === "opacity"
            ? "1"
            : "0px",
    );
  const rendered = (index: number, at: readonly string[], x = 0) => ({
    index,
    values: at,
    box: [x, 0, 10, 10],
  });
  const styled = (color: string): StyledElement =>
    ({ color, opacity: "1" }) as unknown as StyledElement;
  const light = (position: number): LightElement => ({
    position,
    name: "A",
    media: undefined,
  });

  it("lists the styled elements a state changed, with their values before and after, and those it rendered", () => {
    const black = values("rgb(0, 0, 0)");
    const red = values("rgb(255, 0, 0)");
    const before = new Map([
      [101, rendered(1, black)],
      [102, rendered(2, black)],
      [103, rendered(3, black)],
      [104, rendered(4, black)],
    ]);
    const state = new Map([
      [104, rendered(4, red)],
      [101, rendered(1, black)],
      [102, rendered(2, values("rgb(0, 0, 0)", "solid"))],
      [103, rendered(3, red)],
      [109, rendered(9, black, 9)],
      [108, rendered(8, black, 8)],
    ]);

    const observation = observationOf(
      before,
      state,
      before,
      [styled("rgb(0, 0, 0)"), styled("rgb(0, 0, 0)"), styled("rgb(0, 0, 0)")],
      new Map([
        [101, light(1)],
        [102, light(2)],
        [103, light(3)],
        [104, light(4)],
      ]),
      // The third is not styled: it lies beyond the bound.
      positionsOf(1, 2, 4),
    );

    expect(observation).toStrictEqual({
      changed: [
        {
          styled: 1,
          before: black,
          after: values("rgb(0, 0, 0)", "solid"),
        },
        { styled: 2, before: black, after: red },
      ],
      revealed: [
        { x: 8, y: 0, width: 10, height: 10 },
        { x: 9, y: 0, width: 10, height: 10 },
      ],
    });
  });

  it("leaves out an element whose values changed between the capture and the read before", () => {
    const before = new Map([[101, rendered(1, values("rgb(0, 0, 1)"))]]);

    const observation = observationOf(
      before,
      new Map([[101, rendered(1, values("rgb(255, 0, 0)"))]]),
      before,
      [styled("rgb(0, 0, 0)")],
      new Map([[101, light(1)]]),
      positionsOf(1),
    );

    expect(observation.changed).toStrictEqual([]);
  });

  it("keeps only what the state alone explains, the read after it agreeing with the one before", () => {
    const black = values("rgb(0, 0, 0)");
    const red = values("rgb(255, 0, 0)");
    const before = new Map([
      [101, rendered(1, black)],
      [102, rendered(2, black)],
      [103, rendered(3, black)],
    ]);
    const state = new Map([
      [101, rendered(1, red)],
      [102, rendered(2, red)],
      [103, rendered(3, red)],
      [108, rendered(8, black, 8)],
      [109, rendered(9, black, 9)],
    ]);
    const after = new Map([
      // Restored: the state changed it.
      [101, rendered(1, black)],
      // Still changed after the state was cleared: a script or an animation.
      [102, rendered(2, red)],
      // Element 103 is gone after, and element 108 stays rendered.
      [108, rendered(8, black, 8)],
    ]);

    const observation = observationOf(
      before,
      state,
      after,
      [styled("rgb(0, 0, 0)"), styled("rgb(0, 0, 0)"), styled("rgb(0, 0, 0)")],
      new Map([
        [101, light(1)],
        [102, light(2)],
        [103, light(3)],
      ]),
      positionsOf(1, 2, 3),
    );

    expect(observation).toStrictEqual({
      changed: [{ styled: 0, before: black, after: red }],
      revealed: [{ x: 9, y: 0, width: 10, height: 10 }],
    });
  });
});

describe("observationOf within a section", () => {
  it("lists only the elements a state renders within the section", () => {
    const at = stateProperties.map(() => "0px");
    const box = (x: number) => ({ index: x, values: at, box: [x, 0, 10, 10] });

    const observation = observationOf(
      new Map(),
      new Map([
        [108, box(8)],
        [109, box(9)],
      ]),
      new Map(),
      [],
      new Map(),
      new Map(),
      new Set([101, 109]),
    );

    expect(observation.revealed).toStrictEqual([
      { x: 9, y: 0, width: 10, height: 10 },
    ]);
  });
});

describe("observeStates", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // body > (a, p)
  const nodes: Node[] = [
    { parent: -1, type: 9 },
    { parent: 0, name: "BODY" },
    { parent: 1, name: "A", attributes: { href: "/" } },
    { parent: 1, name: "P" },
  ];
  const page = snapshot(nodes, [{ node: 1 }, { node: 2 }, { node: 3 }]);
  const styles = [
    { name: "BODY" },
    { name: "A" },
    { name: "P" },
  ] as unknown as StyledElement[];
  const lightElements = new Map([
    [101, { position: 1, name: "BODY", media: undefined }],
    [102, { position: 2, name: "A", media: undefined }],
    [103, { position: 3, name: "P", media: undefined }],
  ]);
  const positions = positionsOf(1, 2, 3);
  const plain = stateProperties.map(() => "x");
  const changedValues = stateProperties.map((property) =>
    property === "color" ? "y" : "x",
  );

  /** A session whose snapshots give, in turn, `reads`. */
  function session(reads: (() => Promise<unknown>)[]) {
    const calls: { method: string; params: unknown }[] = [];
    let read = 0;
    const answers: Record<string, () => Promise<unknown>> = {
      "DOM.pushNodesByBackendIdsToFrontend": () =>
        Promise.resolve({ nodeIds: [11, 12] }),
      "DOMSnapshot.captureSnapshot": () => {
        const next = reads[read];
        read += 1;
        return next?.() ?? Promise.reject(new Error("No more reads."));
      },
    };
    const fake = {
      send: (method: string, params?: unknown) => {
        calls.push({ method, params });
        return answers[method]?.() ?? Promise.resolve({});
      },
    };
    return { session: fake as unknown as CDPSession, calls };
  }
  /** The page read with the link's values. */
  const layoutWith = (link: readonly string[]) =>
    snapshot(nodes, [
      { node: 1, values: plain },
      { node: 2, values: link },
      { node: 3, values: plain },
    ]);

  it("forces each state, reads it after the transitions, and restores the page", async () => {
    const { session: cdp, calls } = session([
      () => Promise.resolve(layoutWith(plain)),
      () => Promise.resolve(layoutWith(changedValues)),
      () => Promise.resolve(layoutWith(plain)),
      () => Promise.resolve(layoutWith(plain)),
      () => Promise.resolve(layoutWith(plain)),
    ]);

    const states = await observeStates(
      cdp,
      page,
      styles,
      lightElements,
      positions,
      10_000,
    );

    expect(states).toStrictEqual({
      targets: 1,
      focusable: 1,
      truncated: false,
      hover: {
        changed: [{ styled: 1, before: plain, after: changedValues }],
        revealed: [],
      },
      focus: { changed: [], revealed: [] },
    });
    const methods = calls.map((call) => call.method);
    expect(methods.slice(0, 4)).toStrictEqual([
      "DOM.enable",
      "CSS.enable",
      "Animation.enable",
      "Animation.setPlaybackRate",
    ]);
    expect(calls[3]?.params).toStrictEqual({ playbackRate: animationRate });
    const forced = calls
      .filter((call) => call.method === "CSS.forcePseudoState")
      .map((call) => call.params);
    // The link is node 11, the body above it node 12.
    expect(forced).toStrictEqual([
      { nodeId: 11, forcedPseudoClasses: ["hover"] },
      { nodeId: 12, forcedPseudoClasses: ["hover"] },
      { nodeId: 11, forcedPseudoClasses: [] },
      { nodeId: 12, forcedPseudoClasses: [] },
      {
        nodeId: 11,
        forcedPseudoClasses: ["focus", "focus-visible", "focus-within"],
      },
      { nodeId: 12, forcedPseudoClasses: ["focus-within"] },
      { nodeId: 11, forcedPseudoClasses: [] },
      { nodeId: 12, forcedPseudoClasses: [] },
    ]);
    expect(
      calls.find(
        (call) => call.method === "DOM.pushNodesByBackendIdsToFrontend",
      )?.params,
    ).toStrictEqual({ backendNodeIds: [102, 101] });
    expect(methods.slice(-4)).toStrictEqual([
      "Animation.setPlaybackRate",
      "Animation.disable",
      "CSS.disable",
      "DOM.disable",
    ]);
    expect(calls.at(-4)?.params).toStrictEqual({ playbackRate: 1 });
    expect(methods).not.toContain("Runtime.evaluate");
    expect(methods).not.toContain("Input.dispatchMouseEvent");
    expect(
      methods.filter((method) => method === "DOMSnapshot.captureSnapshot"),
    ).toHaveLength(5);
  });

  it("reads each state against the read after the one before, and leaves out what stays changed", async () => {
    const { session: cdp } = session([
      () => Promise.resolve(layoutWith(plain)),
      // Hover: the link changes and stays changed after it is cleared.
      () => Promise.resolve(layoutWith(changedValues)),
      () => Promise.resolve(layoutWith(changedValues)),
      // Focus: compared with the read after hover, the link goes back.
      () => Promise.resolve(layoutWith(plain)),
      () => Promise.resolve(layoutWith(changedValues)),
    ]);

    const states = await observeStates(
      cdp,
      page,
      styles,
      lightElements,
      positions,
      10_000,
    );

    expect(states?.hover).toStrictEqual({ changed: [], revealed: [] });
    // The capture read no color for the link, so the read before matches.
    expect(states?.focus).toStrictEqual({
      changed: [{ styled: 1, before: changedValues, after: plain }],
      revealed: [],
    });
  });

  it("gives nothing when a read fails, clearing the states it forced and the rate", async () => {
    const { session: cdp, calls } = session([
      () => Promise.resolve(layoutWith(plain)),
      () => Promise.reject(new Error("The page went away.")),
    ]);

    const states = await observeStates(
      cdp,
      page,
      styles,
      lightElements,
      positions,
      10_000,
    );

    expect(states).toBeUndefined();
    const forced = calls
      .filter((call) => call.method === "CSS.forcePseudoState")
      .map((call) => call.params);
    expect(forced.slice(-2)).toStrictEqual([
      { nodeId: 11, forcedPseudoClasses: [] },
      { nodeId: 12, forcedPseudoClasses: [] },
    ]);
    expect(calls.at(-4)).toStrictEqual({
      method: "Animation.setPlaybackRate",
      params: { playbackRate: 1 },
    });
  });

  it("gives nothing when it takes longer than its time", async () => {
    vi.useFakeTimers();
    const { session: cdp } = session([
      () => new Promise<never>(() => undefined),
    ]);

    const pending = observeStates(
      cdp,
      page,
      styles,
      lightElements,
      positions,
      500,
    );
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(499);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(await pending).toBeUndefined();
  });
});
