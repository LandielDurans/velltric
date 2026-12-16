import {
  BrowserUnavailableError,
  CaptureNotInScopeError,
  CaptureTimeoutError,
  type Clock,
  InvalidSectionError,
  isSectionSelector,
  NavigationBlockedError,
  NavigationFailedError,
  recordedSection,
  SectionNotFoundError,
  type SessionId,
  SessionNotFoundError,
  type SessionView,
  type ScanSteps,
  UnsupportedViewportError,
  type Viewport,
  viewportLabel,
  type ViewportScan,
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
  maximumJobUrlLength,
  partialScanLimitations,
  recordedStatus,
  type ScanCapture,
  type ScanLimitation,
  transition,
} from "../domain/job.js";
import { planScan } from "../domain/scan-plan.js";
import type { JobId } from "../domain/job-id.js";
import {
  JobFinishedError,
  JobNotFoundError,
  InvalidScanPlanError,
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
  /** Longest a job may run, in milliseconds, for each viewport it scans. */
  duration: 120_000,
  /** Jobs listed at once. */
  listed: 100,
} as const;

/** The browser sessions a scan drives, as the session manager offers them. */
export interface ScanSessions {
  list(projectId: ProjectId): readonly SessionView[];
  /**
   * Observes the URL at each viewport, navigating then capturing as `steps`
   * decide, in one turn of the session's call queue: no other call on the
   * session runs between the steps.
   */
  scan(
    sessionId: SessionId,
    url: string,
    viewports: readonly Viewport[],
    steps: ScanSteps,
    /** The section every capture is restricted to; the whole page if absent. */
    section?: string,
  ): Promise<readonly ViewportScan[]>;
}

/**
 * Notifies that a job changed: its state, its stage or its result. A
 * notification only; the job store stays authoritative. Never throws.
 */
export interface JobEvents {
  publish(job: Job): void;
}

export interface ScanJobsPorts extends CheckScopePorts {
  readonly jobStore: JobStore;
  readonly jobIdSource: JobIdSource;
  readonly clock: Clock;
  readonly timer: Timer;
  readonly sessions: ScanSessions;
  /** Told of every change recorded; none when absent. */
  readonly jobEvents?: JobEvents;
}

