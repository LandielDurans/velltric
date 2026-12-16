import {
  blueprintLimits,
  CaptureTimeoutError,
  type StateObservation,
  stateProperties,
  type StatesCapture,
  type StyledElement,
  stateTarget,
} from "@velltric/core";
import type { CDPSession } from "playwright-core";

import type { DomSnapshot, LightElement } from "./cdp-capture.js";

/** Longest forcing and reading the states may take, in milliseconds. */
export const statesTimeout = 10_000;

/**
 * Time the capture keeps for itself after the states, in milliseconds: they
 * are not forced when less than this is left.
 */
export const statesMargin = 1_000;

/**
 * The playback rate the page's animations and transitions run at while the
 * states are forced, so that each reaches its end within `stateSettle`.
 */
export const animationRate = 100_000;

/** Time left for transitions after each change, in milliseconds. */
export const stateSettle = 100;

/** The interactive elements a state is forced on, and their ancestors. */
export interface StateTargets {
  /** Backend node identifiers of the targets, in document order. */
  readonly targets: readonly number[];
  /** Those of the targets that can take focus, in document order. */
  readonly focusable: readonly number[];
  /** Whether the page has more targets than `blueprintLimits.stateTargets`. */
  readonly truncated: boolean;
  /** The pseudo-classes forced on each node in each state. */
  readonly hover: ReadonlyMap<number, readonly string[]>;
  readonly focus: ReadonlyMap<number, readonly string[]>;
}

const string = (snapshot: DomSnapshot, index: number | undefined) =>
  index === undefined || index < 0 ? "" : (snapshot.strings[index] ?? "");

/**
 * The state targets among the styled elements, `stateTarget` deciding, at
 * most `blueprintLimits.stateTargets` in document order, and what each state
 * forces: `hover` on the targets and every element above them, `focus`,
 * `focus-visible` and `focus-within` on the focusable targets, `focus-within`
 * on every element above those.
 */
export function stateTargetsOf(
  snapshot: DomSnapshot,
  positions: ReadonlyMap<number, number>,
): StateTargets {
  const nodes = snapshot.documents[0]?.nodes;
  const targets: number[] = [];
  const focusable: number[] = [];
  const hover = new Map<number, string[]>();
  const focus = new Map<number, string[]>();
  let truncated = false;
  const force = (
    forced: Map<number, string[]>,
    index: number,
    classes: readonly string[],
  ) => {
    const backendNodeId = nodes?.backendNodeId?.[index];
    if (backendNodeId === undefined) {
      return;
    }
    const current = forced.get(backendNodeId) ?? [];
    forced.set(backendNodeId, [
      ...current,
      ...classes.filter((name) => !current.includes(name)),
    ]);
  };
  const ancestors = (
    forced: Map<number, string[]>,
    index: number,
    classes: readonly string[],
  ) => {
    for (
      let parent = nodes?.parentIndex?.[index] ?? -1;
      parent >= 0 && parent < index;
      parent = nodes?.parentIndex?.[parent] ?? -1
    ) {
      if (nodes?.nodeType?.[parent] === 1) {
        force(forced, parent, classes);
      }
    }
  };

  const indices = [...positions.keys()].toSorted((a, b) => a - b);
  for (const index of indices) {
    const pairs = nodes?.attributes?.[index] ?? [];
    const attribute = (name: string) => {
      for (let at = 0; at + 1 < pairs.length; at += 2) {
        if (string(snapshot, pairs[at]).toLowerCase() === name) {
          return string(snapshot, pairs[at + 1]);
        }
      }
      return undefined;
    };
    const kind = stateTarget(
      string(snapshot, nodes?.nodeName?.[index]),
      attribute,
    );
    if (kind === undefined) {
      continue;
    }
    if (targets.length === blueprintLimits.stateTargets) {
      truncated = true;
      break;
    }
    const backendNodeId = nodes?.backendNodeId?.[index];
    if (backendNodeId === undefined) {
      continue;
    }
    targets.push(backendNodeId);
    force(hover, index, ["hover"]);
    ancestors(hover, index, ["hover"]);
    if (kind === "focusable") {
      focusable.push(backendNodeId);
      force(focus, index, ["focus", "focus-visible", "focus-within"]);
      ancestors(focus, index, ["focus-within"]);
    }
  }
  return { targets, focusable, truncated, hover, focus };
}

/** A rendered element of a state snapshot: its values and its box. */
interface Rendered {
  readonly index: number;
  readonly values: readonly string[];
  readonly box: readonly number[];
}

