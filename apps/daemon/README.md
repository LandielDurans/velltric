# @velltric/daemon

The local Velltric daemon. It is the composition root: it wires the Workspace use cases of `@velltric/core` to the adapters of `@velltric/infrastructure` and serves them over an authenticated HTTP API on the loopback interface.

The daemon contains no business rules. It uses both packages only through their public entry points, and no package may import it; ESLint enforces both rules.

## Starting and stopping

Build the workspace, then start the daemon:

```sh
pnpm run build
node apps/daemon/dist/main.js [--data-dir <path>]
```

It prints one start line and one stop line to stderr, never the token. Stop it with `Ctrl+C`, `SIGINT` or `SIGTERM` (`SIGBREAK` is also handled on Windows): it closes the server and the project store and removes `daemon.json` and `daemon.lock`.

| Exit code | Meaning                                                        |
| --------- | -------------------------------------------------------------- |
| 0         | Stopped normally                                               |
| 1         | Failed to start or to stop                                     |
| 2         | Invalid command-line arguments                                 |
| 3         | Another daemon is already running with the same data directory |

## Data directory

The first rule that applies wins:

1. The `--data-dir <path>` option.
2. The `VELLTRIC_DATA_DIR` environment variable.
3. On Linux, `$XDG_DATA_HOME/velltric`, or `~/.local/share/velltric` when `XDG_DATA_HOME` is unset or not absolute.
4. On Windows, `%LOCALAPPDATA%\Velltric`.

Relative values of the option or the variable are resolved against the current directory. Other platforms are refused.

| File          | Content                                         |
| ------------- | ----------------------------------------------- |
| `velltric.db` | SQLite project store                            |
| `daemon.json` | State of the running daemon                     |
| `daemon.lock` | Single-instance lock: `{ "pid", "instanceId" }` |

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

## Single instance

The daemon creates `daemon.lock` exclusively. When the lock already exists, it is stale if its process is not alive, or if the process is alive but `daemon.json` does not appear within a short startup grace period, or its health check does not answer with the recorded `instanceId` (which also covers a reused process identifier). A stale lock and state are removed and the start continues; otherwise the daemon exits with code 3.

## HTTP API

Base URL: `http://127.0.0.1:<port>/api/v1` (or `localhost:<port>`).

| Method | Path            | Authentication | Success                                                            |
| ------ | --------------- | -------------- | ------------------------------------------------------------------ |
| `GET`  | `/health`       | None           | `200 { "status": "ok", "instanceId": string, "version": string }`  |
| `POST` | `/projects`     | Bearer         | `201 { "id": string, "name": string }`, body `{ "name": string }`  |
| `GET`  | `/projects`     | Bearer         | `200 { "projects": [{ "id", "name" }] }`, unordered, not paginated |
| `GET`  | `/projects/:id` | Bearer         | `200 { "id": string, "name": string }`                             |

Request bodies must be JSON objects with exactly the listed fields, at most 16 KiB.

### Errors

Every failure answers `{ "error": { "code": string, "message": string, "details"?: unknown } }`.

| Status | Code                                         | When                                                                                                |
| ------ | -------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 400    | `invalid_request`                            | Malformed JSON or a body that does not match the schema (`details.issues` lists paths and messages) |
| 400    | `invalid_project_name`, `invalid_project_id` | A value rejected by the domain                                                                      |
| 401    | `unauthorized`                               | Missing or wrong bearer token; the response carries `WWW-Authenticate: Bearer`                      |
| 403    | `forbidden`                                  | Unexpected `Host` header, or any `Origin` header                                                    |
| 404    | `project_not_found`                          | No project with that identifier                                                                     |
| 404    | `not_found`                                  | Unknown route                                                                                       |
| 409    | `project_already_exists`                     | The identifier is already stored                                                                    |
| 413    | `payload_too_large`                          | Body over 16 KiB                                                                                    |
| 415    | `unsupported_media_type`                     | Body that is not JSON                                                                               |
| 500    | `internal_error`                             | Anything else, including corrupted stored data; the message is constant                             |

Messages never contain the token, file paths, stored values or stack traces.

## Security model

- The server binds `127.0.0.1` only, on a port chosen by the operating system.
- `Host` and `Origin` checks run before authentication, for every route, against DNS rebinding and cross-site requests from a browser. Browser access is refused in this phase.
- The bearer token is compared in constant time.
- Linux: a data directory created by the daemon has mode `0o700`; `daemon.json` and `daemon.lock` have mode `0o600`. Permissions of an existing directory are not changed.
- Windows: no POSIX mode is relied on. The default `%LOCALAPPDATA%\Velltric` is private to the user through the profile ACL. A directory chosen with `--data-dir` or `VELLTRIC_DATA_DIR` keeps whatever access it already has.

## Tests

- Routes are tested with Fastify `inject`, covering every row of the error table.
- Data directory resolution, the state file and the lock are tested with injected platform values and probes.
- Process tests start the built entry point in a temporary directory:
  - On both systems: the API with its token, refusal of a second instance, and takeover after the first daemon is killed.
  - On Linux only: file modes and graceful `SIGINT` shutdown, because Windows cannot deliver `SIGINT` to a child process.

## Limitations

- No CLI, MCP adapter or on-demand start; clients read `daemon.json` themselves.
- `GET /projects` is not paginated.
- The use cases perform no authorization beyond the shared token: anyone who can read `daemon.json` has full access.
- `velltric.db` is created with the default mode; on Linux it is protected by the directory mode when the daemon created the directory.
- No structured logging, request identifiers or diagnostics endpoint.
- Graceful shutdown is verified on Linux only.
