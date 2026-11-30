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
