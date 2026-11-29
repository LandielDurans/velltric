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

| Method                                   | Request                                             |
| ---------------------------------------- | --------------------------------------------------- |
| `health()`                               | `GET /health`                                       |
| `createProject(name)`                    | `POST /projects`                                    |
| `listProjects()`                         | `GET /projects`                                     |
| `getProject(id)`                         | `GET /projects/:id` (the identifier is URL-encoded) |
| `addReference(projectId, { url, role })` | `POST /projects/:id/references`                     |
| `listReferences(projectId)`              | `GET /projects/:id/references`                      |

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

`connectToLocalDaemon` does not check that the recorded daemon is alive; the first request fails with `DaemonUnreachableError` if it is not.
