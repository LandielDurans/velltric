# ADR-016 — Public and internal contracts

## Context

Agents and local interfaces need stable, bounded interactions.

## Decision or proposed direction

Foundation MCP tools, versioned HTTP API, job handles and versioned evidence-backed blueprint.

Decided for the project HTTP API:

- Routes under `/api/v1`: `GET /health` (no authentication) answers `{ status, instanceId, version }`; `POST /projects` with `{ name }` answers `201` and the project; `GET /projects` answers `{ projects }`, unordered and not paginated yet; `GET /projects/:id` answers the project. A project on the wire is `{ id, name }`.
- One error body: `{ "error": { "code", "message", "details"? } }`. Request schema failures and `WorkspaceValidationError` map to `400`, `ProjectNotFoundError` to `404`, `DuplicateProjectIdError` to `409`; unknown routes to `404`, oversized bodies to `413`, overlong route parameters to `414`, non-JSON bodies to `415`, any other client error reported by the HTTP framework to its own status with `invalid_request`; everything else, including stored-data integrity failures, to `500` with a constant message.
- Request and response bodies are validated with Zod. The wire schemas live in `packages/contracts`, shared by the daemon and its clients.
- The `velltric` command prints short human-readable lines by default and exactly the API response body with `--json`. Its exit codes are 0 success, 1 unexpected failure, 2 usage error, 4 daemon not running or unreachable, and 5 an error answered by the API. It never starts the daemon.
- MCP tools: `velltric_status`, `velltric_project_create` (`{ name }`), `velltric_project_list` and `velltric_project_get` (`{ id }`). Each returns the API body as structured content, validated by the output schema from `@velltric/contracts`, and the same JSON as text. Status, list and get are annotated read-only; create is not read-only, not destructive and not idempotent.
- Every business failure of a tool is a tool error (`isError: true`) whose text the model can act on: an API error as "message (code)", a missing or unreachable daemon with the hint to start it. Failures outside the client get a constant message. The adapter offers tools only.
- References: `POST /projects/:id/references` with `{ url, role }` answers `201` and `{ id, projectId, role, url }`; `GET /projects/:id/references` answers `{ references }` for that project only. Errors: `404 project_not_found`, `400 invalid_reference_url`, `409 primary_reference_exists`, `409 reference_already_exists`. The CLI offers `velltric reference add [--primary] <projectId> <url>` and `velltric reference list <projectId>`; the MCP adapter offers `velltric_reference_add` (role defaults to complementary) and `velltric_reference_list`. Their descriptions state that a reference grants no scope.
- Scope, all under `/projects/:id`: `POST /scope/grants` with `{ origin, pathPrefix?, allowPrivateNetwork? }` answers `201` and `{ id, projectId, origin, pathPrefix, allowPrivateNetwork }`; `GET /scope/grants` answers `{ grants }`; `DELETE /scope/grants/:grantId` answers `204`; `POST /scope/check` with `{ url }` answers `{ allowed: true, reason: "granted", addresses }` or `{ allowed: false, reason }`. Granting and revoking require the admin token. Errors: `403 admin_token_required`; `400 invalid_scope_origin`, `invalid_scope_path_prefix`, `invalid_scope_grant_id`, `always_denied_destination`, `private_network_not_allowed` and `unresolvable_host`; `404 project_not_found` and `scope_grant_not_found`; `409 scope_grant_exists`. The CLI offers `velltric scope grant [--path-prefix <prefix>] [--allow-private-network] <projectId> <origin>`, `velltric scope list <projectId>`, `velltric scope revoke <projectId> <grantId>` and `velltric scope check <projectId> <url>`; grant and revoke need an interactive terminal and exit with 3 when not confirmed. The MCP adapter offers only `velltric_scope_list` and `velltric_scope_check`, both read-only; their descriptions say that only the person can grant scope, with the CLI command.

- Sessions: `POST /projects/:id/sessions` answers `201` and `{ id, projectId, state: "open" }`; `GET /projects/:id/sessions` answers `{ sessions }`; `DELETE /sessions/:id` answers `204`; `POST /sessions/:id/navigate` with `{ url }` answers `{ url, status, redirected, blockedRequests }`. All accept the ordinary token. Errors: `400 invalid_session_id`, `404 session_not_found`, `409 session_limit_reached`, `422 navigation_blocked` with `details.reason`, `502 navigation_failed`, `503 browser_unavailable`. The CLI offers `velltric session open <projectId>`, `session list <projectId>`, `session close <sessionId>` and `session navigate <sessionId> <url>`; the MCP adapter offers `velltric_session_open`, `velltric_session_close` and `velltric_navigate` (not read-only, not destructive, open world), whose descriptions say that only granted origins can be reached and that `velltric scope grant` is the person's command to widen the scope. A tool error for a blocked navigation includes the reason.

- Captures: `POST /sessions/:id/capture` answers `201` and the snapshot with its evidence metadata; `GET /projects/:id/snapshots` answers `{ snapshots }`, newest first, at most 100; `GET /snapshots/:id`; `GET /evidence/:id` answers the evidence metadata; `GET /evidence/:id/content` answers the sanitized bytes as a download with their media type. All accept the ordinary token. Errors: `400 invalid_snapshot_id` and `invalid_evidence_id`, `404 snapshot_not_found` and `evidence_not_found`, `422 capture_not_in_scope`, `504 capture_timeout`. The CLI offers `velltric capture <sessionId>`, `velltric snapshot list <projectId>`, `velltric snapshot get <snapshotId>` and `velltric evidence get <evidenceId> --output <file>`, which writes to a new file only. The MCP adapter offers `velltric_capture` and `velltric_evidence_get`, which returns text evidence in slices of at most 100 000 characters and the screenshot as an image up to 5 MB, always with a notice that the content is untrusted page data. Capture is a bounded synchronous call; jobs and scans are not decided yet.

## Consequences

Enables interoperability; schemas and security enforcement require formal specification.

## Outstanding work

Tool names, endpoints, OpenAPI, error mappings and exact schemas need ratification.
