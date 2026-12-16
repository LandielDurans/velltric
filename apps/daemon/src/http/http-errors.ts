import {
  CaptureNotInScopeError,
  CaptureTimeoutError,
  InvalidSectionError,
  SectionNotFoundError,
  BlueprintNotFoundError,
  JobFinishedError,
  JobNotFoundError,
  JobQueueFullError,
  JobsValidationError,
  InvalidScanPlanError,
  UnsupportedProfileError,
  UnsupportedViewportError,
  EvidenceNotFoundError,
  SnapshotNotFoundError,
  BrowserUnavailableError,
  CaptureValidationError,
  NavigationBlockedError,
  NavigationFailedError,
  SessionLimitReachedError,
  SessionNotFoundError,
  DuplicateProjectIdError,
  DuplicateReferenceIdError,
  PrimaryReferenceExistsError,
  ProjectNotFoundError,
  ProjectInUseError,
  ScopeGrantExistsError,
  ScopeGrantNotFoundError,
  ScopeGrantRefusedError,
  WorkspaceValidationError,
} from "@velltric/core";
import { z } from "zod";

import type { ErrorBody } from "@velltric/contracts";

/**
 * Builds the 400 failure for a request body that does not match its schema.
 * Only paths and messages are reported, never the submitted values.
 */
export function invalidRequest(error: z.ZodError): HttpError {
  return new HttpError(400, "invalid_request", "The request is not valid.", {
    issues: error.issues.map((issue) => ({
      path: issue.path.map(String),
      message: issue.message,
    })),
  });
}

/** A failure that is already mapped to an HTTP status and error code. */
export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: unknown;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface MappedError {
  readonly statusCode: number;
  readonly body: ErrorBody;
}

/**
 * Maps any failure to a status and the single error body. Messages are
 * constant or come from domain errors, whose messages never include input
 * values; nothing else from the failure reaches the client. A schema failure
 * that is not wrapped by `invalidRequest` is a server fault (500).
 */
export function mapError(error: unknown): MappedError {
  if (error instanceof HttpError) {
    return mapped(error.statusCode, error.code, error.message, error.details);
  }

  if (error instanceof WorkspaceValidationError) {
    return mapped(400, error.code, error.message);
  }

  if (error instanceof CaptureValidationError) {
    return mapped(400, error.code, error.message);
  }

  if (error instanceof SnapshotNotFoundError) {
    return mapped(404, "snapshot_not_found", error.message);
  }

  if (error instanceof ProjectInUseError) {
    return mapped(409, "project_in_use", error.message);
  }

  if (error instanceof JobsValidationError) {
    return mapped(400, error.code, error.message);
  }

  if (error instanceof UnsupportedProfileError) {
    return mapped(400, "unsupported_profile", error.message);
  }

  if (error instanceof InvalidScanPlanError) {
    return mapped(400, "invalid_scan_plan", error.message);
  }

  if (error instanceof UnsupportedViewportError) {
    return mapped(400, "unsupported_viewport", error.message);
  }

  if (error instanceof JobNotFoundError) {
    return mapped(404, "job_not_found", error.message);
  }

  if (error instanceof JobFinishedError) {
    return mapped(409, "job_finished", error.message);
  }

  if (error instanceof JobQueueFullError) {
    return mapped(409, "job_queue_full", error.message);
  }

  if (error instanceof BlueprintNotFoundError) {
    return mapped(404, "blueprint_not_found", error.message);
  }

  if (error instanceof EvidenceNotFoundError) {
    return mapped(404, "evidence_not_found", error.message);
  }

  if (error instanceof CaptureNotInScopeError) {
    return mapped(422, "capture_not_in_scope", error.message);
  }

  if (error instanceof InvalidSectionError) {
    return mapped(422, "invalid_section", error.message);
  }

  if (error instanceof SectionNotFoundError) {
    return mapped(422, "section_not_found", error.message);
  }

  if (error instanceof CaptureTimeoutError) {
    return mapped(504, "capture_timeout", error.message);
  }

  if (error instanceof SessionNotFoundError) {
    return mapped(404, "session_not_found", error.message);
  }

  if (error instanceof SessionLimitReachedError) {
    return mapped(409, "session_limit_reached", error.message);
  }

  // The reason tells the caller which scope rule refused the URL; the URL
  // itself is never repeated.
  if (error instanceof NavigationBlockedError) {
    return mapped(422, "navigation_blocked", error.message, {
      reason: error.reason,
    });
  }

  if (error instanceof NavigationFailedError) {
    return mapped(502, "navigation_failed", error.message);
  }

  if (error instanceof BrowserUnavailableError) {
    return mapped(503, "browser_unavailable", error.message);
  }

  if (error instanceof ProjectNotFoundError) {
    return mapped(404, "project_not_found", "The project does not exist.");
  }

  if (error instanceof DuplicateProjectIdError) {
    return mapped(409, "project_already_exists", "The project already exists.");
  }

  if (error instanceof PrimaryReferenceExistsError) {
    return mapped(
      409,
      "primary_reference_exists",
      "The project already has a primary reference.",
    );
  }

  if (error instanceof DuplicateReferenceIdError) {
    return mapped(
      409,
      "reference_already_exists",
      "The reference already exists.",
    );
  }

  // The destination policy refused a grant; the reason is the error code.
  if (error instanceof ScopeGrantRefusedError) {
    return mapped(400, error.reason, error.message);
  }

  if (error instanceof ScopeGrantExistsError) {
    return mapped(
      409,
      "scope_grant_exists",
      "The project already has a grant for this origin and path prefix.",
    );
  }

  if (error instanceof ScopeGrantNotFoundError) {
    return mapped(
      404,
      "scope_grant_not_found",
      "The scope grant does not exist.",
    );
  }

  const statusCode = frameworkStatus(error);

  if (statusCode === 413) {
    return mapped(413, "payload_too_large", "The request body is too large.");
  }

  if (statusCode === 415) {
    return mapped(
      415,
      "unsupported_media_type",
      "The request body must be JSON.",
    );
  }

  if (statusCode === 400) {
    return mapped(400, "invalid_request", "The request is not valid.");
  }

  if (statusCode === 431) {
    return mapped(
      431,
      "headers_too_large",
      "The request headers are too large.",
    );
  }

  // Fastify rejects a route parameter longer than its limit before routing.
  if (statusCode === 414) {
    return mapped(414, "uri_too_long", "The request URI is too long.");
  }

  // Any other client error the framework reports keeps its status: a client
  // mistake must never be answered as a server fault.
  if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
    return mapped(statusCode, "invalid_request", "The request is not valid.");
  }

  return mapped(500, "internal_error", "An internal error occurred.");
}

function mapped(
  statusCode: number,
  code: string,
  message: string,
  details?: unknown,
): MappedError {
  return {
    statusCode,
    body: {
      error:
        details === undefined ? { code, message } : { code, message, details },
    },
  };
}

// Fastify reports body parsing, URL and routing failures as errors carrying a
// statusCode.
function frameworkStatus(error: unknown): number | undefined {
  return error instanceof Error &&
    "statusCode" in error &&
    typeof error.statusCode === "number"
    ? error.statusCode
    : undefined;
}
