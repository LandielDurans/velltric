import { describe, expect, it } from "vitest";

import {
  BrowserUnavailableError,
  type CaptureLimitation,
  CaptureNotInScopeError,
  type CaptureResult,
  CaptureTimeoutError,
  NavigationBlockedError,
  NavigationFailedError,
  type NavigationResult,
  SessionId,
  SessionNotFoundError,
  SnapshotId,
} from "../../capture/index.js";
import {
  Project,
  ProjectId,
  ProjectName,
  ProjectNotFoundError,
  type ProjectStore,
  ScopeGrant,
  ScopeGrantId,
  type ScopeGrantStore,
  ScopeOrigin,
  ScopePathPrefix,
  type UrlParser,
  type UrlParts,
} from "../../workspace/index.js";
import type { Job } from "../domain/job.js";
import { JobId } from "../domain/job-id.js";
import {
  JobFinishedError,
  JobNotFoundError,
  JobQueueFullError,
  UnsupportedProfileError,
} from "./job-errors.js";
import type { JobStore } from "./job-store.js";
import { jobLimits, ScanJobs, type ScanSessions } from "./scan-jobs.js";

const projectA = ProjectId.from("01890000-0000-7000-8000-00000000000a");
const projectB = ProjectId.from("01890000-0000-7000-8000-00000000000b");
const session = (number: number) =>
  SessionId.from(`01890000-0000-7000-9000-${String(number).padStart(12, "0")}`);

