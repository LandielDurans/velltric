# @velltric/contracts

Wire contracts shared by the Velltric daemon and its clients, defined with Zod.

| Export                 | Describes                                                           |
| ---------------------- | ------------------------------------------------------------------- |
| `healthBody`           | Response of `GET /api/v1/health`                                    |
| `projectBody`          | A project on the wire: `{ id, name }`                               |
| `createProjectRequest` | Body of `POST /api/v1/projects`: `{ name }`                         |
| `projectListBody`      | Response of `GET /api/v1/projects`: `{ projects }`                  |
| `referenceBody`        | A reference on the wire: `{ id, projectId, role, url }`             |
| `addReferenceRequest`  | Body of `POST /api/v1/projects/:id/references`: `{ url, role }`     |
| `referenceListBody`    | Response of `GET /api/v1/projects/:id/references`: `{ references }` |
| `referenceRole`        | `"primary"` or `"complementary"`                                    |
| `errorBody`            | Every error response: `{ error: { code, message, details? } }`      |
| `daemonStateSchema`    | `daemon.json`, schema version 1                                     |

Each schema has a matching TypeScript type (`HealthBody`, `ProjectBody`, `CreateProjectRequest`, `ProjectListBody`, `ReferenceBody`, `AddReferenceRequest`, `ReferenceListBody`, `ErrorBody`, `DaemonState`).

The schemas are strict: unknown fields are rejected. They are separate from the domain entities of `@velltric/core`.

This package depends only on `zod` and uses no Node.js or browser API, so it runs in both. ESLint rejects Node.js modules and globals, dynamic imports and other Velltric packages here; it does not detect browser-only APIs.
