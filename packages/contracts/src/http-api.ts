import { z } from "zod";

/**
 * Wire contract of the HTTP API, version 1 (`/api/v1`). These shapes are
 * separate from the domain entities.
 */

export const projectBody = z.strictObject({
  id: z.string(),
  name: z.string(),
});

export const createProjectRequest = z.strictObject({
  name: z.string(),
});

export const projectListBody = z.strictObject({
  projects: z.array(projectBody),
});

export const healthBody = z.strictObject({
  status: z.literal("ok"),
  instanceId: z.string(),
  version: z.string(),
});

export const referenceRole = z.enum(["primary", "complementary"]);

export const referenceBody = z.strictObject({
  id: z.string(),
  projectId: z.string(),
  role: referenceRole,
  url: z.string(),
});

export const addReferenceRequest = z.strictObject({
  url: z.string(),
  role: referenceRole,
});

export const referenceListBody = z.strictObject({
  references: z.array(referenceBody),
});

export const errorBody = z.strictObject({
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type ProjectBody = z.infer<typeof projectBody>;
export type CreateProjectRequest = z.infer<typeof createProjectRequest>;
export type ProjectListBody = z.infer<typeof projectListBody>;
export type HealthBody = z.infer<typeof healthBody>;
export type ErrorBody = z.infer<typeof errorBody>;
export type ReferenceBody = z.infer<typeof referenceBody>;
export type AddReferenceRequest = z.infer<typeof addReferenceRequest>;
export type ReferenceListBody = z.infer<typeof referenceListBody>;

export const scopeGrantBody = z.strictObject({
  id: z.string(),
  projectId: z.string(),
  origin: z.string(),
  pathPrefix: z.string(),
  allowPrivateNetwork: z.boolean(),
});

/**
 * Grants navigation within an exact origin and path prefix. Requires the admin
 * token. `pathPrefix` defaults to `/` and `allowPrivateNetwork` to `false`.
 */
export const grantScopeRequest = z.strictObject({
  origin: z.string(),
  pathPrefix: z.string().optional(),
  allowPrivateNetwork: z.boolean().optional(),
});

export const scopeGrantListBody = z.strictObject({
  grants: z.array(scopeGrantBody),
});

export const checkScopeRequest = z.strictObject({
  url: z.string(),
});

export const scopeDenialReason = z.enum([
  "invalid_url",
  "trailing_dot_host",
  "always_denied_destination",
  "no_matching_grant",
  "private_destination_not_granted",
  "unresolvable_host",
]);

/**
 * Decision on one URL. An allowed decision lists the addresses that were
 * checked; navigation must connect only to them.
 */
export const scopeDecisionBody = z.discriminatedUnion("allowed", [
  z.strictObject({
    allowed: z.literal(true),
    reason: z.literal("granted"),
    addresses: z.array(z.string()),
  }),
  z.strictObject({
    allowed: z.literal(false),
    reason: scopeDenialReason,
  }),
]);

export type ScopeGrantBody = z.infer<typeof scopeGrantBody>;
export type GrantScopeRequest = z.infer<typeof grantScopeRequest>;
export type ScopeGrantListBody = z.infer<typeof scopeGrantListBody>;
export type CheckScopeRequest = z.infer<typeof checkScopeRequest>;
export type ScopeDenialReason = z.infer<typeof scopeDenialReason>;
export type ScopeDecisionBody = z.infer<typeof scopeDecisionBody>;

/** An open browser session. Sessions are never persisted. */
export const sessionBody = z.strictObject({
  id: z.string(),
  projectId: z.string(),
  state: z.literal("open"),
});

export const sessionListBody = z.strictObject({
  sessions: z.array(sessionBody),
});

export const navigateRequest = z.strictObject({
  url: z.string(),
});

/**
 * Result of a navigation that stayed within the scope: the final URL without
 * query string or fragment, the HTTP status of the main document (`null`
 * without a response), whether a redirect happened, and how many requests of
 * the page the scope refused.
 */
export const navigationBody = z.strictObject({
  url: z.string(),
  status: z.number().int().nullable(),
  redirected: z.boolean(),
  blockedRequests: z.number().int().min(0),
});

export type SessionBody = z.infer<typeof sessionBody>;
export type SessionListBody = z.infer<typeof sessionListBody>;
export type NavigateRequest = z.infer<typeof navigateRequest>;
export type NavigationBody = z.infer<typeof navigationBody>;

export const captureLimitation = z.enum([
  "screenshot_clipped",
  "screenshot_too_large",
  "dom_too_large",
  "css_too_large",
  "frames_not_captured",
  "shadow_roots_not_captured",
  "canvas_not_captured",
  "blueprint_not_derived",
]);

export const evidenceKind = z.enum(["screenshot", "dom", "css"]);

/** Metadata of stored, sanitized evidence; its content is fetched apart. */
export const evidenceBody = z.strictObject({
  id: z.string(),
  snapshotId: z.string(),
  projectId: z.string(),
  kind: evidenceKind,
  mediaType: z.string(),
  byteSize: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

/** One observation of a page, with the evidence that was stored. */
export const snapshotBody = z.strictObject({
  id: z.string(),
  projectId: z.string(),
  url: z.string(),
  viewport: z.strictObject({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  capturedAt: z.iso.datetime(),
  complete: z.boolean(),
  limitations: z.array(captureLimitation),
  evidence: z.array(evidenceBody),
});

export const snapshotListBody = z.strictObject({
  snapshots: z.array(snapshotBody),
});

export type CaptureLimitationBody = z.infer<typeof captureLimitation>;
export type EvidenceKindBody = z.infer<typeof evidenceKind>;
export type EvidenceBody = z.infer<typeof evidenceBody>;
export type SnapshotBody = z.infer<typeof snapshotBody>;
export type SnapshotListBody = z.infer<typeof snapshotListBody>;
