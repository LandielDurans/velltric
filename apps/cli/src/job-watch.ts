import type { VelltricClient } from "@velltric/client";
import type { JobBody } from "@velltric/contracts";

/** How long a stream may take to open before the job is read instead. */
export const openTimeout = 5000;

/**
 * The job events of one project, read in the background while a command
 * waits for a job. Events only say sooner what reading the job would say:
 * once the stream fails or ends, `working` is false and the waiter reads
 * the job instead.
 */
export class JobWatch {
  readonly #latest = new Map<string, JobBody>();
  readonly #wakers: (() => void)[] = [];
  #version = 0;
  #working = false;

  /**
   * Opens the event stream of a project. Resolves once it is open, so no
   * later change is missed, or with undefined when it failed or did not
   * open in time; aborting `signal` closes it.
   */
  static async open(
    client: VelltricClient,
    projectId: string,
    signal: AbortSignal,
    timeout: number = openTimeout,
  ): Promise<JobWatch | undefined> {
    const watch = new JobWatch();
    let settle: (open: boolean) => void = () => undefined;
    const opened = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    const timer = setTimeout(() => {
      settle(false);
    }, timeout);

    void watch.#consume(
      client.jobEvents(projectId, {
        signal,
        onOpen: () => {
          watch.#working = true;
          settle(true);
        },
      }),
      () => {
        settle(false);
      },
    );
    const open = await opened;
    clearTimeout(timer);
    return open ? watch : undefined;
  }

  /** Whether the stream is still open. */
  get working(): boolean {
    return this.#working;
  }

  /** Counts the changes seen, for `changed`. */
  get version(): number {
    return this.#version;
  }

  /** The newest state of a job that an event brought, removed once taken. */
  take(jobId: string): JobBody | undefined {
    const job = this.#latest.get(jobId);
    this.#latest.delete(jobId);
    return job;
  }

  /**
   * Resolves true once something changed after `version`, an event or the
   * end of the stream, or false after `milliseconds` without a change.
   */
  changed(version: number, milliseconds: number): Promise<boolean> {
    if (version !== this.#version) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(
        () => {
          // Nothing keeps waiting for a change after the time is up.
          this.#wakers.splice(this.#wakers.indexOf(wake), 1);
          resolve(false);
        },
        Math.max(0, milliseconds),
      );
      this.#wakers.push(wake);
    });
  }

  /** How many waits are pending, for tests. */
  get waiting(): number {
    return this.#wakers.length;
  }

  async #consume(
    events: AsyncIterable<JobBody>,
    ended: () => void,
  ): Promise<void> {
    try {
      for await (const job of events) {
        this.#latest.set(job.id, job);
        this.#wake();
      }
    } catch {
      // The stream failed; the waiter reads the job instead.
    } finally {
      this.#working = false;
      ended();
      this.#wake();
    }
  }

  #wake(): void {
    this.#version += 1;
    for (const wake of this.#wakers.splice(0)) {
      wake();
    }
  }
}
