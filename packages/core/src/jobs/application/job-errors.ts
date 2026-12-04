/** No job has this identifier. */
export class JobNotFoundError extends Error {
  constructor() {
    super("The job does not exist.");
    this.name = "JobNotFoundError";
  }
}

/** The job already finished; it cannot be cancelled. */
export class JobFinishedError extends Error {
  constructor() {
    super("The job has already finished.");
    this.name = "JobFinishedError";
  }
}

/** As many jobs as allowed are already waiting. */
export class JobQueueFullError extends Error {
  readonly limit: number;

  constructor(limit: number) {
    super(
      `At most ${String(limit)} jobs can wait at once; try again when one has started.`,
    );
    this.name = "JobQueueFullError";
    this.limit = limit;
  }
}

/** The scan asked for an analysis profile that does not exist. */
export class UnsupportedProfileError extends Error {
  constructor() {
    super('The analysis profiles are "quick", "deep" and "custom".');
    this.name = "UnsupportedProfileError";
  }
}

/**
 * The scan's profile and viewports do not agree: "quick" and "deep" choose
 * their own viewports, and "custom" needs them.
 */
export class InvalidScanPlanError extends Error {
  constructor() {
    super(
      'The profiles "quick" and "deep" choose their own viewports; give viewports only with "custom", which needs them.',
    );
    this.name = "InvalidScanPlanError";
  }
}