/** Parses http(s)://host[:port]/path[?query][#fragment], enough for these tests. */
const parser: UrlParser = {
  parse(text: string): UrlParts | undefined {
    const match =
      /^([a-z]+):\/\/([^/:?#]+)(?::(\d+))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(
        text,
      );
    if (match === null) return undefined;
    return {
      scheme: (match[1] ?? "").toLowerCase(),
      username: "",
      password: "",
      host: (match[2] ?? "").toLowerCase(),
      port: match[3] ?? "",
      // Non-ASCII is percent-encoded, as the WHATWG parser does.
      path: (match[4] ?? "/").replace(/[^ -~]/gu, (character) =>
        encodeURIComponent(character),
      ),
      hasQuery: match[5] !== undefined,
      hasFragment: match[6] !== undefined,
    };
  },
};

const projects: ProjectStore = {
  add() {
    throw new Error("unused");
  },
  findById: (id) =>
    id.equals(projectA) || id.equals(projectB)
      ? Project.create({ id, name: ProjectName.from("P") })
      : undefined,
  list: () => [],
};

/** Project A may reach https://app.example/app. */
const grants: ScopeGrantStore = {
  addGrant() {
    throw new Error("unused");
  },
  removeGrant: () => false,
  listGrants: (projectId) =>
    projectId.equals(projectA)
      ? [
          ScopeGrant.create({
            id: ScopeGrantId.from("01890000-0000-7000-8000-000000000001"),
            projectId,
            origin: ScopeOrigin.from(
              "https://app.example",
              parser.parse("https://app.example"),
            ),
            pathPrefix: ScopePathPrefix.from("/app"),
            allowPrivateNetwork: false,
          }),
        ]
      : [],
};

/** A promise the test settles. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** Lets pending promise callbacks run. */
const settle = async () => {
  for (let round = 0; round < 10; round += 1) {
    await Promise.resolve();
  }
};

/** Sessions whose navigations and captures the test answers. */
class Sessions implements ScanSessions {
  readonly calls: string[] = [];
  readonly navigations: ReturnType<typeof deferred<NavigationResult>>[] = [];
  readonly captures: ReturnType<typeof deferred<CaptureResult>>[] = [];
  open = [session(1), session(2), session(3)];

  list(projectId: ProjectId) {
    return projectId.equals(projectA)
      ? this.open.map((id) => ({ id, projectId }))
      : [];
  }

  /** Navigates, asks `proceed`, then captures, each step answered by the test. */
  async scan(
    sessionId: SessionId,
    url: string,
    proceed: (navigation: NavigationResult) => boolean,
  ) {
    this.calls.push(`navigate ${sessionId.value.slice(-1)} ${url}`);
    const navigated = deferred<NavigationResult>();
    this.navigations.push(navigated);
    const navigation = await navigated.promise;
    if (!proceed(navigation)) {
      return { navigation, capture: undefined };
    }
    this.calls.push(`capture ${sessionId.value.slice(-1)}`);
    const captured = deferred<CaptureResult>();
    this.captures.push(captured);
    return { navigation, capture: await captured.promise };
  }
}

const loaded: NavigationResult = {
  url: "https://app.example/app/home",
  status: 200,
  redirected: false,
  blockedRequests: 2,
  blockedOrigins: ["https://fonts.example"],
};

function captured(
  limitations: CaptureLimitation[] = [],
  blueprint = true,
): CaptureResult {
  return {
    snapshot: {
      id: SnapshotId.from("01890000-0000-7000-a000-000000000001"),
      projectId: projectA,
      url: "https://app.example/app/home",
      viewport: { width: 1280, height: 800 },
      capturedAt: "2026-11-30T12:00:00.000Z",
      complete: !limitations.some((item) => item.endsWith("_too_large")),
      limitations,
    },
    evidence: [],
    blueprint: blueprint
      ? ({
          id: "01890000-0000-7000-a000-000000000009",
        } as CaptureResult["blueprint"])
      : undefined,
  };
}

/** Jobs in memory, with every saved state kept in order. */
class Jobs implements JobStore {
  readonly saved: Job[] = [];
  readonly jobs = new Map<string, Job>();
  interruptedAt: string | undefined;

  add(job: Job): void {
    this.jobs.set(job.id.value, job);
    this.saved.push(job);
  }
  save(job: Job): void {
    this.jobs.set(job.id.value, job);
    this.saved.push(job);
  }
  find(id: JobId): Job | undefined {
    return this.jobs.get(id.value);
  }
  list(projectId: ProjectId, limit: number): readonly Job[] {
    return [...this.jobs.values()]
      .filter((job) => job.projectId.equals(projectId))
      .reverse()
      .slice(0, limit);
  }
  interruptUnfinished(finishedAt: string): number {
    this.interruptedAt = finishedAt;
    return 3;
  }
  states(id: JobId): string[] {
    return this.saved
      .filter((job) => job.id.equals(id))
      .map((job) => `${job.state}${job.stage === null ? "" : `/${job.stage}`}`);
  }
}

/** Timers the test fires. */
class Timers {
  readonly started: {
    milliseconds: number;
    fire: () => void;
    cancelled: boolean;
  }[] = [];

  start(milliseconds: number, callback: () => void) {
    const timer = {
      milliseconds,
      cancelled: false,
      fire: () => {
        if (!timer.cancelled) callback();
      },
    };
    this.started.push(timer);
    return {
      cancel: () => {
        timer.cancelled = true;
      },
    };
  }
}

function setup(jobEvents?: { publish(job: Job): void }) {
  const sessions = new Sessions();
  const jobStore = new Jobs();
  const timers = new Timers();
  let next = 1;
  let now = 1_000_000;
  const jobs = new ScanJobs({
    projectStore: projects,
    scopeGrantStore: grants,
    urlParser: parser,
    hostResolver: { resolve: () => Promise.resolve(["93.184.216.34"]) },
    jobStore,
    jobIdSource: {
      nextJobId: () =>
        JobId.from(
          `01890000-0000-7000-a000-${String(1000 + next++).padStart(12, "0")}`,
        ),
    },
    clock: { now: () => (now += 1000) },
    timer: timers,
    sessions,
    ...(jobEvents === undefined ? {} : { jobEvents }),
  });
  const submit = (
    sessionNumber = 1,
    url = "https://app.example/app/home?token=x",
  ) =>
    jobs.submit({
      projectId: projectA,
      sessionId: session(sessionNumber),
      url,
    });
  return { jobs, sessions, jobStore, timers, submit };
}

async function failure(action: () => unknown): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error("Expected a failure.");
}

