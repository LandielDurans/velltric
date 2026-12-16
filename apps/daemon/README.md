# @velltric/daemon

The local Velltric daemon. It is the composition root: it wires the Workspace use cases of `@velltric/core` to the adapters of `@velltric/infrastructure` and serves them over an authenticated HTTP API on the loopback interface.

The daemon contains no business rules. It uses both packages only through their public entry points, and no package may import it; ESLint enforces both rules.

## Starting and stopping

Build the workspace, then start the daemon:

```sh
pnpm run build
node apps/daemon/dist/main.js [--data-dir <path>]
```

It prints one start line and one stop line to stderr, never the token. Stop it with `Ctrl+C`, `SIGINT` or `SIGTERM` (`SIGBREAK` is also handled on Windows): it closes the server and the project store and removes `daemon.json`, `daemon-admin.json` and `daemon.lock`.

| Exit code | Meaning                                                        |
| --------- | -------------------------------------------------------------- |
| 0         | Stopped normally                                               |
| 1         | Failed to start or to stop                                     |
| 2         | Invalid command-line arguments                                 |
| 3         | Another daemon is already running with the same data directory |

## Data directory

The rules live in `@velltric/client/node`, shared with local clients. The first rule that applies wins:

1. The `--data-dir <path>` option.
2. The `VELLTRIC_DATA_DIR` environment variable.
3. On Linux, `$XDG_DATA_HOME/velltric`, or `~/.local/share/velltric` when `XDG_DATA_HOME` is unset or not absolute.
4. On Windows, `%LOCALAPPDATA%\Velltric`.

Relative values of the option or the variable are resolved against the current directory. Other platforms are refused, even with an explicit directory. On Windows without `LOCALAPPDATA`, an explicit directory is required.

| File                | Content                                                                  |
| ------------------- | ------------------------------------------------------------------------ |
| `velltric.db`       | SQLite project store                                                     |
| `daemon.json`       | State of the running daemon                                              |
| `daemon-admin.json` | Admin token of the running daemon                                        |
| `artifacts/`        | Evidence content, stored by SHA-256 (`sha256/<two hex digits>/<digest>`) |
| `daemon.lock`       | Single-instance lock: `{ "pid", "instanceId" }`                          |

## State file

`daemon.json` is written once the server is listening, atomically (a temporary file in the same directory renamed over the target), so a reader never sees a partial file:

```json
{
  "schemaVersion": 1,
  "instanceId": "UUID version 7 of this run",
  "pid": 12345,
  "port": 43210,
  "token": "base64url, 32 random bytes",
  "startedAt": "2026-11-28T12:00:00.000Z",
  "version": "0.0.0"
}
```

Clients read `port` and `token` from it. The token changes at every start.

`daemon-admin.json` is written the same way, just before `daemon.json`, with a second random token that also changes at every start:

```json
{
  "schemaVersion": 1,
  "instanceId": "the same instanceId",
  "adminToken": "base64url, 32 random bytes"
}
```

Only the admin token may grant or revoke navigation scope. It is read by `connectToLocalDaemonAsAdmin` in `@velltric/client/node`, which the CLI uses for `scope grant` and `scope revoke` and which the MCP adapter may not use.

## Single instance

The daemon writes its lock record to a temporary file and hard-links it to `daemon.lock`, which fails if the lock exists; a reader never sees an empty lock. When the lock already exists, it is stale if its process is not alive, or if the process is alive but `daemon.json` does not appear within a startup grace period of 3 seconds, or its health check does not answer with the recorded `instanceId` (which also covers a reused process identifier). Otherwise the daemon exits with code 3.

A stale lock is taken over by renaming it to a unique name and checking that the renamed file is still the lock judged stale; if another start replaced it in the meantime, it is put back. Before writing `daemon.json`, the daemon checks again that the lock is still its own. Each instance removes `daemon.json` and `daemon.lock` only when they record its own `instanceId`. Together, these rules let exactly one of several simultaneous starts run. On Windows, concurrent renames, links and deletions of the lock names can fail with `ENOENT`, `EEXIST`, `EPERM`, `EACCES` or `EBUSY`; these are treated as contention, and the start tries again after a short pause, up to ten times.

