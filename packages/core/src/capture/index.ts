export {
  CaptureValidationError,
  type CaptureValidationErrorCode,
} from "./domain/capture-validation-error.js";
export { SessionId } from "./domain/session-id.js";
export type {
  Browser,
  BrowserSession,
  NavigationOutcome,
  ScopeDenialReason,
  ScopeGate,
} from "./application/browser.js";
export {
  BrowserUnavailableError,
  NavigationBlockedError,
  NavigationFailedError,
  SessionLimitReachedError,
  SessionNotFoundError,
} from "./application/capture-errors.js";
export type { Clock } from "./application/clock.js";
export type { SessionIdSource } from "./application/session-id-source.js";
export {
  type CaptureResult,
  type NavigationResult,
  SessionManager,
  type SessionManagerPorts,
  sessionIdleTimeout,
  sessionLimit,
  type SessionView,
} from "./application/session-manager.js";
export { EvidenceId } from "./domain/evidence-id.js";
export { SnapshotId } from "./domain/snapshot-id.js";
export {
  type CaptureLimitation,
  captureLimitations,
  desktopViewport,
  type Evidence,
  type EvidenceKind,
  evidenceKinds,
  evidenceMediaTypes,
  evidenceSizeLimits,
  isSha256,
  type Snapshot,
  type Viewport,
} from "./domain/snapshot.js";
export {
  documentSize,
  type DomNode,
  encodeUtf8,
  evidencePolicy,
  redactSecrets,
  sanitizeCss,
  sanitizeDocument,
  type SanitizedDocument,
  sanitizeUrl,
} from "./domain/sanitize.js";
export type { ArtifactStore } from "./application/artifact-store.js";
export type { CaptureIdSource } from "./application/capture-id-source.js";
export type { SnapshotStore } from "./application/snapshot-store.js";
export type { RawCapture } from "./application/browser.js";
export {
  CaptureNotInScopeError,
  CaptureTimeoutError,
  EvidenceNotFoundError,
  SnapshotNotFoundError,
} from "./application/capture-errors.js";
export {
  getEvidence,
  getSnapshot,
  listSnapshots,
  readEvidence,
  snapshotListLimit,
  type SnapshotWithEvidence,
} from "./application/evidence-queries.js";
