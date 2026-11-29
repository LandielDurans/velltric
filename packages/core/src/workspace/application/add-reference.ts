import type { ProjectId } from "../domain/project-id.js";
import { Reference } from "../domain/reference.js";
import type { ReferenceRole } from "../domain/reference-role.js";
import { ReferenceUrl } from "../domain/reference-url.js";
import { ProjectNotFoundError } from "./project-not-found-error.js";
import type { ProjectStore } from "./project-store.js";
import type { ReferenceIdSource } from "./reference-id-source.js";
import type { ReferenceStore } from "./reference-store.js";
import type { UrlParser } from "./url-parser.js";

export interface AddReferencePorts {
  readonly projectStore: ProjectStore;
  readonly referenceIdSource: ReferenceIdSource;
  readonly referenceStore: ReferenceStore;
  readonly urlParser: UrlParser;
}

/**
 * Registers a reference for a project.
 *
 * The URL is validated first, so an invalid URL fails with
 * `WorkspaceValidationError` and has no effect. A missing project fails with
 * `ProjectNotFoundError`. A second primary reference fails with the store's
 * `PrimaryReferenceExistsError`.
 *
 * Registering grants no scope and never contacts the URL. No authorization is
 * performed beyond the daemon token.
 */
export function addReference(
  ports: AddReferencePorts,
  input: {
    readonly projectId: ProjectId;
    readonly url: string;
    readonly role: ReferenceRole;
  },
): Reference {
  const url = ReferenceUrl.from(input.url, ports.urlParser.parse(input.url));

  if (ports.projectStore.findById(input.projectId) === undefined) {
    throw new ProjectNotFoundError(input.projectId);
  }

  const reference = Reference.create({
    id: ports.referenceIdSource.nextReferenceId(),
    projectId: input.projectId,
    role: input.role,
    url,
  });

  ports.referenceStore.addReference(reference);

  return reference;
}
