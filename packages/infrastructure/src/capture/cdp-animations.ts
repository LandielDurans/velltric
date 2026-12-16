import {
  blueprintLimits,
  CaptureTimeoutError,
  type RunningAnimation,
  type RunningAnimationType,
  runningAnimationTypes,
  type RunningCapture,
} from "@velltric/core";
import type { CDPSession } from "playwright-core";

import type { DomSnapshot } from "./cdp-capture.js";

/** Longest reading the running animations may take, in milliseconds. */
export const runningTimeout = 2_000;

/**
 * Time the capture keeps for itself after the running animations, in
 * milliseconds: they are not read when less than this is left.
 */
export const runningMargin = 1_000;

/** The part of an `Animation.animationStarted` record this adapter reads. */
export interface AnimationRecord {
  readonly type?: string;
  readonly playState?: string;
  readonly source?: {
    readonly duration?: number;
    readonly delay?: number;
    /** Absent or `null` when it plays for ever: JSON has no infinity. */
    readonly iterations?: number | null;
    readonly easing?: string;
    readonly direction?: string;
    readonly fill?: string;
    readonly backendNodeId?: number;
  };
}

const types: ReadonlySet<string> = new Set(runningAnimationTypes);

/**
 * The positions among the styled elements of their backend node
 * identifiers: what an animation record names its element by.
 */
export function styledByBackendNode(
  snapshot: DomSnapshot,
  positions: ReadonlyMap<number, number>,
): ReadonlyMap<number, number> {
  const ids = snapshot.documents[0]?.nodes.backendNodeId ?? [];
  const styled = new Map<number, number>();
  for (const [index, position] of positions) {
    const id = ids[index];
    if (id !== undefined) {
      styled.set(id, position);
    }
  }
  return styled;
}

/**
 * A record as a running animation of a styled element, its identifier and
 * name left out; `undefined` for one of another kind or on an element that
 * is not styled: in a shadow tree, a frame, a pseudo-element, or outside
 * the section. A value the browser left out is taken as not a number, for
 * the core to leave out.
 */
export function runningAnimationOf(
  record: AnimationRecord,
  styled: ReadonlyMap<number, number>,
): RunningAnimation | undefined {
  const source = record.source;
  const at =
    source?.backendNodeId === undefined
      ? undefined
      : styled.get(source.backendNodeId);
  if (
    record.type === undefined ||
    !types.has(record.type) ||
    at === undefined
  ) {
    return undefined;
  }
  const number = (value: unknown) =>
    typeof value === "number" ? value : Number.NaN;
  return {
    type: record.type as RunningAnimationType,
    styled: at,
    duration: number(source?.duration),
    delay: number(source?.delay),
    iterations:
      source?.iterations === undefined || source.iterations === null
        ? null
        : number(source.iterations),
    easing: typeof source?.easing === "string" ? source.easing : "",
    direction: typeof source?.direction === "string" ? source.direction : "",
    fill: typeof source?.fill === "string" ? source.fill : "",
    playState: typeof record.playState === "string" ? record.playState : "",
  };
}

/**
 * Reads the animations the browser is running on the styled elements, CSS
 * animations, CSS transitions and Web Animations, through the DevTools
 * Protocol, running no code in the page: enabling the `Animation` domain
 * makes the browser report each running one before it answers. At most
 * `blueprintLimits.runningAnimations` are kept, in the order reported; the
 * domain is disabled after. At most `wait` milliseconds; `undefined` when
 * it fails or takes longer, the disabling then left to the browser, which
 * disables it when the capture detaches its DevTools session.
 */
export async function readRunningAnimations(
  session: CDPSession,
  snapshot: DomSnapshot,
  positions: ReadonlyMap<number, number>,
  wait: number,
): Promise<RunningCapture | undefined> {
  const styled = styledByBackendNode(snapshot, positions);
  const animations: RunningAnimation[] = [];
  let truncated = false;
  const onStarted = (event: { animation: AnimationRecord }) => {
    const animation = runningAnimationOf(event.animation, styled);
    if (animation === undefined) {
      return;
    }
    if (animations.length === blueprintLimits.runningAnimations) {
      truncated = true;
    } else {
      animations.push(animation);
    }
  };

  const read = async (): Promise<RunningCapture> => {
    session.on("Animation.animationStarted", onStarted);
    try {
      await session.send("Animation.enable");
      return { animations: [...animations], truncated };
    } finally {
      session.off("Animation.animationStarted", onStarted);
      await session.send("Animation.disable").catch(() => undefined);
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new CaptureTimeoutError());
    }, wait);
  });
  try {
    return await Promise.race([read(), expired]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