describe("ScanJobs submission", () => {
  it("queues a scan, navigates with the full URL, then captures, recording every state", async () => {
    const { submit, sessions, jobStore, jobs } = await Promise.resolve(setup());

    const job = await submit();
    await settle();
    sessions.navigations[0]?.resolve(loaded);
    await settle();
    sessions.captures[0]?.resolve(captured(["frames_not_captured"]));
    await settle();

    expect(job).toMatchObject({
      state: "queued",
      kind: "scan",
      profile: "basic",
      stage: null,
      targetUrl: "https://app.example/app/home",
      startedAt: null,
    });
    expect(sessions.calls).toStrictEqual([
      "navigate 1 https://app.example/app/home?token=x",
      "capture 1",
    ]);
    expect(jobStore.states(job.id)).toStrictEqual([
      "queued",
      "running/navigating",
      "running/capturing",
      "completed/capturing",
    ]);
    expect(jobs.get(job.id)).toMatchObject({
      state: "completed",
      error: null,
      limitations: [],
      result: {
        url: "https://app.example/app/home",
        status: 200,
        blockedRequests: 2,
        blockedOrigins: ["https://fonts.example"],
        snapshotId: "01890000-0000-7000-a000-000000000001",
        blueprintId: "01890000-0000-7000-a000-000000000009",
      },
    });
    expect(jobs.get(job.id).startedAt).not.toBeNull();
    expect(jobs.get(job.id).finishedAt).not.toBeNull();
    expect(JSON.stringify(jobStore.saved)).not.toContain("token");
  });

  it.each([
    [["dom_too_large", "frames_not_captured"], true, ["dom_too_large"]],
    [["blueprint_not_derived"], false, ["blueprint_not_derived"]],
  ] as [CaptureLimitation[], boolean, CaptureLimitation[]][])(
    "ends partial with the reasons when the capture has %j",
    async (limitations, blueprint, reasons) => {
      const { submit, sessions, jobs } = setup();

      const job = await submit();
      await settle();
      sessions.navigations[0]?.resolve(loaded);
      await settle();
      sessions.captures[0]?.resolve(captured(limitations, blueprint));
      await settle();

      expect(jobs.get(job.id)).toMatchObject({
        state: "partial",
        limitations: reasons,
        result: {
          blueprintId: blueprint
            ? "01890000-0000-7000-a000-000000000009"
            : null,
        },
      });
    },
  );

  it.each([
    [
      "navigation",
      new NavigationBlockedError("no_matching_grant"),
      "navigation_blocked",
    ],
    ["navigation", new NavigationFailedError(), "navigation_failed"],
    ["navigation", new SessionNotFoundError(session(1)), "session_not_found"],
    [
      "navigation",
      new BrowserUnavailableError("No browser."),
      "browser_unavailable",
    ],
    ["navigation", new Error("https://app.example/secret"), "job_failed"],
    ["capture", new CaptureNotInScopeError(), "capture_not_in_scope"],
    ["capture", new CaptureTimeoutError(), "capture_timeout"],
  ] as const)(
    "fails with a code when the %s fails with %s",
    async (step, error, code) => {
      const { submit, sessions, jobs, jobStore } = setup();

      const job = await submit();
      await settle();
      if (step === "navigation") {
        sessions.navigations[0]?.reject(error);
      } else {
        sessions.navigations[0]?.resolve(loaded);
        await settle();
        sessions.captures[0]?.reject(error);
      }
      await settle();

      expect(jobs.get(job.id)).toMatchObject({
        state: "failed",
        error: code,
        result: null,
      });
      expect(JSON.stringify(jobStore.saved)).not.toContain("secret");
    },
  );

  it("refuses an unknown profile, project, session or a URL outside the scope, queuing nothing", async () => {
    const { jobs, jobStore, sessions } = setup();
    const url = "https://app.example/app";

    const errors = [
      await failure(() =>
        jobs.submit({
          projectId: projectA,
          sessionId: session(1),
          url,
          profile: "deep",
        }),
      ),
      await failure(() =>
        jobs.submit({
          projectId: ProjectId.from("01890000-0000-7000-8000-00000000000f"),
          sessionId: session(1),
          url,
        }),
      ),
      await failure(() =>
        jobs.submit({ projectId: projectB, sessionId: session(1), url }),
      ),
      await failure(() =>
        jobs.submit({ projectId: projectA, sessionId: session(9), url }),
      ),
      await failure(() =>
        jobs.submit({
          projectId: projectA,
          sessionId: session(1),
          url: "https://app.example/admin",
        }),
      ),
    ];

    expect(errors.map((error) => (error as Error).constructor)).toStrictEqual([
      UnsupportedProfileError,
      ProjectNotFoundError,
      SessionNotFoundError,
      SessionNotFoundError,
      NavigationBlockedError,
    ]);
    expect(errors[4]).toHaveProperty("reason", "no_matching_grant");
    expect(jobStore.saved).toStrictEqual([]);
    expect(sessions.calls).toStrictEqual([]);
  });

  it("refuses a URL that normalizing makes too long to record", async () => {
    const { jobs, jobStore } = setup();

    const error = await failure(() =>
      jobs.submit({
        projectId: projectA,
        sessionId: session(1),
        url: `https://app.example/app/${"é".repeat(1000)}`,
      }),
    );

    expect(error).toBeInstanceOf(NavigationBlockedError);
    expect(error).toHaveProperty("reason", "invalid_url");
    expect(jobStore.saved).toStrictEqual([]);
  });

  it("records a status outside 100 to 599 as no status", async () => {
    const { submit, sessions, jobs } = setup();
    const job = await submit();
    await settle();
    sessions.navigations[0]?.resolve({ ...loaded, status: 799 });
    await settle();
    sessions.captures[0]?.resolve(captured());
    await settle();

    expect(jobs.get(job.id).result?.status).toBeNull();
  });

  it("fails without capturing when the final URL is too long to record", async () => {
    const { submit, sessions, jobs } = setup();
    const job = await submit();
    await settle();
    sessions.navigations[0]?.resolve({
      ...loaded,
      url: `https://app.example/app/${"a".repeat(2048)}`,
    });
    await settle();

    expect(jobs.get(job.id)).toMatchObject({
      state: "failed",
      error: "url_too_long",
      result: null,
    });
    expect(sessions.captures).toHaveLength(0);
  });

  it("accepts the basic profile by name", async () => {
    const { jobs } = setup();

    const job = await jobs.submit({
      projectId: projectA,
      sessionId: session(1),
      url: "https://app.example/app",
      profile: "basic",
    });

    expect(job.profile).toBe("basic");
  });
});

