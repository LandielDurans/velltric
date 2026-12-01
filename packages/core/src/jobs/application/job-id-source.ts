import type { JobId } from "../domain/job-id.js";

/** Supplies new job identifiers; never the same one twice. */
export interface JobIdSource {
  nextJobId(): JobId;
}
