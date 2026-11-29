/** The daemon answered with an error body. */
export class VelltricApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "VelltricApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** The daemon could not be reached at all. */
export class DaemonUnreachableError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super("The Velltric daemon could not be reached.", options);
    this.name = "DaemonUnreachableError";
  }
}

/** The daemon answered with a body that does not match the contract. */
export class InvalidResponseError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(
      "The Velltric daemon sent a response that does not match the API contract.",
    );
    this.name = "InvalidResponseError";
    this.status = status;
  }
}
