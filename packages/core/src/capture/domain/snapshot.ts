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
  | "blueprint_not_derived";

export const captureLimitations: readonly CaptureLimitation[] = [
  "screenshot_clipped",
  "screenshot_too_large",
  "dom_too_large",
  "css_too_large",
  "frames_not_captured",
  "shadow_roots_not_captured",
  "canvas_not_captured",
  "blueprint_not_derived",
];

/** Rendering conditions, in CSS pixels. */
export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/** The viewport every session renders at. */
export const desktopViewport: Viewport = { width: 1280, height: 800 };

/** One observation of a page. */
export interface Snapshot {
  readonly id: SnapshotId;
  readonly projectId: ProjectId;
  /** The page URL, without credentials, query string or fragment. */
  readonly url: string;
  readonly viewport: Viewport;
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
