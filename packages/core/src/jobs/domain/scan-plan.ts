import {
  namedViewports,
  parseViewport,
  type Viewport,
  viewportLabel,
  type ViewportName,
} from "../../capture/index.js";
import { type ScanProfile, scanProfiles } from "./job.js";

/** Most viewports one scan observes. */
export const maximumScanViewports = 3;

/** The viewports of each profile that chooses its own, in the order they run. */
export const profileViewports: Readonly<
  Record<Exclude<ScanProfile, "custom">, readonly ViewportName[]>
> = {
  quick: ["desktop"],
  deep: ["mobile", "tablet", "desktop"],
};

/** What a scan observes: its profile and its viewports, in the order they run. */
export interface ScanPlan {
  readonly profile: ScanProfile;
  /** One to `maximumScanViewports`, distinct, narrowest first, then shortest. */
  readonly viewports: readonly Viewport[];
  /** How each viewport is written, in the same order. */
  readonly labels: readonly string[];
}

/** Why a scan cannot be planned. */
export type ScanPlanProblem =
  "unsupported_profile" | "invalid_scan_plan" | "unsupported_viewport";

/**
 * The plan of a scan asking for `profile` and `viewports`, or why there is
 * none.
 *
 * - Without a profile, a scan is `quick`, or `custom` when it names
 *   viewports.
 * - `quick` and `deep` choose their own viewports and take none; `custom`
 *   needs them.
 * - Viewports are names or sizes (see `parseViewport`), one to
 *   `maximumScanViewports`, distinct once sizes with a name take it. They run
 *   narrowest first, then shortest, whatever the order asked.
 */
export function planScan(
  profile: string | undefined,
  viewports: readonly string[] | undefined,
): ScanPlan | ScanPlanProblem {
  const chosen = profile ?? (viewports === undefined ? "quick" : "custom");
  if (!(scanProfiles as readonly string[]).includes(chosen)) {
    return "unsupported_profile";
  }
  if ((chosen === "custom") !== (viewports !== undefined)) {
    return "invalid_scan_plan";
  }

  let sizes: Viewport[];
  if (chosen === "quick" || chosen === "deep") {
    sizes = profileViewports[chosen].map((name) => namedViewports[name]);
  } else {
    const asked = viewports ?? [];
    if (asked.length === 0 || asked.length > maximumScanViewports) {
      return "unsupported_viewport";
    }
    sizes = [];
    for (const label of asked) {
      const viewport = parseViewport(label);
      if (viewport === undefined) {
        return "unsupported_viewport";
      }
      sizes.push(viewport);
    }
    const labels = new Set(sizes.map(viewportLabel));
    if (labels.size !== sizes.length) {
      return "unsupported_viewport";
    }
    sizes.sort((a, b) => a.width - b.width || a.height - b.height);
  }

  return {
    profile: chosen as ScanProfile,
    viewports: sizes,
    labels: sizes.map(viewportLabel),
  };
}