/**
 * The elements of the main document, outside shadow trees and
 * pseudo-elements apart, that a snapshot taken with `stateProperties`
 * renders with a non-empty box, by backend node identifier.
 */
export function renderedOf(snapshot: DomSnapshot): Map<number, Rendered> {
  const main = snapshot.documents[0];
  const nodes = main?.nodes;
  const shadow = new Set(nodes?.shadowRootType?.index ?? []);
  const count = nodes?.nodeType?.length ?? 0;
  // Nodes come in document order, so a parent is known before its children.
  const inShadow: boolean[] = new Array<boolean>(count).fill(false);
  for (let index = 0; index < count; index += 1) {
    const parent = nodes?.parentIndex?.[index] ?? -1;
    inShadow[index] =
      shadow.has(index) ||
      (parent >= 0 && parent < index && inShadow[parent] === true);
  }
  const rendered = new Map<number, Rendered>();
  const layout = main?.layout;
  (layout?.nodeIndex ?? []).forEach((index, position) => {
    const backendNodeId = nodes?.backendNodeId?.[index];
    const box = layout?.bounds?.[position];
    const values = layout?.styles?.[position];
    if (
      backendNodeId === undefined ||
      rendered.has(backendNodeId) ||
      nodes?.nodeType?.[index] !== 1 ||
      inShadow[index] === true ||
      string(snapshot, nodes.nodeName?.[index]).startsWith("::") ||
      values === undefined ||
      box === undefined ||
      !((box[2] ?? 0) > 0 && (box[3] ?? 0) > 0)
    ) {
      return;
    }
    rendered.set(backendNodeId, {
      index,
      values: values.map((value) => string(snapshot, value)),
      box,
    });
  });
  return rendered;
}

/** The styled element's key of each state property it also holds. */
const styledKeys = stateProperties.map((property) => {
  const key = property.replace(/-([a-z])/g, (_, letter: string) =>
    letter.toUpperCase(),
  );
  return key as keyof StyledElement;
});

const sameValues = (a: Rendered, b: Rendered) =>
  a.values.length === b.values.length &&
  a.values.every((value, at) => value === b.values[at]);

/**
 * What one state changed, from the reads before it was forced, while it was
 * and after it was cleared: the styled elements whose values in the state
 * differ from those before, and the elements rendered in the state but
 * neither before nor after. Only what the state alone explains is kept: an
 * element whose values after differ from those before, or whose values
 * before differ from those of the capture, by an animation or a script that
 * ran meanwhile, is left out, and so is an element rendered after but not
 * before. With `within`, only the elements of those backend node
 * identifiers are revealed: those of a section.
 */
export function observationOf(
  before: ReadonlyMap<number, Rendered>,
  state: ReadonlyMap<number, Rendered>,
  after: ReadonlyMap<number, Rendered>,
  styles: readonly StyledElement[],
  lightElements: ReadonlyMap<number, LightElement>,
  positions: ReadonlyMap<number, number>,
  within?: ReadonlySet<number>,
): StateObservation {
  const changed: StateObservation["changed"][number][] = [];
  const revealed: Rendered[] = [];
  for (const [backendNodeId, during] of state) {
    const first = before.get(backendNodeId);
    const last = after.get(backendNodeId);
    if (first === undefined) {
      if (last === undefined && (within?.has(backendNodeId) ?? true)) {
        revealed.push(during);
      }
      continue;
    }
    if (
      sameValues(during, first) ||
      last === undefined ||
      !sameValues(last, first)
    ) {
      continue;
    }
    const position = lightElements.get(backendNodeId)?.position;
    const styled = position === undefined ? undefined : positions.get(position);
    const element = styled === undefined ? undefined : styles[styled];
    if (
      styled === undefined ||
      element === undefined ||
      styledKeys.some((key, at) => {
        const captured = element[key];
        return typeof captured === "string" && captured !== first.values[at];
      })
    ) {
      continue;
    }
    changed.push({ styled, before: first.values, after: during.values });
  }
  return {
    changed: changed.toSorted((a, b) => a.styled - b.styled),
    revealed: revealed
      .toSorted((a, b) => a.index - b.index)
      .map(({ box }) => ({
        x: box[0] ?? 0,
        y: box[1] ?? 0,
        width: box[2] ?? 0,
        height: box[3] ?? 0,
      })),
  };
}

const settle = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, stateSettle);
  });

