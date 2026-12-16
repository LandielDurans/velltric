import { describe, expect, it } from "vitest";

import { SessionId } from "../../capture/index.js";
import { ProjectId } from "../../workspace/index.js";
import {
  canTransition,
  isFinished,
  type Job,
  type JobState,
  jobStates,
  transition,
} from "./job.js";
import { JobId } from "./job-id.js";
import { JobsValidationError } from "./jobs-validation-error.js";

const allowed: Readonly<Record<JobState, readonly JobState[]>> = {
  queued: ["running", "cancelled", "interrupted"],
  running: ["cancelling", "completed", "partial", "failed", "interrupted"],
  cancelling: ["cancelled", "completed", "partial", "failed", "interrupted"],
  completed: [],
  partial: [],
  failed: [],
  cancelled: [],
  interrupted: [],
};

const job: Job = {
  id: JobId.from("01890000-0000-7000-a000-000000000001"),
  projectId: ProjectId.from("01890000-0000-7000-8000-00000000000a"),
  sessionId: SessionId.from("01890000-0000-7000-9000-000000000001"),
  kind: "scan",
  profile: "quick",
  viewports: ["desktop"],
  section: null,
  state: "queued",
  stage: null,
  targetUrl: "https://app.example/",
  createdAt: "2026-11-30T12:00:00.000Z",
  startedAt: null,
  finishedAt: null,
  result: null,
  error: null,
  limitations: [],
};

describe("job state machine", () => {
  it.each(
    jobStates.flatMap((from) => jobStates.map((to) => [from, to] as const)),
  )("from %s to %s is allowed only as the table says", (from, to) => {
    expect(canTransition(from, to)).toBe(allowed[from].includes(to));
  });

  it("calls finished exactly the states with no way out", () => {
    for (const state of jobStates) {
      expect(isFinished(state)).toBe(allowed[state].length === 0);
    }
  });

  it("applies a transition with its changes and refuses one the table forbids", () => {
    const running = transition(job, "running", {
      stage: "navigating",
      startedAt: "2026-11-30T12:00:01.000Z",
    });

    expect(running).toStrictEqual({
      ...job,
      state: "running",
      stage: "navigating",
      startedAt: "2026-11-30T12:00:01.000Z",
    });
    expect(job.state).toBe("queued");
    expect(() => transition(job, "completed")).toThrow(TypeError);
    expect(() => transition(transition(running, "failed"), "running")).toThrow(
      TypeError,
    );
  });
});

describe("JobId", () => {
  it("accepts a canonical UUID v7 and refuses anything else, naming no value", () => {
    expect(JobId.from(job.id.value).equals(job.id)).toBe(true);

    for (const value of ["", "not-a-job", job.id.value.toUpperCase()]) {
      let error: unknown;
      try {
        JobId.from(value);
      } catch (failure) {
        error = failure;
      }
      expect(error).toBeInstanceOf(JobsValidationError);
      expect(error).toHaveProperty("code", "invalid_job_id");
      expect(String(error)).not.toContain("not-a-job");
    }
  });
});
