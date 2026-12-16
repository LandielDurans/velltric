# Foundation contracts

## MCP

External transport is STDIO; the adapter forwards authorized operations through the local HTTP API. No prompts or decorative text on stdout. Protocol negotiation is independent of API versioning. Results should use supported structured output and compatible text fallback. Business failures must use the protocol's tool-error mechanism, not impersonate transport errors.

| Proposed tool           | Operation                            |
| ----------------------- | ------------------------------------ |
| velltric_status         | Service capabilities                 |
| velltric_project_create | Create project                       |
| velltric_project_list   | List accessible projects             |
| velltric_project_get    | Read project                         |
| velltric_reference_add  | Register reference (not grant scope) |
| velltric_session_open   | Open isolated browser session        |
| velltric_session_close  | Close authorized session             |
| velltric_navigate       | Navigate within granted scope        |
| velltric_scan           | Start a capture/analysis job         |
| velltric_job_get        | Read job status and result           |
| velltric_job_cancel     | Request cancellation                 |
| velltric_blueprint_get  | Read a bounded blueprint             |
| velltric_evidence_get   | Retrieve selected sanitized evidence |

Implemented: `velltric_status` (the service status), `velltric_project_create`, `velltric_project_list`, `velltric_project_get` and `velltric_reference_add`, plus `velltric_reference_list`, `velltric_scope_list`, `velltric_scope_check`, `velltric_session_open`, `velltric_session_close`, `velltric_navigate`, `velltric_capture`, `velltric_evidence_get`, `velltric_blueprint_get`, `velltric_scan`, `velltric_job_get` and `velltric_job_cancel`, in `apps/mcp`; see its README for their schemas and errors. No MCP tool grants or revokes scope.

Project and object IDs must be checked against granted scope. The scan request carries project, session, profile and target; unsupported capabilities must be rejected or disclosed, not silently reported as complete.

## HTTP

Proposed routes under `/api/v1`:

| Method   | Route                    |
| -------- | ------------------------ |
| GET      | /health                  |
| GET      | /service/status          |
| GET/POST | /projects                |
| GET      | /projects/:id            |
| POST     | /projects/:id/references |
| POST     | /projects/:id/sessions   |
| DELETE   | /sessions/:id            |
| POST     | /sessions/:id/navigate   |
| POST     | /scans                   |
| GET      | /jobs/:id                |
| POST     | /jobs/:id/cancel         |
| GET      | /projects/:id/blueprint  |
| GET      | /evidence/:id            |
| GET      | /events                  |

All protected operations require authentication and authorization. Use bounded input/output sizes, pagination, request identifiers and sanitized errors. Long jobs return HTTP 202 with a job ID. SSE is proposed for notification, polling for recovery. The API must reject unauthorized browser origins and invalid Host values. Web UI startup must not leak the daemon credential. OpenAPI is proposed; its schema generation and version policy need review.

Implemented: `GET /health`, `GET /service/status`, `GET/POST /projects`, `GET/DELETE /projects/:id`, `GET/POST /projects/:id/references`, `GET/POST /projects/:id/scope/grants`, `DELETE /projects/:id/scope/grants/:grantId`, `POST /projects/:id/scope/check`, `GET/POST /projects/:id/sessions`, `DELETE /sessions/:id`, `POST /sessions/:id/navigate`, `POST /sessions/:id/capture`, `GET /projects/:id/snapshots`, `GET/DELETE /snapshots/:id`, `GET /evidence/:id`, `GET /evidence/:id/content`, `GET /projects/:id/blueprint`, `GET /blueprints/:id`, `POST /scans`, `GET /jobs/:id`, `POST /jobs/:id/cancel`, `GET /projects/:id/jobs` and `GET /events`, all under `/api/v1`. Their exact request, response and error shapes are documented in `apps/daemon/README.md`.

## Jobs

Suggested states: queued, planning, running, waiting, cancelling, cancelled, completed, partial, failed, interrupted. A possible finalizing phase requires explicit state-machine review. Report stage and percentage only when measurable; state recovery is independent of SSE delivery.

Implemented for the Foundation (ADR-003, ADR-006, ADR-016): scans run as jobs with the states queued, running, cancelling, completed, partial, failed, cancelled and interrupted; planning, waiting and finalizing are not used. A running job reports its stage (navigating or capturing), never a percentage. Changes of a project's jobs are sent by `GET /events` as Server-Sent Events, notifications only, without replay; status is recovered by reading jobs.

