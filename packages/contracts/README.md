# @velltric/contracts

Wire contracts shared by the Velltric daemon and its clients, defined with Zod.

| Export                              | Describes                                                                                                                                                                  |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `healthBody`                        | Response of `GET /api/v1/health`                                                                                                                                           |
| `serviceStatusBody`                 | Response of `GET /api/v1/service/status`: `{ status, instanceId, version, schemaVersion, capabilities, limits, usage }`                                                    |
| `projectBody`                       | A project on the wire: `{ id, name }`                                                                                                                                      |
| `createProjectRequest`              | Body of `POST /api/v1/projects`: `{ name }`                                                                                                                                |
| `projectListBody`                   | Response of `GET /api/v1/projects`: `{ projects }`                                                                                                                         |
| `referenceBody`                     | A reference on the wire: `{ id, projectId, role, url }`                                                                                                                    |
| `addReferenceRequest`               | Body of `POST /api/v1/projects/:id/references`: `{ url, role }`                                                                                                            |
| `referenceListBody`                 | Response of `GET /api/v1/projects/:id/references`: `{ references }`                                                                                                        |
| `referenceRole`                     | `"primary"` or `"complementary"`                                                                                                                                           |
| `scopeGrantBody`                    | A scope grant: `{ id, projectId, origin, pathPrefix, allowPrivateNetwork }`                                                                                                |
| `grantScopeRequest`                 | Body of `POST /api/v1/projects/:id/scope/grants`: `{ origin, pathPrefix?, allowPrivateNetwork? }`                                                                          |
| `scopeGrantListBody`                | Response of `GET /api/v1/projects/:id/scope/grants`: `{ grants }`                                                                                                          |
| `checkScopeRequest`                 | Body of `POST /api/v1/projects/:id/scope/check`: `{ url }`                                                                                                                 |
| `sessionBody`                       | An open browser session: `{ id, projectId, state: "open" }`                                                                                                                |
| `sessionListBody`                   | Response of `GET /api/v1/projects/:id/sessions`: `{ sessions }`                                                                                                            |
| `navigateRequest`                   | Body of `POST /api/v1/sessions/:id/navigate`: `{ url }`                                                                                                                    |
| `navigationBody`                    | Its response: `{ url, status, redirected, blockedRequests, blockedOrigins }`; `status` is `null` without a response                                                        |
| `snapshotBody`                      | A snapshot: `{ id, projectId, url, viewport, capturedAt, complete, limitations, evidence }`                                                                                |
| `snapshotListBody`                  | Response of `GET /api/v1/projects/:id/snapshots`: `{ snapshots }`                                                                                                          |
| `evidenceBody`                      | Evidence metadata: `{ id, snapshotId, projectId, kind, mediaType, byteSize, sha256 }`; content is fetched apart                                                            |
| `evidenceKind`, `captureLimitation` | The kinds of evidence and the limitations of a snapshot                                                                                                                    |
| `captureBody`                       | Response of `POST /api/v1/sessions/:id/capture`: the snapshot with `blueprintId`, or `null`                                                                                |
| `blueprintBody`                     | A reference blueprint, schema version 1; its texts are untrusted page data                                                                                                 |
| `blueprintQuery`                    | Query of `GET /api/v1/projects/:id/blueprint`: `{ snapshotId?, viewport? }`                                                                                                |
| `scanRequest`                       | Body of `POST /api/v1/scans`: `{ projectId, sessionId, url, profile?, viewports? }`; the daemon decides which profiles and viewports exist                                 |
| `jobBody`                           | A job: `{ id, projectId, sessionId, kind, profile, viewports, state, stage, targetUrl, createdAt, startedAt, finishedAt, result, error, limitations }`; never page content |
| `scanProfile`                       | The analysis profiles: `quick`, `deep`, `custom`                                                                                                                           |
| `viewportName`                      | The named viewports: `mobile`, `tablet`, `desktop`                                                                                                                         |
| `viewportLabel`                     | A viewport as the daemon writes it: a name, or a size such as `1440x900`; a job lists its plan in `viewports` and its `captures`, one per viewport captured                |
| `jobListBody`                       | Response of `GET /api/v1/projects/:id/jobs`: `{ jobs }`                                                                                                                    |
| `eventsQuery`                       | Query of `GET /api/v1/events`: `{ projectId }`; each event's data is a `jobBody`                                                                                           |
| `jobState`, `jobErrorCode`          | The states of a job and the codes of a failed one                                                                                                                          |
| `scopeDecisionBody`                 | Its response: `{ allowed: true, reason: "granted", addresses }` or `{ allowed: false, reason }`                                                                            |
| `scopeDenialReason`                 | The reasons of a denied decision                                                                                                                                           |
| `errorBody`                         | Every error response: `{ error: { code, message, details? } }`                                                                                                             |
| `daemonStateSchema`                 | `daemon.json`, schema version 1                                                                                                                                            |
| `daemonAdminStateSchema`            | `daemon-admin.json`, schema version 1: `{ schemaVersion, instanceId, adminToken }`                                                                                         |

Each schema has a matching TypeScript type (`HealthBody`, `ProjectBody`, `CreateProjectRequest`, `ProjectListBody`, `ReferenceBody`, `AddReferenceRequest`, `ReferenceListBody`, `ScopeGrantBody`, `GrantScopeRequest`, `ScopeGrantListBody`, `CheckScopeRequest`, `ScopeDecisionBody`, `ScopeDenialReason`, `SessionBody`, `SessionListBody`, `NavigateRequest`, `NavigationBody`, `SnapshotBody`, `SnapshotListBody`, `EvidenceBody`, `EvidenceKindBody`, `CaptureLimitationBody`, `ErrorBody`, `DaemonState`, `DaemonAdminState`).

The schemas are strict: unknown fields are rejected. They are separate from the domain entities of `@velltric/core`.

This package depends only on `zod` and uses no Node.js or browser API, so it runs in both. ESLint rejects Node.js modules and globals, dynamic imports and other Velltric packages here; it does not detect browser-only APIs.
