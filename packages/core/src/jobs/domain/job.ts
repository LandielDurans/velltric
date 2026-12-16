import type { CaptureLimitation, SessionId } from "../../capture/index.js";
import type { ProjectId } from "../../workspace/index.js";
import type { JobId } from "./job-id.js";

/** Where a job is in its life. */
export type JobState =
  | "queued"
  | "running"
  | "cancelling"
  | "completed"
  | "partial"
  | "failed"
  | "cancelled"
  | "interrupted";

export const jobStates: readonly JobState[] = [
  "queued",
  "running",
  "cancelling",
  "completed",
  "partial",
  "failed",
  "cancelled",
  "interrupted",
];

/** States a job never leaves. */
export const finishedJobStates: readonly JobState[] = [
  "completed",
  "partial",
  "failed",
  "cancelled",
  "interrupted",
];

/** States of a job the daemon was still working on. */
export const unfinishedJobStates: readonly JobState[] = [
  "queued",
  "running",
  "cancelling",
];

/** The step a running scan is in, or the last one it reached. */
export type JobStage = "navigating" | "capturing";

export const jobStages: readonly JobStage[] = ["navigating", "capturing"];

/**
 * Analysis profiles a scan accepts: `quick` observes `desktop`, `deep` every
 * named viewport, `custom` the viewports the scan names. All of them run the
 * same analysis for now.
 */
export type ScanProfile = "quick" | "deep" | "custom";

export const scanProfiles: readonly ScanProfile[] = ["quick", "deep", "custom"];

/**
 * Why a job failed. Codes only: never a URL or a page detail.
 */
export type JobErrorCode =
  | "navigation_blocked"
  | "navigation_failed"
  | "capture_not_in_scope"
  | "capture_timeout"
  | "session_not_found"
  | "browser_unavailable"
  | "job_timeout"
  | "url_too_long"
  | "invalid_section"
  | "section_not_found"
  | "job_failed";

export const jobErrorCodes: readonly JobErrorCode[] = [
  "navigation_blocked",
  "navigation_failed",
  "capture_not_in_scope",
  "capture_timeout",
  "session_not_found",
  "browser_unavailable",
  "job_timeout",
  "url_too_long",
  "invalid_section",
  "section_not_found",
  "job_failed",
];

/** Longest URL a job records, as its target or its result, in characters. */
export const maximumJobUrlLength = 2048;

/**
 * An HTTP status as a job records it: one outside 100 to 599, which a page
 * can send, is recorded as `null`, like a missing response.
 */
export function recordedStatus(status: number | null): number | null {
  return status !== null &&
    Number.isSafeInteger(status) &&
    status >= 100 &&
    status <= 599
    ? status
    : null;
}

/**
 * Why a scan is partial: a capture's evidence or blueprint is missing, a
 * viewport failed, or cancellation stopped the viewports left.
 */
export type ScanLimitation =
  | Extract<
      CaptureLimitation,
      | "screenshot_too_large"
      | "dom_too_large"
      | "css_too_large"
      | "blueprint_not_derived"
    >
  | "viewport_failed"
  | "viewport_cancelled";

/** Limitations that make a scan partial. */
export const partialScanLimitations: readonly ScanLimitation[] = [
  "screenshot_too_large",
  "dom_too_large",
  "css_too_large",
  "blueprint_not_derived",
  "viewport_failed",
  "viewport_cancelled",
];

/** What a scan produced at one viewport. */
export interface ScanCapture {
  /** The viewport's name, or its size written `WIDTHxHEIGHT`. */
  readonly viewport: string;
  /** The final URL, without query string or fragment. */
  readonly url: string;
  /**
   * HTTP status of the main document, or `null` without a response or when
   * it is outside 100 to 599.
   */
  readonly status: number | null;
  readonly blockedRequests: number;
  /** The origins of refused requests, as navigation reports them. */
  readonly blockedOrigins: readonly string[];
  readonly snapshotId: string;
  readonly blueprintId: string | null;
}

/** What a scan produced: a capture for each viewport that stored one. */
export interface ScanResult {
  /** At least one, in the order the viewports ran. */
  readonly captures: readonly ScanCapture[];
}

/**
 * A managed operation and its durable status. The Foundation's only kind is
 * a scan: navigate a session to a URL, then capture the page. A job record
 * holds no page content, and its target keeps no query string or fragment.
 */
export interface Job {
  readonly id: JobId;
  readonly projectId: ProjectId;
  readonly sessionId: SessionId;
  readonly kind: "scan";
  readonly profile: ScanProfile;
  /**
   * The viewports to observe, in the order they run, each its name or its
   * size written `WIDTHxHEIGHT`; one to three.
   */
  readonly viewports: readonly string[];
  /**
   * The selector of the section every capture is restricted to, as recorded
   * (see `recordedSection`), or `null` for the whole page.
   */
  readonly section: string | null;
  readonly state: JobState;
  /** The step running, or the last one reached; `null` before the first. */
  readonly stage: JobStage | null;
  /** The URL asked for, without credentials, query string or fragment. */
  readonly targetUrl: string;
  /** ISO 8601 UTC timestamps. */
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  /** Set when a capture was stored: `completed`, `partial`, or later. */
  readonly result: ScanResult | null;
  /** Set when the job failed. */
  readonly error: JobErrorCode | null;
  /** Why a partial scan is partial. */
  readonly limitations: readonly ScanLimitation[];
}

// The allowed transitions; finished states have none.
const transitions: ReadonlyMap<JobState, readonly JobState[]> = new Map<
  JobState,
  readonly JobState[]
>([
  ["queued", ["running", "cancelled", "interrupted"]],
  ["running", ["cancelling", "completed", "partial", "failed", "interrupted"]],
  [
    "cancelling",
    ["cancelled", "completed", "partial", "failed", "interrupted"],
  ],
]);

/** Whether a job may go from `from` to `to`. */
export function canTransition(from: JobState, to: JobState): boolean {
  return transitions.get(from)?.includes(to) ?? false;
}

/** Whether a job is in a state it never leaves. */
export function isFinished(state: JobState): boolean {
  return finishedJobStates.includes(state);
}

/**
 * The job in state `to`, with `changes` applied. Raises `TypeError` for a
 * transition the state machine does not allow: that is a programming error.
 */
export function transition(
  job: Job,
  to: JobState,
  changes: Partial<
    Pick<
      Job,
      "stage" | "startedAt" | "finishedAt" | "result" | "error" | "limitations"
    >
  > = {},
): Job {
  if (!canTransition(job.state, to)) {
    throw new TypeError(`A job cannot go from ${job.state} to ${to}.`);
  }

  return { ...job, ...changes, state: to };
}
