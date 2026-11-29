import { describe, expect, it } from "vitest";

import { mapError } from "./http-errors.js";

/** An error shaped like the ones Fastify raises, with a status code. */
function frameworkError(statusCode: number): Error {
  return Object.assign(new Error(`framework failure mentioning /secret/path`), {
    statusCode,
  });
}

describe("mapError for framework failures", () => {
  it.each([
    [400, "invalid_request"],
    [413, "payload_too_large"],
    [414, "uri_too_long"],
    [415, "unsupported_media_type"],
    [431, "headers_too_large"],
  ])("maps status %i to %s", (statusCode, code) => {
    const { statusCode: mappedStatus, body } = mapError(
      frameworkError(statusCode),
    );

    expect(mappedStatus).toBe(statusCode);
    expect(body.error.code).toBe(code);
  });

  it.each([405, 406, 408, 418, 422])(
    "keeps any other client status %i as invalid_request",
    (statusCode) => {
      const { statusCode: mappedStatus, body } = mapError(
        frameworkError(statusCode),
      );

      expect(mappedStatus).toBe(statusCode);
      expect(body).toStrictEqual({
        error: {
          code: "invalid_request",
          message: "The request is not valid.",
        },
      });
    },
  );

  it.each([500, 503])(
    "maps the server status %i to internal_error",
    (statusCode) => {
      expect(mapError(frameworkError(statusCode))).toStrictEqual({
        statusCode: 500,
        body: {
          error: {
            code: "internal_error",
            message: "An internal error occurred.",
          },
        },
      });
    },
  );

  it("never repeats the framework message", () => {
    for (const statusCode of [400, 405, 414, 500]) {
      expect(
        JSON.stringify(mapError(frameworkError(statusCode))),
      ).not.toContain("/secret/path");
    }
  });
});
