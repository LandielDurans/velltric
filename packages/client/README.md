# @velltric/client

Client of the Velltric HTTP API, with two entry points.

## `@velltric/client` (browser-compatible)

`VelltricClient` uses only `fetch`, so it runs in browsers and in Node.js. ESLint rejects, in this entry point, Node.js modules (with or without the `node:` prefix) and globals, dynamic imports, native code, the Node entry, other packages' sources and Velltric packages other than `@velltric/contracts`.

```ts
const client = new VelltricClient({
  baseUrl: "http://127.0.0.1:43210/api/v1",
  token,
});
const project = await client.createProject("Checkout redesign");
```

| Method                                                                 | Request                                                                                                 |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `health()`                                                             | `GET /health`                                                                                           |
| `serviceStatus()`                                                      | `GET /service/status`                                                                                   |
| `createProject(name)`                                                  | `POST /projects`                                                                                        |
| `listProjects()`                                                       | `GET /projects`                                                                                         |
| `getProject(id)`                                                       | `GET /projects/:id` (the identifier is URL-encoded)                                                     |
| `addReference(projectId, { url, role })`                               | `POST /projects/:id/references`                                                                         |
| `listReferences(projectId)`                                            | `GET /projects/:id/references`                                                                          |
| `grantScope(projectId, { origin, pathPrefix?, allowPrivateNetwork? })` | `POST /projects/:id/scope/grants`; needs the admin token                                                |
| `listScopeGrants(projectId)`                                           | `GET /projects/:id/scope/grants`                                                                        |
| `revokeScopeGrant(projectId, grantId)`                                 | `DELETE /projects/:id/scope/grants/:grantId`, which must answer `204`; needs the admin token            |
| `checkScope(projectId, url)`                                           | `POST /projects/:id/scope/check`                                                                        |
| `openSession(projectId)`                                               | `POST /projects/:id/sessions`, without a body                                                           |
| `listSessions(projectId)`                                              | `GET /projects/:id/sessions`                                                                            |
| `closeSession(sessionId)`                                              | `DELETE /sessions/:id`, which must answer `204`                                                         |
| `navigate(sessionId, url)`                                             | `POST /sessions/:id/navigate`                                                                           |
| `capture(sessionId, section?)`                                         | `POST /sessions/:id/capture`, with `{ section }` when given: the snapshot with `blueprintId`, or `null` |
| `getProjectBlueprint(projectId, snapshotId?, viewport?)`               | `GET /projects/:id/blueprint[?snapshotId=][&viewport=]`; untrusted page data                            |
| `getBlueprint(blueprintId)`                                            | `GET /blueprints/:id`; untrusted page data                                                              |
| `getProjectBlueprintMarkdown(projectId, snapshotId?, viewport?)`       | The same, as Markdown (`Accept: text/markdown`); any other content type is refused                      |
| `getBlueprintMarkdown(blueprintId)`                                    | `GET /blueprints/:id` as Markdown                                                                       |
| `scan(request)`                                                        | `POST /scans`, with an optional `section`: the queued job                                               |
| `getJob(jobId)`                                                        | `GET /jobs/:id`                                                                                         |
| `cancelJob(jobId)`                                                     | `POST /jobs/:id/cancel`                                                                                 |
| `listJobs(projectId)`                                                  | `GET /projects/:id/jobs`                                                                                |
| `jobEvents(projectId, { signal?, onOpen? })`                           | `GET /events`: an async iterator of the project's jobs as they change; see below                        |
| `deleteProject(projectId)`                                             | `DELETE /projects/:id`; needs the admin connection                                                      |
| `deleteSnapshot(snapshotId)`                                           | `DELETE /snapshots/:id`; needs the admin connection                                                     |
| `listSnapshots(projectId)`                                             | `GET /projects/:id/snapshots`                                                                           |
| `getSnapshot(snapshotId)`                                              | `GET /snapshots/:id`                                                                                    |
| `getEvidence(evidenceId)`                                              | `GET /evidence/:id`                                                                                     |
| `getEvidenceContent(evidenceId)`                                       | `GET /evidence/:id/content`, returned as bytes with the media type; untrusted page data                 |

`jobEvents` reads the daemon's Server-Sent Events: each `job` event is validated against the job contract, comments and other events are skipped, and a garbled stream, or one without an event boundary within 1 MiB, raises `InvalidResponseError`. `onOpen` is called once the stream is open, so no later change is missed. The iteration ends when the daemon ends the stream; leaving the loop or aborting `signal` closes it. Events are notifications: after a stream ends, read the jobs to recover.

Every response is validated against `@velltric/contracts`. Failures:

| Error                    | When                                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| `VelltricApiError`       | The daemon answered with an error body; carries `status`, `code`, `message` and `details` |
| `InvalidResponseError`   | The body is not JSON or does not match the contract; carries `status`                     |
| `DaemonUnreachableError` | The request could not be sent or answered at all                                          |

The token is sent only in the `Authorization` header and never appears in an error message. A token that is empty or contains characters not allowed in a header is refused when the client is created, with a `TypeError` that does not repeat it.

## `@velltric/client/node` (Node.js only)

Local discovery of the daemon:

- `resolveDataDirectory` and `dataFiles`: the data directory rules and file names, shared with the daemon.
- `connectToLocalDaemon({ dataDirectory? })` resolves the data directory, reads and validates `daemon.json`, and returns a `VelltricClient` for `http://127.0.0.1:<port>/api/v1` together with the data directory, port and instance identifier.
- `DaemonNotRunningError` is raised when `daemon.json` is missing or not valid. It carries `dataDirectory`.
- `connectToLocalDaemonAsAdmin({ dataDirectory? })` does the same, but the client carries the admin token from `daemon-admin.json`, which alone may grant or revoke navigation scope. The file must be valid and belong to the instance recorded in `daemon.json`; otherwise it raises `AdminCredentialUnavailableError`, which never repeats a token. Only commands run by a person may call it: ESLint forbids it in the MCP adapter.

`connectToLocalDaemon` does not check that the recorded daemon is alive; the first request fails with `DaemonUnreachableError` if it is not.
