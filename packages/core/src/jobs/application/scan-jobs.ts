import {
  BrowserUnavailableError,
  type CaptureResult,
  CaptureNotInScopeError,
  CaptureTimeoutError,
  type Clock,
  NavigationBlockedError,
  NavigationFailedError,
  type NavigationResult,
  type SessionId,
  SessionNotFoundError,
  type SessionView,
} from "../../capture/index.js";
import {
  checkScope,
  type CheckScopePorts,
  type ProjectId,
  ProjectNotFoundError,
  ScopeOrigin,
} from "../../workspace/index.js";
import {
  isFinished,
  type Job,
  type JobErrorCode,
  type JobState,
  partialScanLimitations,
  type ScanProfile,
  scanProfiles,
  transition,
} from "../domain/job.js";
import type { JobId } from "../domain/job-id.js";
import {
  JobFinishedError,
  JobNotFoundError,
  JobQueueFullError,
  UnsupportedProfileError,
} from "./job-errors.js";
import type { JobIdSource } from "./job-id-source.js";
import type { JobStore } from "./job-store.js";
import type { Timer } from "./timer.js";

/** Bounds on scan jobs. */
export const jobLimits = {
  /** Jobs running at once; at most one per session. */
  running: 2,
  /** Jobs waiting at once, in total. */
  queued: 20,
  /** Longest a job may run, in milliseconds. */
  duration: 120_000,
  /** Jobs listed at once. */
  listed: 100,
} as const;

/** The browser sessions a scan drives, as the session manager offers them. */
export interface ScanSessions {
  list(projectId: ProjectId): readonly SessionView[];
  navigate(sessionId: SessionId, url: string): Promise<NavigationResult>;
  capture(sessionId: SessionId): Promise<CaptureResult>;
}

export interface ScanJobsPorts extends CheckScopePorts {
  readonly jobStore: JobStore;
  readonly jobIdSource: JobIdSource;
  readonly clock: Clock;
  readonly timer: Timer;
  readonly sessions: ScanSessions;
}

/** A job the executor holds: queued or running. */
interface Entry {
  job: Job;
  /** The URL asked for, in full; it lives in memory only. */
  readonly url: string;
  deadline: { cancel(): void } | undefined;
}

/** The job error code of a failure; never its message. */
function errorCodeOf(error: unknown): JobErrorCode {
  if (error instanceof NavigationBlockedError) return "navigation_blocked";
  if (error instanceof NavigationFailedError) return "navigation_failed";
  if (error instanceof CaptureNotInScopeError) return "capture_not_in_scope";
  if (error instanceof CaptureTimeoutError) return "capture_timeout";
  if (error instanceof SessionNotFoundError) return "session_not_found";
  if (error instanceof BrowserUnavailableError) return "browser_unavailable";
  return "job_failed";
}

/**
 * Runs scans as jobs in the daemon's process, and records every change of
 * their state in the `JobStore`, so status outlives the process; the work
 * itself does not.
 *
 * - A scan navigates its session to the URL, then captures the page, in the
 *   session's call queue. At most `jobLimits.running` jobs run at once, at
 *   most one per session; at most `jobLimits.queued` wait.
 * - Submission checks the profile, the project, the session and the scope
 *   before anything is queued.
 * - Cancelling a queued job cancels it at once; a running job stops before
 *   its next step, and a capture never starts after cancellation was asked.
 * - A job running longer than `jobLimits.duration` fails with `job_timeout`;
 *   its step still ends within its own bounds, and what it stored is kept.
 * - `recover` marks the jobs a previous process left unfinished as
 *   `interrupted`; `stop` does the same for this process's jobs.
 */
export class ScanJobs {
  readonly #ports: ScanJobsPorts;
  readonly #queue: Entry[] = [];
  readonly #running = new Map<string, Entry>();
  readonly #busySessions = new Set<string>();
  #stopped = false;

  constructor(ports: ScanJobsPorts) {
    this.#ports = ports;
  }

  /**
   * Marks every job left `queued`, `running` or `cancelling` by a previous
   * process as `interrupted`, and returns how many. Call once, at start.
   */
  recover(): number {
    return this.#ports.jobStore.interruptUnfinished(this.#now());
  }

  /** Queues a scan; see the class for what is checked first. */
  async submit(input: {
    readonly projectId: ProjectId;
    readonly sessionId: SessionId;
    readonly url: string;
    readonly profile?: string;
  }): Promise<Job> {
    const profile = input.profile ?? "basic";
    if (!(scanProfiles as readonly string[]).includes(profile)) {
      throw new UnsupportedProfileError();
    }
    if (this.#ports.projectStore.findById(input.projectId) === undefined) {
      throw new ProjectNotFoundError(input.projectId);
    }
    const ownsSession = () =>
      this.#ports.sessions
        .list(input.projectId)
        .some((session) => session.id.equals(input.sessionId));
    if (!ownsSession()) {
      throw new SessionNotFoundError(input.sessionId);
    }
    this.#requireRoom();

    const decision = await checkScope(this.#ports, {
      projectId: input.projectId,
      url: input.url,
    });
    if (!decision.allowed) {
      throw new NavigationBlockedError(decision.reason);
    }
    // Checked again: the session or the room may have gone meanwhile.
    if (!ownsSession()) {
      throw new SessionNotFoundError(input.sessionId);
    }
    this.#requireRoom();

    const job: Job = {
      id: this.#ports.jobIdSource.nextJobId(),
      projectId: input.projectId,
      sessionId: input.sessionId,
      kind: "scan",
      profile: profile as ScanProfile,
      state: "queued",
      stage: null,
      targetUrl: this.#withoutQuery(input.url),
      createdAt: this.#now(),
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      limitations: [],
    };
    this.#ports.jobStore.add(job);
    this.#queue.push({ job, url: input.url, deadline: undefined });
    this.#pump();

