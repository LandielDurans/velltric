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

/** No snapshot with this identifier exists. */
export class SnapshotNotFoundError extends Error {
  constructor() {
    super("The snapshot does not exist.");
    this.name = "SnapshotNotFoundError";
  }
}

/** No blueprint matches: the identifier, the snapshot or the project has none. */
export class BlueprintNotFoundError extends Error {
  constructor() {
    super("The blueprint does not exist.");
    this.name = "BlueprintNotFoundError";
  }
}

/** No evidence with this identifier exists. */
export class EvidenceNotFoundError extends Error {
  constructor() {
    super("The evidence does not exist.");
    this.name = "EvidenceNotFoundError";
  }
}

/** The page loaded in the session is outside the authorized scope. */
export class CaptureNotInScopeError extends Error {
  constructor() {
    super(
      "The page loaded in the session is outside the authorized scope, so it was not captured.",
    );
    this.name = "CaptureNotInScopeError";
  }
}

/** Collecting the page took longer than allowed. */
export class CaptureTimeoutError extends Error {
  constructor() {
    super("Capturing the page took too long; nothing was stored.");
    this.name = "CaptureTimeoutError";
  }
}

/** The browser does not accept the section's selector as CSS. */
export class InvalidSectionError extends Error {
  constructor() {
    super(
      "The section is not a valid CSS selector of 1 to 300 characters without control characters.",
    );
    this.name = "InvalidSectionError";
  }
}

/**
 * No element of the main document matches the section's selector, or the
 * first that does is not rendered with a non-empty box on the page.
 */
export class SectionNotFoundError extends Error {
  constructor() {
    super(
      "The section's selector matches no element of the page's main document rendered with a non-empty box on the page.",
    );
    this.name = "SectionNotFoundError";
  }
}

/** No browser is installed for the browser adapter. */
export class BrowserUnavailableError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = "BrowserUnavailableError";
  }
}

/**
 * A viewport that does not exist, or a scan with viewports repeated, too
 * many or none.
 */
export class UnsupportedViewportError extends Error {
  constructor() {
    super(
      'A viewport is "mobile", "tablet", "desktop" or a size such as "1440x900", 320 to 3840 wide and 320 to 2160 high; a scan takes 1 to 3 distinct ones.',
    );
    this.name = "UnsupportedViewportError";
  }
}
