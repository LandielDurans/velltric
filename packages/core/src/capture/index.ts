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
  redactSecrets,
  sanitizeCss,
  sanitizeDocument,
  type SanitizedDocument,
  sanitizeUrl,
} from "./domain/sanitize.js";