## HTTP API

The request and response shapes are defined in `@velltric/contracts`, shared with the clients. `@velltric/client` is the client for this API.

Base URL: `http://127.0.0.1:<port>/api/v1` (or `localhost:<port>`).

| Method   | Path                                  | Authentication  | Success                                                                                                                                                                                                                                                                                                                                    |
| -------- | ------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`    | `/health`                             | None            | `200 { "status": "ok", "instanceId": string, "version": string }`                                                                                                                                                                                                                                                                          |
| `GET`    | `/service/status`                     | Bearer or admin | `200` what the service can do and its limits: version, instance, database schema, capabilities (scan profiles and the viewports of `quick` and `deep`, evidence kinds, blueprint schema versions, `events: true`) and limits (sessions, jobs, viewports per scan, custom viewport bounds, sizes); never a project, URL, path or credential |
| `POST`   | `/projects`                           | Bearer          | `201 { "id": string, "name": string }`, body `{ "name": string }`                                                                                                                                                                                                                                                                          |
| `GET`    | `/projects`                           | Bearer          | `200 { "projects": [{ "id", "name" }] }`, unordered, not paginated                                                                                                                                                                                                                                                                         |
| `GET`    | `/projects/:id`                       | Bearer          | `200 { "id": string, "name": string }`                                                                                                                                                                                                                                                                                                     |
| `POST`   | `/projects/:id/references`            | Bearer          | `201 { "id", "projectId", "role", "url" }`, body `{ "url": string, "role": "primary" \| "complementary" }`                                                                                                                                                                                                                                 |
| `GET`    | `/projects/:id/references`            | Bearer          | `200 { "references": [...] }`, only that project's references, unordered, not paginated                                                                                                                                                                                                                                                    |
| `POST`   | `/projects/:id/scope/grants`          | Admin bearer    | `201 { "id", "projectId", "origin", "pathPrefix", "allowPrivateNetwork" }`, body `{ "origin": string, "pathPrefix"?: string, "allowPrivateNetwork"?: boolean }`                                                                                                                                                                            |
| `GET`    | `/projects/:id/scope/grants`          | Bearer or admin | `200 { "grants": [...] }`, only that project's grants, unordered, not paginated                                                                                                                                                                                                                                                            |
| `DELETE` | `/projects/:id/scope/grants/:grantId` | Admin bearer    | `204`, no body                                                                                                                                                                                                                                                                                                                             |
| `POST`   | `/projects/:id/sessions`              | Bearer or admin | `201 { "id", "projectId", "state": "open" }`, no body                                                                                                                                                                                                                                                                                      |
| `GET`    | `/projects/:id/sessions`              | Bearer or admin | `200 { "sessions": [...] }`, the project's open sessions, unordered                                                                                                                                                                                                                                                                        |
| `DELETE` | `/sessions/:id`                       | Bearer or admin | `204`, no body                                                                                                                                                                                                                                                                                                                             |
| `POST`   | `/sessions/:id/navigate`              | Bearer or admin | `200 { "url", "status", "redirected", "blockedRequests", "blockedOrigins" }`, body `{ "url": string }`                                                                                                                                                                                                                                     |
| `POST`   | `/sessions/:id/capture`               | Bearer or admin | `201` the snapshot with its evidence metadata and `blueprintId`, or `null` when no blueprint was derived; optional body `{ "section"?: string }`, a CSS selector of 1 to 300 characters                                                                                                                                                    |
| `GET`    | `/projects/:id/snapshots`             | Bearer or admin | `200 { "snapshots": [...] }`, newest first, at most 100                                                                                                                                                                                                                                                                                    |
| `GET`    | `/snapshots/:id`                      | Bearer or admin | `200` the snapshot with its evidence metadata                                                                                                                                                                                                                                                                                              |
| `GET`    | `/evidence/:id`                       | Bearer or admin | `200` the evidence metadata                                                                                                                                                                                                                                                                                                                |
| `GET`    | `/evidence/:id/content`               | Bearer or admin | `200` the sanitized bytes, with their media type, `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, a `sandbox` content security policy and `Cache-Control: no-store`                                                                                                                                                  |
| `GET`    | `/projects/:id/blueprint`             | Bearer or admin | `200` the blueprint of the project's newest snapshot of the whole page that has one; `?snapshotId=` selects one of its snapshots, a section's included, `?viewport=` only one taken at that viewport, a name or a size such as `1440x900`                                                                                                  |
| `GET`    | `/blueprints/:id`                     | Bearer or admin | `200` the blueprint; both blueprint routes answer Markdown when `Accept` asks for `text/markdown`                                                                                                                                                                                                                                          |
| `DELETE` | `/projects/:id`                       | Admin only      | `204`; deletes the project with its references, scope grants, snapshots, evidence, blueprints and jobs; `409 project_in_use` while it has an open session or an unfinished job                                                                                                                                                             |
| `DELETE` | `/snapshots/:id`                      | Admin only      | `204`; deletes the snapshot with its evidence and blueprint                                                                                                                                                                                                                                                                                |
| `POST`   | `/scans`                              | Bearer or admin | `202` the queued job, body `{ "projectId": string, "sessionId": string, "url": string, "profile"?: "quick" \| "deep" \| "custom", "viewports"?: string[], "section"?: string }`                                                                                                                                                            |
| `GET`    | `/jobs/:id`                           | Bearer or admin | `200` the job                                                                                                                                                                                                                                                                                                                              |
| `POST`   | `/jobs/:id/cancel`                    | Bearer or admin | `200` the job, cancelled or `cancelling`                                                                                                                                                                                                                                                                                                   |
| `GET`    | `/projects/:id/jobs`                  | Bearer or admin | `200 { "jobs": [...] }`, newest first, at most 100                                                                                                                                                                                                                                                                                         |
| `GET`    | `/events?projectId=`                  | Bearer or admin | `200` a Server-Sent Events stream of the project's job events; see below                                                                                                                                                                                                                                                                   |
| `POST`   | `/projects/:id/scope/check`           | Bearer or admin | `200 { "allowed": true, "reason": "granted", "addresses": [...] }` or `200 { "allowed": false, "reason": string }`, body `{ "url": string }`                                                                                                                                                                                               |

