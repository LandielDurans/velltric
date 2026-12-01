import type { ProjectId } from "../../workspace/index.js";
import type { Job } from "../domain/job.js";
import type { JobId } from "../domain/job-id.js";

/**
 * Holds job records.
 *
 * Contract:
 *
 * - `add` stores a new job; its project must exist.
 * - `save` replaces the stored record of the same job.
 * - `find` returns `undefined` when no job matches; `list` returns at most
 *   `limit` jobs of the project, newest first, and nothing from another
 *   project.
 * - `interruptUnfinished` turns every `queued`, `running` or `cancelling`
 *   job into `interrupted`, finished at `finishedAt`, and returns how many.
 * - A stored job that is not valid is reported with an error, never
 *   returned or skipped.
 */
export interface JobStore {
  add(job: Job): void;
  save(job: Job): void;
  find(id: JobId): Job | undefined;
  list(projectId: ProjectId, limit: number): readonly Job[];
  interruptUnfinished(finishedAt: string): number;
}