/** A job the executor holds: queued or running. */
interface Entry {
  job: Job;
  /** The URL asked for, in full; it lives in memory only. */
  readonly url: string;
  /** The viewports to scan, in order, as `job.viewports` writes them. */
  readonly viewports: readonly Viewport[];
  /** The section asked for, in full; it lives in memory only. */
  readonly section: string | undefined;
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
  if (error instanceof InvalidSectionError) return "invalid_section";
  if (error instanceof SectionNotFoundError) return "section_not_found";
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
 * - Submission plans the scan from its profile and viewports (see
 *   `planScan`) and checks its section, if any (see `isSectionSelector`),
 *   then checks the project, the session and the scope, before anything is
 *   queued. A section restricts the capture at every viewport; a viewport
 *   where it is not found fails.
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
    /** `quick` when absent, or `custom` when viewports are given. */
    readonly profile?: string;
    /** Only with `custom`: names or `WIDTHxHEIGHT` sizes, 1 to 3. */
    readonly viewports?: readonly string[];
    /** A CSS selector restricting every capture to a section. */
    readonly section?: string;
  }): Promise<Job> {
    const plan = planScan(input.profile, input.viewports);
    if (plan === "unsupported_profile") {
      throw new UnsupportedProfileError();
    }
    if (plan === "invalid_scan_plan") {
      throw new InvalidScanPlanError();
    }
    if (plan === "unsupported_viewport") {
      throw new UnsupportedViewportError();
    }
    if (input.section !== undefined && !isSectionSelector(input.section)) {
      throw new InvalidSectionError();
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
    // Normalizing can lengthen a URL (non-ASCII is percent-encoded): one
    // that is too long to record is refused here, not stored.
    const targetUrl = this.#withoutQuery(input.url);
    if (targetUrl.length > maximumJobUrlLength) {
      throw new NavigationBlockedError("invalid_url");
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
      profile: plan.profile,
      viewports: plan.labels,
      section:
        input.section === undefined ? null : recordedSection(input.section),
      state: "queued",
      stage: null,
      targetUrl,
      createdAt: this.#now(),
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      limitations: [],
    };
    this.#ports.jobStore.add(job);
    this.#notify(job);
    const entry: Entry = {
      job,
      url: input.url,
      viewports: plan.viewports,
      section: input.section,
      deadline: undefined,
    };
    if (this.#stopped) {
      // Submitted while the daemon stops: it will never run.
      this.#finish(entry, "interrupted", {});
      return entry.job;
    }
    this.#queue.push(entry);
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

  /** Whether the project has a job queued or running in this process. */
  hasUnfinished(projectId: ProjectId): boolean {
    return [...this.#queue, ...this.#running.values()].some(
      (entry) =>
        entry.job.projectId.equals(projectId) && !isFinished(entry.job.state),
    );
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
      entry.deadline = this.#ports.timer.start(
        jobLimits.duration * entry.viewports.length,
        () => {
          if (!isFinished(entry.job.state)) {
            this.#finish(entry, "failed", { error: "job_timeout" });
          }
        },
      );

      // Every viewport runs in one turn of the session's queue. Before each
      // one, and between its navigation and its capture, a cancellation or
      // a deadline that came meanwhile stops the job.
      // Viewports by label, whatever object the sessions hand back.
      const tooLong = new Set<string>();
      const scanned = await this.#ports.sessions.scan(
        entry.job.sessionId,
        entry.url,
        entry.viewports,
        {
          beforeViewport: () => {
            if (entry.job.state !== "running") {
              return false;
            }
            if (entry.job.stage !== "navigating") {
              this.#record(entry, { ...entry.job, stage: "navigating" });
            }
            return true;
          },
          afterNavigation: (viewport, loaded) => {
            if (entry.job.state !== "running") {
              return false;
            }
            if (loaded.url.length > maximumJobUrlLength) {
              tooLong.add(viewportLabel(viewport));
              return false;
            }
            this.#record(entry, { ...entry.job, stage: "capturing" });
            return true;
          },
        },
        entry.section,
      );
      if (isFinished(entry.job.state)) {
        return;
      }
      this.#conclude(entry, scanned, tooLong);
    } catch (error) {
      if (!isFinished(entry.job.state)) {
        this.#finish(entry, "failed", { error: errorCodeOf(error) });
      }
    }
  }

  /**
   * Ends a job from what its viewports did: `completed` when every one was
   * captured whole; `partial` when one was captured and another failed, was
   * left by a cancellation or lacks evidence or a blueprint; `cancelled` or
   * `failed` when none was captured. A cancellation asked during the last
   * capture comes too late: the job ends with the capture's outcome.
   */
  #conclude(
    entry: Entry,
    scanned: readonly ViewportScan[],
    tooLong: ReadonlySet<string>,
  ): void {
    const captures: ScanCapture[] = [];
    const limitations = new Set<ScanLimitation>();
    let firstError: JobErrorCode | undefined;
    // Viewports that never ran: stopped by a cancellation, or after the
    // session or browser was lost.
    const notRun = entry.viewports.length - scanned.length;
    let failed = entry.job.state === "cancelling" ? 0 : notRun;
    let cancelled = entry.job.state === "cancelling" ? notRun : 0;

    for (const viewport of scanned) {
      if ("error" in viewport) {
        failed += 1;
        firstError ??= errorCodeOf(viewport.error);
        continue;
      }
      const { navigation, capture } = viewport;
      if (capture === undefined) {
        if (tooLong.has(viewportLabel(viewport.viewport))) {
          failed += 1;
          firstError ??= "url_too_long";
        } else {
          cancelled += 1;
        }
        continue;
      }
      captures.push({
        viewport: viewportLabel(viewport.viewport),
        url: navigation.url,
        status: recordedStatus(navigation.status),
        blockedRequests: navigation.blockedRequests,
        blockedOrigins: navigation.blockedOrigins,
        snapshotId: capture.snapshot.id.value,
        blueprintId: capture.blueprint?.id ?? null,
      });
      for (const limitation of capture.snapshot.limitations) {
        if (
          (partialScanLimitations as readonly string[]).includes(limitation)
        ) {
          limitations.add(limitation as ScanLimitation);
        }
      }
    }

    if (captures.length === 0) {
      if (entry.job.state === "cancelling") {
        this.#finish(entry, "cancelled", {});
      } else {
        this.#finish(entry, "failed", { error: firstError ?? "job_failed" });
      }
      return;
    }
    if (failed > 0) {
      limitations.add("viewport_failed");
    }
    if (cancelled > 0) {
      limitations.add("viewport_cancelled");
    }
    this.#finish(entry, limitations.size === 0 ? "completed" : "partial", {
      result: { captures },
      limitations: partialScanLimitations.filter((limitation) =>
        limitations.has(limitation),
      ),
    });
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
    this.#notify(job);
  }

  #notify(job: Job): void {
    try {
      this.#ports.jobEvents?.publish(job);
    } catch {
      // A notification never stops the executor.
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