Request bodies must be JSON objects with exactly the listed fields, at most 16 KiB.

A capture stores the page loaded in a session as a snapshot with sanitized evidence (see `@velltric/core` for the sanitization rules and ADR-012). The page must still be in scope. With `section`, only the first element the selector matches in the main document is observed: its subtree's evidence and blueprint, and a screenshot of its box; the snapshot records the selector, its secrets redacted. The newest blueprint of a project is always of the whole page; a section's is read by its snapshot. Evidence content is untrusted page data: it is served only as a download, never echoed elsewhere. Each capture also derives a reference blueprint (schema version 9, with the page's layout, design tokens, accessibility, components, states, motion and network, and the section it observes, if any; see `@velltric/core`), and a blueprint stored as schema version 1, before layout, 2, before tokens, 3, before accessibility, 4, before components, 5, before states, 6, before sections, 7, before motion, or 8, before network, is answered as it was stored; its titles, headings, paths, element names, class names, custom property names, component outlines, keyframe names, and style, layout, token, contrast, state, motion and network values are sanitized page data too.

Deleting is the person's act, like granting scope: only the admin token deletes. After a deletion, the evidence content nothing else refers to is removed, except content published in the last ten minutes, which waits for the next start; at start, before serving, the daemon removes every content no record refers to. The service status reports how much is stored.

A scan runs as a job (see `@velltric/core`): `POST /scans` checks the profile, the session and the scope and answers the queued job at once; follow it with `GET /jobs/:id` until it is `completed`, `partial`, `failed`, `cancelled` or `interrupted`. A job holds no page content, and its target has no query string. At start, the daemon marks the jobs a previous run left unfinished as `interrupted` before it serves anything; when it stops, it interrupts its own before the sessions and the store close. A scan's profile chooses its viewports: `quick`, the default, observes `desktop`; `deep` observes `mobile`, `tablet` and `desktop`; `custom`, implied by `viewports`, observes one to three names or sizes such as `1440x900`. They run narrowest first, each with its own snapshot and blueprint; the job lists them as `viewports` and its result as `captures`, and the job limit is 120 seconds per viewport. With `section`, every viewport captures that section only; a viewport where it is not found fails, so the scan is `partial`, or `failed` with `section_not_found` when no viewport was captured. The job records the selector as `section`. Every profile runs the same basic analysis for now.

Job events are notifications only. `GET /events?projectId=<id>` (`GET` only; `HEAD` answers `404`) opens a `text/event-stream`: an `: open` comment, then an `event: job` whose `data` is the job body, as `GET /jobs/:id` answers it, whenever a job of the project changes state or stage, and a `: keep-alive` comment every 15 seconds. Nothing is replayed: a client that reconnects reads `GET /projects/:id/jobs`. At most 8 streams are open at once (`429 too_many_streams`); a client that leaves 1 MiB unread is disconnected at once; a project's streams end when it is deleted, and all end when the daemon stops.

A blueprint is answered as Markdown, `text/markdown; charset=utf-8` with `nosniff`, when the `Accept` header prefers `text/markdown` to `application/json` by quality (wildcards choose JSON), and both answers carry `Vary: Accept`; see `@velltric/core` for its sections and escaping.

A session is a headless Chromium for one project, held in memory: at most four are open, one unused for 15 minutes is closed (checked every minute), and all close when the daemon stops. Navigating accepts the ordinary token, because it stays within the scope the person granted: the URL is checked before loading, every connection of the browser goes through a network guard that applies the project's grants and connects only to checked addresses, every request, redirect and WebSocket of the page is checked against the path prefixes, and the browser runs with its sandbox. Revoking a grant closes at once the connections the project's open sessions hold that the narrower scope no longer allows. The browser must be installed first; see `@velltric/infrastructure`. No page content is returned.

A reference records what will be observed. Registering it grants no navigation scope, and the daemon never contacts its URL. The URL is stored in normalized form: scheme and host in lowercase, default port removed.

A scope grant allows navigation within one exact origin and path prefix; the rules are recorded in ADR-012 and documented in `@velltric/core`. Granting resolves the host name, and checking resolves it once a grant matches, through the system resolver with a five-second timeout; the daemon never contacts the URL itself. The reasons of a denied check are `invalid_url`, `trailing_dot_host`, `always_denied_destination`, `no_matching_grant`, `private_destination_not_granted` and `unresolvable_host`. An allowed check lists the addresses that were checked, so that navigation can connect only to them.

### Errors

Every failure answers `{ "error": { "code": string, "message": string, "details"?: unknown } }`.

| Status    | Code                                                                            | When                                                                                                                                                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400       | `invalid_request`                                                               | Malformed JSON, a malformed URL or request, or a body that does not match the schema (`details.issues` lists paths and messages, never values)                                                                                                                               |
| 400       | `invalid_project_name`, `invalid_project_id`                                    | A value rejected by the domain                                                                                                                                                                                                                                               |
| 400       | `invalid_job_id`, `unsupported_profile`, `unsupported_viewport`                 | A job identifier that is not a canonical UUID version 7, a scan profile other than `quick`, `deep` and `custom`, or a viewport unknown, out of bounds, repeated, too many or none (a list of more than 10, or a viewport longer than 20 characters, is an `invalid_request`) |
| 400       | `invalid_scan_plan`                                                             | Viewports with the `quick` or `deep` profile, or the `custom` profile without them                                                                                                                                                                                           |
| 404       | `job_not_found`                                                                 | No job with that identifier                                                                                                                                                                                                                                                  |
| 409       | `project_in_use`                                                                | Deleting a project that has an open session or a job that has not finished                                                                                                                                                                                                   |
| 409       | `job_finished`, `job_queue_full`                                                | Cancelling a job that has finished, or a scan while 20 jobs wait                                                                                                                                                                                                             |
| 429       | `too_many_streams`                                                              | Opening a ninth event stream                                                                                                                                                                                                                                                 |
| 400       | `invalid_reference_url`                                                         | A reference URL that is not absolute `http` or `https`, has credentials, a query string or a fragment, or is longer than 2048 characters; it is never echoed                                                                                                                 |
| 400       | `invalid_scope_origin`, `invalid_scope_path_prefix`, `invalid_scope_grant_id`   | A grant origin, path prefix or grant identifier rejected by the domain; never echoed                                                                                                                                                                                         |
| 400       | `always_denied_destination`, `private_network_not_allowed`, `unresolvable_host` | The destination policy refused a grant                                                                                                                                                                                                                                       |
| 401       | `unauthorized`                                                                  | Missing or wrong bearer token; the response carries `WWW-Authenticate: Bearer`                                                                                                                                                                                               |
| 403       | `forbidden`                                                                     | Unexpected `Host` header, or any `Origin` header                                                                                                                                                                                                                             |
| 403       | `admin_token_required`                                                          | Granting or revoking scope with the ordinary token                                                                                                                                                                                                                           |
| 404       | `project_not_found`                                                             | No project with that identifier                                                                                                                                                                                                                                              |
| 404       | `not_found`                                                                     | Unknown route                                                                                                                                                                                                                                                                |
| 400       | `invalid_session_id`                                                            | A session identifier that is not a canonical UUID version 7                                                                                                                                                                                                                  |
| 404       | `session_not_found`                                                             | No open session with that identifier                                                                                                                                                                                                                                         |
| 404       | `snapshot_not_found`, `evidence_not_found`, `blueprint_not_found`               | No snapshot, evidence or blueprint with that identifier, a snapshot of another project, or a project or snapshot without a blueprint                                                                                                                                         |
| 400       | `invalid_snapshot_id`, `invalid_evidence_id`, `invalid_blueprint_id`            | An identifier that is not a canonical UUID version 7                                                                                                                                                                                                                         |
| 422       | `capture_not_in_scope`                                                          | The page loaded in the session is outside the scope; nothing was captured                                                                                                                                                                                                    |
| 422       | `invalid_section`, `section_not_found`                                          | The browser refused the section's selector, or nothing matched it or the first match has no non-empty box on the page; nothing was captured. A selector that is empty, blank, longer than 300 characters or holds a control character is `400 invalid_request`               |
| 409       | `session_limit_reached`                                                         | Four sessions are already open                                                                                                                                                                                                                                               |
| 422       | `navigation_blocked`                                                            | The URL or a redirect hop is outside the scope; `details.reason` gives the scope reason, the URL is never echoed                                                                                                                                                             |
| 502       | `navigation_failed`                                                             | The page could not be loaded: network failure or the 30-second timeout                                                                                                                                                                                                       |
| 503       | `browser_unavailable`                                                           | No browser is installed, or its sandbox is not available; the message says what to do                                                                                                                                                                                        |
| 504       | `capture_timeout`                                                               | Capturing the page took more than 60 seconds; nothing was stored                                                                                                                                                                                                             |
| 404       | `scope_grant_not_found`                                                         | No grant with that identifier in the project                                                                                                                                                                                                                                 |
| 409       | `project_already_exists`                                                        | The identifier is already stored                                                                                                                                                                                                                                             |
| 409       | `primary_reference_exists`                                                      | The project already has a primary reference                                                                                                                                                                                                                                  |
| 409       | `reference_already_exists`                                                      | The reference identifier is already stored                                                                                                                                                                                                                                   |
| 409       | `scope_grant_exists`                                                            | The project already has a grant with the same origin and path prefix                                                                                                                                                                                                         |
| 431       | `headers_too_large`                                                             | Request headers over the server limit                                                                                                                                                                                                                                        |
| 413       | `payload_too_large`                                                             | Body over 16 KiB                                                                                                                                                                                                                                                             |
| 414       | `uri_too_long`                                                                  | A route parameter longer than 100 characters, rejected before routing                                                                                                                                                                                                        |
| 415       | `unsupported_media_type`                                                        | Body that is not JSON                                                                                                                                                                                                                                                        |
| other 4xx | `invalid_request`                                                               | Any other client error reported by the HTTP framework, with its own status                                                                                                                                                                                                   |
| 500       | `internal_error`                                                                | Anything else, including corrupted stored data; the message is constant                                                                                                                                                                                                      |

Failures that Fastify detects before routing, such as a malformed URL, go through the same `Host` and `Origin` checks and the same body. Requests that cannot be parsed at all are answered on the socket with the same body and the connection is closed. A response that fails its own schema is a server fault (`500`).

Messages never contain the token, file paths, stored values or stack traces.

## Security model

- The server binds `127.0.0.1` only, on a port chosen by the operating system.
- `Host` and `Origin` checks run before authentication, for every route, against DNS rebinding and cross-site requests from a browser. Browser access is refused in this phase.
- The bearer tokens are compared in constant time.
- Granting and revoking scope need the admin token; the ordinary token, which the MCP adapter uses, cannot change scope.
- Linux: a data directory created by the daemon has mode `0o700`; `daemon.json`, `daemon-admin.json` and `daemon.lock` have mode `0o600`. Permissions of an existing directory are not changed.
- Windows: no POSIX mode is relied on. The default `%LOCALAPPDATA%\Velltric` is private to the user through the profile ACL. A directory chosen with `--data-dir` or `VELLTRIC_DATA_DIR` keeps whatever access it already has.

## Tests

- Routes are tested with Fastify `inject`, covering every row of the error table, with a scripted host resolver and, for sessions, a scripted browser behind the real session manager.
- Data directory resolution, the state file and the lock are tested with injected platform values and probes.
- The daemon is started in-process to check that it binds `127.0.0.1` only, that it writes a new admin token at every start, and that stopping it removes the state, admin and lock files, on both systems.
- Ten rounds of three simultaneous in-process starts over a stale lock must each end with exactly one running instance that owns both files. A deterministic test replaces the lock between the stale judgement and the takeover.
- Process tests start the built entry point in a temporary directory:
  - On both systems: the API with its token, refusal of a second instance, and takeover after the first daemon is killed.
  - On Linux only: file modes and graceful shutdown on `SIGINT` and `SIGTERM`, because Windows cannot deliver these signals to a child process.

## Limitations

- No on-demand start; clients read `daemon.json` themselves.
- Sessions are lost when the daemon stops; there is no login, no cookie import and no visible browser.
- `GET /projects` is not paginated.
- Apart from scope changes, the use cases perform no authorization beyond the shared token: anyone who can read `daemon.json` has access to everything else.
- Any process of the same operating-system user can read `daemon-admin.json`; the admin token separates the agent's adapter from a person's commands, not one local user's processes from another's.
- `velltric.db` is created with the default mode; on Linux it is protected by the directory mode when the daemon created the directory.
- No structured logging, request identifiers or diagnostics endpoint.
- Shutdown through a signal is verified on Linux only; on Windows, the in-process stop path is tested instead.
- The lock needs hard links in the data directory. File systems without them (FAT, exFAT, some network drives) make the start fail.
- Two safeguards have no test that fails without them: the ownership check right before `daemon.json` is written, and running the remaining cleanup steps after one fails.
- Three or more starts racing at exactly the wrong moments can still, in theory, leave two instances; tests and a 15-round process probe found none.
