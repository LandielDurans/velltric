import type { SessionId } from "../domain/session-id.js";
import type { ScopeDenialReason } from "./browser.js";

/** No open session has this identifier. */
export class SessionNotFoundError extends Error {
  readonly sessionId: SessionId;

  constructor(sessionId: SessionId) {
    super("The session does not exist or is closed.");
    this.name = "SessionNotFoundError";
    this.sessionId = sessionId;
  }
}

/** As many sessions as allowed are already open. */
export class SessionLimitReachedError extends Error {
  readonly limit: number;

  constructor(limit: number) {
    super(
      `At most ${String(limit)} sessions can be open at once; close one first.`,
    );
    this.name = "SessionLimitReachedError";
    this.limit = limit;
  }
}

/**
 * The URL, or a redirect of it, is outside the authorized scope. The message
 * never includes the URL.
 */
export class NavigationBlockedError extends Error {
  readonly reason: ScopeDenialReason;

  constructor(reason: ScopeDenialReason) {
    super(
      "The navigation was blocked because it leaves the authorized scope of the project.",
    );
    this.name = "NavigationBlockedError";
    this.reason = reason;
  }
}

/** The page could not be loaded, for a reason unrelated to the scope. */
export class NavigationFailedError extends Error {
  constructor() {
    super("The page could not be loaded: a network failure or a timeout.");
    this.name = "NavigationFailedError";
  }
}

/** No browser is installed for the browser adapter. */
export class BrowserUnavailableError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = "BrowserUnavailableError";
  }
}
