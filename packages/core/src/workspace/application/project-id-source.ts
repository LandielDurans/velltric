import type { ProjectId } from "../domain/project-id.js";

/**
 * Supplies the identifier of each new project. The core never generates
 * identifiers: a use case obtains every new identifier from this port.
 *
 * Contract:
 *
 * - Every call returns a `ProjectId`.
 * - A source never returns the same identifier twice.
 * - Detecting a collision with a stored project is not the responsibility of
 *   the source: `ProjectStore.add` alone decides.
 *
 * Provisional: the port is synchronous, for the reason given in
 * `ProjectStore`.
 */
export interface ProjectIdSource {
  nextProjectId(): ProjectId;
}
