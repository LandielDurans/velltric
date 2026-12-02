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

/** A scan asked for viewports that do not exist, repeated or none. */
export class UnsupportedViewportError extends Error {
  constructor() {
    super(
      'A scan takes 1 to 3 distinct viewports among "mobile", "tablet" and "desktop".',
    );
    this.name = "UnsupportedViewportError";
  }
}

/** The scan asked for an analysis profile that does not exist. */
export class UnsupportedProfileError extends Error {
  constructor() {
    super('The only analysis profile is "basic".');
    this.name = "UnsupportedProfileError";
  }
}