async function forceAndRead(
  session: CDPSession,
  snapshot: DomSnapshot,
  styles: readonly StyledElement[],
  lightElements: ReadonlyMap<number, LightElement>,
  positions: ReadonlyMap<number, number>,
  within: ReadonlySet<number> | undefined,
): Promise<StatesCapture> {
  const targets = stateTargetsOf(snapshot, positions);
  const read = async () =>
    renderedOf(
      await session.send("DOMSnapshot.captureSnapshot", {
        computedStyles: [...stateProperties],
      }),
    );

  let forcedNodes: number[] = [];
  try {
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    await session.send("Animation.enable");
    await session.send("Animation.setPlaybackRate", {
      playbackRate: animationRate,
    });
    const backendNodeIds = [
      ...new Set([...targets.hover.keys(), ...targets.focus.keys()]),
    ];
    await session.send("DOM.getDocument", { depth: 0 });
    const { nodeIds } = await session.send(
      "DOM.pushNodesByBackendIdsToFrontend",
      { backendNodeIds },
    );
    const nodeOf = new Map(
      backendNodeIds.map((backendNodeId, at) => [
        backendNodeId,
        nodeIds[at] ?? 0,
      ]),
    );
    const force = (forced: ReadonlyMap<number, readonly string[]>) =>
      Promise.all(
        [...forced].flatMap(([backendNodeId, classes]) => {
          const nodeId = nodeOf.get(backendNodeId) ?? 0;
          return nodeId === 0
            ? []
            : [
                session.send("CSS.forcePseudoState", {
                  nodeId,
                  forcedPseudoClasses: [...classes],
                }),
              ];
        }),
      );
    const clear = (forced: ReadonlyMap<number, readonly string[]>) =>
      force(new Map([...forced.keys()].map((node) => [node, []])));

    // Transitions started before the rate was raised end first.
    await settle();
    let before = await read();
    // Each state is read between a read before it and one after it, the
    // latter serving as the next state's read before.
    const observe = async (forced: ReadonlyMap<number, readonly string[]>) => {
      forcedNodes = [...forced.keys()];
      await force(forced);
      await settle();
      const state = await read();
      await clear(forced);
      forcedNodes = [];
      await settle();
      const after = await read();
      const observation = observationOf(
        before,
        state,
        after,
        styles,
        lightElements,
        positions,
        within,
      );
      before = after;
      return observation;
    };
    const hover = await observe(targets.hover);
    const focus = await observe(targets.focus);
    return {
      targets: targets.targets.length,
      focusable: targets.focusable.length,
      truncated: targets.truncated,
      hover,
      focus,
    };
  } finally {
    if (forcedNodes.length > 0) {
      // Best effort: the nodes may be gone.
      await session
        .send("DOM.pushNodesByBackendIdsToFrontend", {
          backendNodeIds: forcedNodes,
        })
        .then(({ nodeIds }) =>
          Promise.all(
            nodeIds
              .filter((nodeId) => nodeId !== 0)
              .map((nodeId) =>
                session.send("CSS.forcePseudoState", {
                  nodeId,
                  forcedPseudoClasses: [],
                }),
              ),
          ),
        )
        .catch(() => undefined);
    }
    await session
      .send("Animation.setPlaybackRate", { playbackRate: 1 })
      .catch(() => undefined);
    await session.send("Animation.disable").catch(() => undefined);
    await session.send("CSS.disable").catch(() => undefined);
    await session.send("DOM.disable").catch(() => undefined);
  }
}

/**
 * Forces `hover` and `focus` on the page's interactive elements through the
 * DevTools Protocol, running no Velltric code in the page and dispatching no
 * input event, and reads what each changes against reads taken the same way
 * before and after it. The page's own code may still react to what the
 * styles do, such as a `transitionend` listener or an observer. The page's
 * animations run at `animationRate` meanwhile, so that each read gives the
 * end of its transitions; the rate and the states are restored after. At
 * most `wait` milliseconds; `undefined` when it fails or takes longer, the
 * restoring then left to the browser, which clears the forced states and
 * the rate when the capture detaches its DevTools session. With `within`,
 * the backend node identifiers of a section's nodes, only elements among
 * them are revealed; the targets are already the section's, as `positions`
 * holds only its elements.
 */
export async function observeStates(
  session: CDPSession,
  snapshot: DomSnapshot,
  styles: readonly StyledElement[],
  lightElements: ReadonlyMap<number, LightElement>,
  positions: ReadonlyMap<number, number>,
  wait: number,
  within?: ReadonlySet<number>,
): Promise<StatesCapture | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new CaptureTimeoutError());
    }, wait);
  });
  try {
    return await Promise.race([
      forceAndRead(session, snapshot, styles, lightElements, positions, within),
      expired,
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