describe("ScanJobs execution limits", () => {
  it("runs two jobs at once, one per session, and starts the next when one ends", async () => {
    const { submit, sessions, jobs } = setup();

    const first = await submit(1);
    const sameSession = await submit(1);
    const second = await submit(2);
    const third = await submit(3);
    await settle();

    expect(
      sessions.calls.map((call) => call.split(" ").slice(0, 2).join(" ")),
    ).toStrictEqual(["navigate 1", "navigate 2"]);
    expect(jobs.get(sameSession.id).state).toBe("queued");
    expect(jobs.get(third.id).state).toBe("queued");

    sessions.navigations[1]?.reject(new NavigationFailedError());
    await settle();
    expect(jobs.get(second.id).state).toBe("failed");
    // Session 1 is still busy, so the job of session 3 starts instead.
    expect(sessions.calls.at(-1)).toMatch(/^navigate 3 /);

    sessions.navigations[0]?.reject(new NavigationFailedError());
    await settle();
    expect(jobs.get(first.id).state).toBe("failed");
    expect(jobs.get(sameSession.id).state).toBe("running");
  });

  it("lets at most 20 jobs wait", async () => {
    const { submit } = setup();
    await submit(1);
    await submit(2);
    await settle();
    for (let index = 0; index < jobLimits.queued; index += 1) {
      await submit(1);
    }

    expect(await failure(() => submit(3))).toBeInstanceOf(JobQueueFullError);
  });

  it("fails a job that runs too long, keeps its session busy until its step ends, and ignores what comes later", async () => {
    const { submit, sessions, jobs, timers } = setup();
    const slow = await submit(1);
    const next = await submit(1);
    await settle();

    expect(timers.started.map((timer) => timer.milliseconds)).toStrictEqual([
      jobLimits.duration,
    ]);
    timers.started[0]?.fire();
    await settle();

    expect(jobs.get(slow.id)).toMatchObject({
      state: "failed",
      error: "job_timeout",
    });
    expect(jobs.get(next.id).state).toBe("queued");

    sessions.navigations[0]?.resolve(loaded);
    await settle();
    expect(sessions.calls).toStrictEqual([
      "navigate 1 https://app.example/app/home?token=x",
      "navigate 1 https://app.example/app/home?token=x",
    ]);
    expect(jobs.get(slow.id).state).toBe("failed");
    expect(jobs.get(next.id).state).toBe("running");
  });

  it("fails a job whose deadline passes while it captures, whatever the capture brings later", async () => {
    const { submit, sessions, jobs, timers } = setup();
    const job = await submit();
    await settle();
    sessions.navigations[0]?.resolve(loaded);
    await settle();

    timers.started[0]?.fire();
    sessions.captures[0]?.resolve(captured());
    await settle();

    expect(jobs.get(job.id)).toMatchObject({
      state: "failed",
      error: "job_timeout",
      result: null,
    });
  });

  it("cancels the deadline of a job that ends in time", async () => {
    const { submit, sessions, timers } = setup();
    await submit();
    await settle();
    sessions.navigations[0]?.reject(new NavigationFailedError());
    await settle();

    expect(timers.started[0]?.cancelled).toBe(true);
  });
});