    return job;
  }

  /** A job; `JobNotFoundError` when there is none. */
  get(id: JobId): Job {
    const job = this.#ports.jobStore.find(id);
    if (job === undefined) {
      throw new JobNotFoundError();
    }
    return job;
  }

  /** The newest jobs of a project, newest first. */
  list(projectId: ProjectId): readonly Job[] {
    if (this.#ports.projectStore.findById(projectId) === undefined) {
      throw new ProjectNotFoundError(projectId);
    }
    return this.#ports.jobStore.list(projectId, jobLimits.listed);
  }

  /**
   * Asks a job to stop: a queued one is cancelled, a running one becomes
   * `cancelling`. `JobFinishedError` for a finished job.
   */
  cancel(id: JobId): Job {
    const index = this.#queue.findIndex((entry) => entry.job.id.equals(id));
    const queued = index === -1 ? undefined : this.#queue.splice(index, 1)[0];
    if (queued !== undefined) {
      this.#finish(queued, "cancelled", {});
      return queued.job;
    }

    const running = this.#running.get(id.value);
    if (running !== undefined) {
      if (isFinished(running.job.state)) {
        throw new JobFinishedError();
      }
      if (running.job.state === "running") {
        this.#record(running, transition(running.job, "cancelling"));
      }
      return running.job;
    }

    const stored = this.get(id);
    if (isFinished(stored.state)) {
      throw new JobFinishedError();
    }
    return stored;
  }

  /**
   * Marks every job of this process that has not finished as `interrupted`,
   * and runs no other. Call when the daemon stops, before its sessions and
   * store close.
   */
  stop(): void {
    this.#stopped = true;
    for (const entry of this.#queue.splice(0)) {
      this.#finish(entry, "interrupted", {});
    }
    for (const entry of this.#running.values()) {
      if (!isFinished(entry.job.state)) {
        this.#finish(entry, "interrupted", {});
      }
    }
  }

  #requireRoom(): void {
    if (this.#queue.length >= jobLimits.queued) {
      throw new JobQueueFullError(jobLimits.queued);
    }
  }

  /** Starts waiting jobs while there is room, skipping busy sessions. */
  #pump(): void {
    let index = 0;
    while (
      !this.#stopped &&
      index < this.#queue.length &&
      this.#running.size < jobLimits.running
    ) {
      const entry = this.#queue[index];
      if (
        entry === undefined ||
        this.#busySessions.has(entry.job.sessionId.value)
      ) {
        index += 1;
        continue;
      }
      this.#queue.splice(index, 1);
      this.#start(entry);
    }
  }

  #start(entry: Entry): void {
    const session = entry.job.sessionId.value;
    this.#running.set(entry.job.id.value, entry);
    this.#busySessions.add(session);

    void this.#run(entry).finally(() => {
      entry.deadline?.cancel();
      this.#running.delete(entry.job.id.value);
      this.#busySessions.delete(session);
      this.#pump();
    });
  }

  /** Runs a job; it never rejects. Its session stays busy until it settles. */
  async #run(entry: Entry): Promise<void> {
    try {
      this.#record(
        entry,
        transition(entry.job, "running", {
          stage: "navigating",
          startedAt: this.#now(),
        }),
      );
      entry.deadline = this.#ports.timer.start(jobLimits.duration, () => {
        if (!isFinished(entry.job.state)) {
          this.#finish(entry, "failed", { error: "job_timeout" });
        }
      });

      const navigation = await this.#ports.sessions.navigate(
        entry.job.sessionId,
        entry.url,
      );
      if (isFinished(entry.job.state)) {
        return;
      }
      if (entry.job.state === "cancelling") {
        this.#finish(entry, "cancelled", {});
        return;
      }

      this.#record(entry, { ...entry.job, stage: "capturing" });
      const capture = await this.#ports.sessions.capture(entry.job.sessionId);
      if (isFinished(entry.job.state)) {
        return;
      }

      // Cancellation asked during the capture comes too late: the capture
      // is stored, and the job ends with its outcome.
      const limitations = capture.snapshot.limitations.filter((limitation) =>
        partialScanLimitations.includes(limitation),
      );
      this.#finish(entry, limitations.length === 0 ? "completed" : "partial", {
        result: {
          url: navigation.url,
          status: navigation.status,
          blockedRequests: navigation.blockedRequests,
          snapshotId: capture.snapshot.id.value,
          blueprintId: capture.blueprint?.id ?? null,
        },
        limitations,
      });
    } catch (error) {
      if (!isFinished(entry.job.state)) {
        this.#finish(entry, "failed", { error: errorCodeOf(error) });
      }
    }
  }

  #finish(
    entry: Entry,
    state: JobState,
    changes: Parameters<typeof transition>[2],
  ): void {
    entry.deadline?.cancel();
    this.#record(
      entry,
      transition(entry.job, state, { ...changes, finishedAt: this.#now() }),
    );
  }

  /** Records a job's new state; a store failure must not stop the executor. */
  #record(entry: Entry, job: Job): void {
    entry.job = job;
    try {
      this.#ports.jobStore.save(job);
    } catch {
      // The job's state in memory stays right; the store reports its own
      // failures when read.
    }
  }

  #now(): string {
    return new Date(this.#ports.clock.now()).toISOString();
  }

  #withoutQuery(url: string): string {
    const parts = this.#ports.urlParser.parse(url);
    const origin = parts === undefined ? undefined : ScopeOrigin.ofUrl(parts);
    return parts === undefined || origin === undefined
      ? ""
      : `${origin.value}${parts.path}`;
  }
}
