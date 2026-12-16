import type { CDPSession } from "playwright-core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { blueprintLimits } from "@velltric/core";

import {
  type AnimationRecord,
  readRunningAnimations,
  runningAnimationOf,
  styledByBackendNode,
} from "./cdp-animations.js";
import type { DomSnapshot } from "./cdp-capture.js";

/** A snapshot of `count` nodes, node `index` of backend identifier `index + 100`. */
const snapshot = (count: number): DomSnapshot => ({
  documents: [
    {
      nodes: {
        backendNodeId: Array.from({ length: count }, (_, index) => index + 100),
      },
    },
  ],
  strings: [],
});

/** Node 1 is styled first, node 3 second; node 2 is not styled. */
const positions = new Map([
  [1, 0],
  [3, 1],
]);
const styled = styledByBackendNode(snapshot(4), positions);

const record = (
  backendNodeId: number,
  overrides: Partial<AnimationRecord> = {},
): AnimationRecord => ({
  type: "CSSAnimation",
  playState: "running",
  source: {
    duration: 600,
    delay: 200,
    iterations: 1,
    easing: "linear",
    direction: "normal",
    fill: "both",
    backendNodeId,
  },
  ...overrides,
});

describe("styledByBackendNode", () => {
  it("gives the styled position of each styled node's backend identifier", () => {
    expect(styled).toStrictEqual(
      new Map([
        [101, 0],
        [103, 1],
      ]),
    );
  });
});

describe("runningAnimationOf", () => {
  it("keeps what the core reads of a record, its identifier and name left out", () => {
    expect(
      runningAnimationOf(
        { ...record(103), id: "7", name: "secret-id" } as AnimationRecord,
        styled,
      ),
    ).toStrictEqual({
      type: "CSSAnimation",
      styled: 1,
      duration: 600,
      delay: 200,
      iterations: 1,
      easing: "linear",
      direction: "normal",
      fill: "both",
      playState: "running",
    });
  });

  it("reads iterations left out or null as for ever", () => {
    const source = {
      duration: 600,
      delay: 200,
      easing: "linear",
      direction: "normal",
      fill: "both",
      backendNodeId: 101,
    };

    expect(
      runningAnimationOf({ type: "CSSAnimation", source }, styled)?.iterations,
    ).toBeNull();
    expect(
      runningAnimationOf(
        { type: "CSSAnimation", source: { ...source, iterations: null } },
        styled,
      )?.iterations,
    ).toBeNull();
  });

  it("takes values the browser left out as unknown", () => {
    expect(
      runningAnimationOf(
        { type: "WebAnimation", source: { backendNodeId: 101 } },
        styled,
      ),
    ).toStrictEqual({
      type: "WebAnimation",
      styled: 0,
      duration: Number.NaN,
      delay: Number.NaN,
      iterations: null,
      easing: "",
      direction: "",
      fill: "",
      playState: "",
    });
    expect(
      runningAnimationOf(
        {
          type: "WebAnimation",
          playState: 1,
          source: {
            backendNodeId: 101,
            duration: "1",
            iterations: "2",
            easing: 3,
            direction: 4,
            fill: 5,
          },
        } as unknown as AnimationRecord,
        styled,
      ),
    ).toMatchObject({
      duration: Number.NaN,
      iterations: Number.NaN,
      easing: "",
    });
  });

  it.each<[string, AnimationRecord]>([
    ["of an unknown kind", record(101, { type: "ScrollAnimation" })],
    ["of no kind", { source: { backendNodeId: 101 } }],
    ["on an element that is not styled", record(102)],
    ["on a node of no snapshot", record(999)],
    ["without an element", { type: "CSSAnimation", source: {} }],
    ["without a source", { type: "CSSAnimation" }],
  ])("keeps no animation %s", (_description, value) => {
    expect(runningAnimationOf(value, styled)).toBeUndefined();
  });
});

describe("readRunningAnimations", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A session that reports `records` when the domain is enabled, as Chromium does. */
  function session(
    records: readonly AnimationRecord[],
    enable: () => Promise<unknown> = () => Promise.resolve({}),
  ) {
    const calls: string[] = [];
    const listeners = new Set<
      (event: { animation: AnimationRecord }) => void
    >();
    const fake = {
      send: (method: string) => {
        calls.push(method);
        if (method === "Animation.enable") {
          for (const animation of records) {
            for (const listener of listeners) {
              listener({ animation });
            }
          }
          return enable();
        }
        return Promise.resolve({});
      },
      on: (
        event: string,
        listener: (event: { animation: AnimationRecord }) => void,
      ) => {
        calls.push(`on ${event}`);
        listeners.add(listener);
        return fake;
      },
      off: (
        event: string,
        listener: (event: { animation: AnimationRecord }) => void,
      ) => {
        calls.push(`off ${event}`);
        listeners.delete(listener);
        return fake;
      },
    };
    return { session: fake as unknown as CDPSession, calls, listeners };
  }

  it("keeps the styled elements' running animations, then disables the domain", async () => {
    const {
      session: cdp,
      calls,
      listeners,
    } = session([
      record(101),
      record(102),
      record(103, { type: "CSSTransition" }),
      record(103, { type: "WebAnimation" }),
    ]);

    const running = await readRunningAnimations(
      cdp,
      snapshot(4),
      positions,
      1_000,
    );

    expect(
      running?.animations.map((animation) => [
        animation.type,
        animation.styled,
      ]),
    ).toStrictEqual([
      ["CSSAnimation", 0],
      ["CSSTransition", 1],
      ["WebAnimation", 1],
    ]);
    expect(running?.truncated).toBe(false);
    expect(calls).toStrictEqual([
      "on Animation.animationStarted",
      "Animation.enable",
      "off Animation.animationStarted",
      "Animation.disable",
    ]);
    expect(listeners.size).toBe(0);
  });

  it("keeps at most the bound of animations, and records the cut", async () => {
    const { runningAnimations } = blueprintLimits;
    const read = async (count: number) =>
      readRunningAnimations(
        session([
          record(102),
          ...Array.from({ length: count }, () => record(101)),
        ]).session,
        snapshot(4),
        positions,
        1_000,
      );

    const exact = await read(runningAnimations);
    expect(exact?.animations).toHaveLength(runningAnimations);
    expect(exact?.truncated).toBe(false);
    const cut = await read(runningAnimations + 1);
    expect(cut?.animations).toHaveLength(runningAnimations);
    expect(cut?.truncated).toBe(true);
  });

  it("gives nothing when enabling the domain fails, and still disables it", async () => {
    const { session: cdp, calls } = session([record(101)], () =>
      Promise.reject(new Error("Animation is unavailable.")),
    );

    expect(
      await readRunningAnimations(cdp, snapshot(4), positions, 1_000),
    ).toBeUndefined();
    expect(calls.at(-1)).toBe("Animation.disable");
  });

  it("gives nothing when it takes longer than its time", async () => {
    vi.useFakeTimers();
    const { session: cdp } = session(
      [record(101)],
      () => new Promise<never>(() => undefined),
    );

    const pending = readRunningAnimations(cdp, snapshot(4), positions, 500);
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
