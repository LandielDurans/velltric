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

## Consequences

Enables interoperability; schemas and security enforcement require formal specification.

## Outstanding work

Tool names, endpoints, OpenAPI, error mappings and exact schemas need ratification.