## Blueprint

Reference blueprints derive from observed knowledge; composite blueprints incorporate explicit selection and user requirements without rewriting original evidence. Include version, kind, project/reference identity, revision, pages/targets, state/viewport, relevant properties, coverage, limitations and provenance.

Foundation covers a basic desktop observation with screenshot, sanitized DOM, CSS and basic extraction. Implemented: reference blueprints, schema version 1, derived from each capture (ADR-009, ADR-012); `packages/core` documents their fields and bounds. Since VLT-ANL-003, blueprints are of schema version 2, which adds the page's layout: its size and horizontal overflow, landmark regions with their boxes, display and position counts, the largest flex and grid containers, the most used spacing values and the breakpoints its style sheets declare; blueprints stored as version 1 are read as they are. Since VLT-ANL-004, blueprints are of schema version 3, which adds the page's design tokens as observed, never named: colors by role, text styles, a spacing scale, radii, border widths, shadows and the custom properties its style sheets declare on the root; blueprints stored as version 1 or 2 are read as they are. Since VLT-ANL-005, blueprints are of schema version 4, which adds what the page's accessibility tree exposes, as counts without names: roles, ARIA widgets on generic elements, names by role and source, heading levels, with estimated text contrast and small targets; observations, not a conformance audit; blueprints stored as version 1, 2 or 3 are read as they are. Since VLT-ANL-006, blueprints are of schema version 5, which adds the structures the page repeats, inferred from element names and not from its source: the outermost shapes of at least two elements found at least three times, with their outline, counts, sizes, boxes, shared root styles and safe shared class names, never text; blueprints stored as version 1 to 4 are read as they are. Since VLT-ANL-007, blueprints are of schema version 6, which adds the states hover and focus, forced by the browser on the page's interactive elements with no input event and no script: the elements whose visual properties each changes, grouped, with their values before and after, and the elements each reveals, never text; clicks are not made; blueprints stored as version 1 to 5 are read as they are. Since VLT-ANL-008, blueprints are of schema version 7, and a scan or a capture can target a section of the page, the first element a CSS selector matches in its main document: the blueprint then observes that element's subtree only, its target names the selector, the matches and the element's box, and its coverage leaves out the rest of the page; the screenshot shows the box and the HTML evidence is the subtree; the newest blueprint stays the whole page's; blueprints stored as version 1 to 6 are read as they are. Since VLT-ANL-009, blueprints are of schema version 8, which adds the page's motion, read without playing or recording it: the transitions and CSS animations its elements declare, grouped with their timing, the keyframes they name, the animations running when it was captured, Web Animations included and their identifiers left out, the most used durations and easings, and how many rules of its style sheets name `prefers-reduced-motion`; motion a script draws frame by frame, on a canvas or in a video is not seen; blueprints stored as version 1 to 7 are read as they are. Since VLT-ANL-010, blueprints are of schema version 9, which adds the requests the page made until it was captured: counted by resource type, status class and protocol with the bytes the browser counted, those the scope refused included, the redirect hops, the origins it loaded from and its largest resources, each with its path, never a query, header, cookie, body, address or timing; the requests of workers are not seen; blueprints stored as version 1 to 8 are read as they are. Since VLT-ANL-001, a scan can also observe the mobile and tablet sizes, each with its own snapshot and blueprint; only the size is emulated, and no combined responsive blueprint exists. Since VLT-ANL-002, a scan names a profile: `quick` observes desktop, `deep` the three named sizes, and `custom` up to three names or sizes. Every profile runs the same basic analysis so far. Do not claim complete Quick Scan, full responsive coverage or hidden behavior. Later increments add component variants, design system, clicks and other interactions, keyboard and screen reader accessibility, composition and advanced retrieval.

Schema versions, producer versions and database migrations are independent. Consumers must be able to reject unsupported versions explicitly. JSON and Markdown are derived representations. Implemented: a blueprint is stored as JSON and rendered as Markdown on request, with every page text escaped; the Markdown is never stored. Exact schemas, content limits, error mapping, permission enforcement and protocol compatibility require formal review.
