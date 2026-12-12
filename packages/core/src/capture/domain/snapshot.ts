import type { ProjectId } from "../../workspace/index.js";
import type { EvidenceId } from "./evidence-id.js";
import type { SnapshotId } from "./snapshot-id.js";

/** What a capture stores about a page. */
export type EvidenceKind = "screenshot" | "dom" | "css";

export const evidenceKinds: readonly EvidenceKind[] = [
  "screenshot",
  "dom",
  "css",
];

/** Media type of each kind of evidence. */
export const evidenceMediaTypes: Readonly<Record<EvidenceKind, string>> = {
  screenshot: "image/png",
  dom: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
};

/** Largest evidence of each kind that is stored, in bytes. */
export const evidenceSizeLimits: Readonly<Record<EvidenceKind, number>> = {
  screenshot: 20 * 1024 * 1024,
  dom: 10 * 1024 * 1024,
  css: 10 * 1024 * 1024,
};

/**
 * What a snapshot does not show. The `*_too_large` limitations mean that the
 * evidence was not stored and the snapshot is partial; the others describe
 * what the stored evidence leaves out.
 */
export type CaptureLimitation =
  | "screenshot_clipped"
  | "screenshot_too_large"
  | "dom_too_large"
  | "css_too_large"
  | "frames_not_captured"
  | "shadow_roots_not_captured"
  | "canvas_not_captured"
  | "blueprint_not_derived"
  | "device_not_emulated";

export const captureLimitations: readonly CaptureLimitation[] = [
  "screenshot_clipped",
  "screenshot_too_large",
  "dom_too_large",
  "css_too_large",
  "frames_not_captured",
  "shadow_roots_not_captured",
  "canvas_not_captured",
  "blueprint_not_derived",
  "device_not_emulated",
];

/** Rendering conditions, in CSS pixels. */
export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/** The viewports a scan can observe, by name. */
export type ViewportName = "mobile" | "tablet" | "desktop";

/** The named viewports, in the order a scan observes them. */
export const viewportNames: readonly ViewportName[] = [
  "mobile",
  "tablet",
  "desktop",
];

/**
 * The size of each named viewport. Only the size is emulated: no mobile user
 * agent, touch or device pixel ratio, so a snapshot narrower than `desktop`
 * records `device_not_emulated`.
 */
export const namedViewports: Readonly<Record<ViewportName, Viewport>> = {
  mobile: { width: 390, height: 844 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1280, height: 800 },
};

/** The viewport a session renders at outside a scan. */
export const desktopViewport: Viewport = namedViewports.desktop;

/** The name of a viewport's size, or `undefined` for another size. */
export function viewportName(viewport: Viewport): ViewportName | undefined {
  return viewportNames.find(
    (name) =>
      namedViewports[name].width === viewport.width &&
      namedViewports[name].height === viewport.height,
  );
}

/** Bounds of a viewport given by its size, in whole CSS pixels. */
export const customViewportBounds = {
  minWidth: 320,
  maxWidth: 3840,
  minHeight: 320,
  maxHeight: 2160,
} as const;

/**
 * How a viewport is written: its name when its size has one, otherwise its
 * size as `WIDTHxHEIGHT`, for example `1440x900`.
 */
export function viewportLabel(viewport: Viewport): string {
  return (
    viewportName(viewport) ??
    `${String(viewport.width)}x${String(viewport.height)}`
  );
}

// A size: whole numbers without a leading zero, a lowercase `x` between.
const sizeLabel = /^([1-9][0-9]{2,3})x([1-9][0-9]{2,3})$/;

/**
 * The viewport a label names: a viewport name, or a size written
 * `WIDTHxHEIGHT` within `customViewportBounds`; `undefined` for anything
 * else. A size equal to a named viewport is that viewport.
 */
export function parseViewport(label: string): Viewport | undefined {
  if ((viewportNames as readonly string[]).includes(label)) {
    return namedViewports[label as ViewportName];
  }
  const match = sizeLabel.exec(label);
  if (match === null) {
    return undefined;
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (
    width < customViewportBounds.minWidth ||
    width > customViewportBounds.maxWidth ||
    height < customViewportBounds.minHeight ||
    height > customViewportBounds.maxHeight
  ) {
    return undefined;
  }
  const name = viewportName({ width, height });
  return name === undefined ? { width, height } : namedViewports[name];
}

/** Whether a viewport is narrower than `desktop`: its device is not emulated. */
export function isNarrowerThanDesktop(viewport: Viewport): boolean {
  return viewport.width < desktopViewport.width;
}

/** One observation of a page. */
export interface Snapshot {
  readonly id: SnapshotId;
  readonly projectId: ProjectId;
  /** The page URL, without credentials, query string or fragment. */
  readonly url: string;
  readonly viewport: Viewport;
  /**
   * The selector of the section the snapshot was restricted to, as recorded
   * (see `recordedSection`), or `null` for the whole page.
   */
  readonly section: string | null;
  /** When the capture happened, as an ISO 8601 UTC timestamp. */
  readonly capturedAt: string;
  /** False when some evidence was too large to be stored. */
  readonly complete: boolean;
  readonly limitations: readonly CaptureLimitation[];
}

/** Sanitized content stored for a snapshot, addressed by its SHA-256. */
export interface Evidence {
  readonly id: EvidenceId;
  readonly snapshotId: SnapshotId;
  readonly projectId: ProjectId;
  readonly kind: EvidenceKind;
  readonly mediaType: string;
  readonly byteSize: number;
  /** SHA-256 of the stored bytes, as 64 lowercase hexadecimal digits. */
  readonly sha256: string;
}

/** Whether a text is a SHA-256 digest as the artifact store writes it. */
export function isSha256(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}
