import {
  DaemonUnreachableError,
  InvalidResponseError,
  VelltricApiError,
} from "@velltric/client";
import {
  DaemonNotRunningError,
  DataDirectoryUnavailableError,
  UnsupportedPlatformError,
} from "@velltric/client/node";

/** Result of a tool call, in the shape the MCP SDK expects. */
export interface ToolResult {
  [key: string]: unknown;
  content: (
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string }
  )[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/** A successful call: the API body as structured content and as JSON text. */
export function success(body: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(body) }],
    structuredContent: body,
  };
}

/**
 * A failed call, reported as a tool error the model can read. Messages come
 * from known failures only; anything else gets a constant message, so no
 * unexpected detail, such as the token, reaches the model.
 */
export function failure(
  error: unknown,
  dataDirectory: string | undefined,
  startHint: (dataDirectory: string | undefined) => string,
): ToolResult {
  return {
    content: [
      { type: "text", text: describe(error, dataDirectory, startHint) },
    ],
    isError: true,
  };
}

function describe(
  error: unknown,
  dataDirectory: string | undefined,
  startHint: (dataDirectory: string | undefined) => string,
): string {
  if (error instanceof DaemonNotRunningError) {
    return `${error.message} ${startHint(error.dataDirectory)}`;
  }

  if (error instanceof DaemonUnreachableError) {
    return `The Velltric daemon recorded in the data directory is not reachable; it may have stopped. ${startHint(dataDirectory)}`;
  }

  if (error instanceof VelltricApiError) {
    const details: unknown = error.details;
    const reason =
      typeof details === "object" &&
      details !== null &&
      "reason" in details &&
      typeof details.reason === "string"
        ? `: ${details.reason}`
        : "";
    return `${error.message} (${error.code}${reason})`;
  }

  if (
    error instanceof InvalidResponseError ||
    error instanceof UnsupportedPlatformError ||
    error instanceof DataDirectoryUnavailableError
  ) {
    return error.message;
  }

  return "The tool failed unexpectedly.";
}