describe("ScanJobs cancellation", () => {
  it("cancels a queued job at once; it never runs", async () => {
    const { submit, jobs, sessions, jobStore } = setup();
    await submit(1);
    const waiting = await submit(1);
    await settle();

    const cancelled = jobs.cancel(waiting.id);

    expect(cancelled.state).toBe("cancelled");
    expect(cancelled.finishedAt).not.toBeNull();
    expect(jobStore.states(waiting.id)).toStrictEqual(["queued", "cancelled"]);
    expect(sessions.calls).toHaveLength(1);
  });

  it("stops a job cancelled while navigating before it captures", async () => {
    const { submit, jobs, sessions, jobStore } = setup();
    const job = await submit();
    await settle();

    expect(jobs.cancel(job.id).state).toBe("cancelling");
    expect(jobs.cancel(job.id).state).toBe("cancelling");
    sessions.navigations[0]?.resolve(loaded);
    await settle();

    expect(jobs.get(job.id).state).toBe("cancelled");
    expect(sessions.calls).toHaveLength(1);
    expect(jobStore.states(job.id)).toStrictEqual([
      "queued",
      "running/navigating",
      "cancelling/navigating",
      "cancelled/navigating",
    ]);
  });

  it("ends a job cancelled while capturing with the capture's outcome", async () => {
    const { submit, jobs, sessions } = setup();
    const job = await submit();
    await settle();
    sessions.navigations[0]?.resolve(loaded);
    await settle();

    jobs.cancel(job.id);
    sessions.captures[0]?.resolve(captured());
    await settle();

    expect(jobs.get(job.id)).toMatchObject({
      state: "completed",
      result: { snapshotId: "01890000-0000-7000-a000-000000000001" },
    });
  });

  it("refuses to cancel a finished or unknown job", async () => {
    const { submit, jobs, sessions, timers } = setup();
    const job = await submit();
    await settle();
    timers.started[0]?.fire();
    await settle();

    // Timed out, though its navigation still runs.
    expect(() => jobs.cancel(job.id)).toThrow(JobFinishedError);
    sessions.navigations[0]?.reject(new NavigationFailedError());
    await settle();
    expect(() => jobs.cancel(job.id)).toThrow(JobFinishedError);
    expect(() =>
      jobs.cancel(JobId.from("01890000-0000-7000-a000-0000000000ff")),
    ).toThrow(JobNotFoundError);
  });
});

