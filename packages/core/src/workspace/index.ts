export { Project } from "./domain/project.js";
export { ProjectId } from "./domain/project-id.js";
export { ProjectName } from "./domain/project-name.js";
export {
  WorkspaceValidationError,
  type WorkspaceValidationErrorCode,
} from "./domain/workspace-validation-error.js";
export { DuplicateProjectIdError } from "./application/duplicate-project-id-error.js";
export type { ProjectIdSource } from "./application/project-id-source.js";
export type { ProjectStore } from "./application/project-store.js";
export { ProjectNotFoundError } from "./application/project-not-found-error.js";
export { createProject } from "./application/create-project.js";
export { getProject } from "./application/get-project.js";
export { listProjects } from "./application/list-projects.js";
export { Reference } from "./domain/reference.js";
export { ReferenceId } from "./domain/reference-id.js";
export {
  type ReferenceRole,
  referenceRoleFrom,
} from "./domain/reference-role.js";
export {
  maximumReferenceUrlLength,
  ReferenceUrl,
  type UrlParts,
} from "./domain/reference-url.js";
export type { ReferenceIdSource } from "./application/reference-id-source.js";
export type { ReferenceStore } from "./application/reference-store.js";
export type { UrlParser } from "./application/url-parser.js";
export {
  DuplicateReferenceIdError,
  PrimaryReferenceExistsError,
} from "./application/reference-errors.js";
export {
  addReference,
  type AddReferencePorts,
} from "./application/add-reference.js";
export { listReferences } from "./application/list-references.js";
export {
  classifyAddress,
  classifyHost,
  type DestinationClass,
} from "./domain/destination-class.js";
export { ScopeGrant } from "./domain/scope-grant.js";
export { ScopeGrantId } from "./domain/scope-grant-id.js";
export { ScopeOrigin } from "./domain/scope-origin.js";
export { ScopePathPrefix } from "./domain/scope-path-prefix.js";
export type { HostResolver } from "./application/host-resolver.js";
export type { ScopeGrantIdSource } from "./application/scope-grant-id-source.js";
export type { ScopeGrantStore } from "./application/scope-grant-store.js";
export {
  ScopeGrantExistsError,
  ScopeGrantNotFoundError,
  type ScopeGrantRefusal,
  ScopeGrantRefusedError,
} from "./application/scope-errors.js";
export { grantScope, type GrantScopePorts } from "./application/grant-scope.js";
export { revokeScopeGrant } from "./application/revoke-scope-grant.js";
export { listScopeGrants } from "./application/list-scope-grants.js";
export {
  deleteProject,
  type ProjectActivity,
  type ProjectEraser,
  ProjectInUseError,
  type StorageReclaimer,
} from "./application/delete-project.js";
export {
  checkScope,
  checkScopeConnection,
  type CheckScopePorts,
  matchScope,
  type MatchScopePorts,
  type ScopeDecision,
  type ScopeDecisionReason,
  type ScopeMatch,
  type ScopeMismatchReason,
} from "./application/check-scope.js";
export { isCanonicalUuidV7 } from "./domain/canonical-uuid-v7.js";