describe("ScanJobs events", () => {
  it("publishes every change it records, in order", async () => {
    const published: Job[] = [];
    const { submit, sessions, jobStore } = setup({
      publish: (job) => published.push(job),
    });

    const job = await submit();
    await settle();
    sessions.navigations[0]?.resolve(loaded);
    await settle();
    sessions.captures[0]?.resolve(captured());
    await settle();

    expect(published).toStrictEqual(
      jobStore.saved.filter((saved) => saved.id.equals(job.id)),
    );
    expect(published.map((item) => item.state)).toStrictEqual([
      "queued",
      "running",
      "running",
      "completed",
    ]);
  });

  it("goes on when publishing fails", async () => {
    const { submit, sessions, jobs } = setup({
      publish: () => {
        throw new Error("subscriber gone");
      },
    });

    const job = await submit();
    await settle();
    sessions.navigations[0]?.reject(new NavigationFailedError());
    await settle();

    expect(jobs.get(job.id).state).toBe("failed");
  });
});

describe("ScanJobs recovery and stop", () => {
  it("marks the jobs a previous process left unfinished as interrupted", () => {
    const { jobs, jobStore } = setup();

    expect(jobs.recover()).toBe(3);
    expect(jobStore.interruptedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("interrupts queued and running jobs when stopped, ignores what they finish later and starts nothing", async () => {
    const { submit, jobs, sessions, timers } = setup();
    const running = await submit(1);
    const waiting = await submit(1);
    await settle();

    jobs.stop();
    // The deadline goes at once, though the navigation still runs.
    expect(timers.started[0]?.cancelled).toBe(true);
    sessions.navigations[0]?.resolve(loaded);
    await settle();

    expect(jobs.get(running.id).state).toBe("interrupted");
    expect(jobs.get(waiting.id).state).toBe("interrupted");
    expect(sessions.calls).toHaveLength(1);
  });

  it("interrupts at once a scan submitted while stopping, which never runs", async () => {
    const { submit, jobs, sessions } = setup();

    const submitted = submit();
    jobs.stop();
    const job = await submitted;
    await settle();

    expect(job.state).toBe("interrupted");
    expect(jobs.get(job.id).state).toBe("interrupted");
    expect(sessions.calls).toStrictEqual([]);
  });

  it("says whether a project has a job queued or running", async () => {
    const { submit, jobs, sessions } = setup();

    expect(jobs.hasUnfinished(projectA)).toBe(false);
    await submit(1);
    await submit(1);
    await settle();
    expect(jobs.hasUnfinished(projectA)).toBe(true);
    expect(jobs.hasUnfinished(projectB)).toBe(false);

    sessions.navigations[0]?.reject(new NavigationFailedError());
    await settle();
    sessions.navigations[1]?.reject(new NavigationFailedError());
    await settle();
    expect(jobs.hasUnfinished(projectA)).toBe(false);
  });

  it("counts a waiting job of a project whose running job has already timed out", async () => {
    const { submit, jobs, timers } = setup();
    await submit(1);
    await submit(1);
    await settle();

    // The first job is finished but its step still runs; the second waits.
    timers.started[0]?.fire();
    await settle();

    expect(jobs.hasUnfinished(projectA)).toBe(true);
  });

  it("lists a project's jobs newest first and refuses an unknown project", async () => {
    const { submit, jobs } = setup();
    const first = await submit(1);
    const second = await submit(2);

    expect(jobs.list(projectA).map((job) => job.id.value)).toStrictEqual([
      second.id.value,
      first.id.value,
    ]);
    expect(() =>
      jobs.list(ProjectId.from("01890000-0000-7000-8000-00000000000f")),
    ).toThrow(ProjectNotFoundError);
    expect(() =>
      jobs.get(JobId.from("01890000-0000-7000-a000-0000000000ff")),
    ).toThrow(JobNotFoundError);
  });
});
