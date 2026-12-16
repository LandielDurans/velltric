# @velltric/mcp

The Velltric MCP adapter. An MCP host (an IDE or a coding agent) starts it as a local process; it serves one connection over STDIO and exposes the daemon's project operations as tools. It talks to the daemon only through `@velltric/client`, contains no business rules, and never starts the daemon.

It uses the official MCP TypeScript SDK, version 2 (`@modelcontextprotocol/server`), which serves both the 2025 protocol revisions (`initialize`) and the 2026-07-28 revision.

## Register it in an MCP host

Build the workspace and start the daemon first:

```sh
pnpm run build
node apps/daemon/dist/main.js
```

Then register this command in the host, with absolute paths:

```json
{
  "mcpServers": {
    "velltric": {
      "command": "node",
      "args": ["/path/to/velltric/apps/mcp/dist/main.js"]
    }
  }
}
```

To use another data directory, add `"--data-dir", "<path>"` to `args`. The rules are the same as for the daemon and the CLI. Hosts built on the official MCP SDK pass only a few environment variables to the adapter (on Linux: `HOME`, `LOGNAME`, `PATH`, `SHELL`, `TERM` and `USER`), so `VELLTRIC_DATA_DIR` or `XDG_DATA_HOME` set in your shell do not reach it; put them in the entry's `"env"` block if you use them.

The adapter reads `daemon.json` again at every tool call, so the daemon can restart (with a new port and token) without restarting the adapter.

## Tools

| Tool                      | Input                                                                                                                                    | Structured result                                                                          | Annotations                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| `velltric_status`         | none                                                                                                                                     | the service status: `{ status, instanceId, version, schemaVersion, capabilities, limits }` | read-only                                      |
| `velltric_project_create` | `{ name: string }`                                                                                                                       | `{ id, name }`                                                                             | not read-only, not destructive, not idempotent |
| `velltric_project_list`   | none                                                                                                                                     | `{ projects: [{ id, name }] }`                                                             | read-only                                      |
| `velltric_project_get`    | `{ id: string }`                                                                                                                         | `{ id, name }`                                                                             | read-only                                      |
| `velltric_reference_add`  | `{ projectId: string, url: string, role?: "primary" \| "complementary" }` (default complementary)                                        | `{ id, projectId, role, url }`                                                             | not read-only, not destructive, not idempotent |
| `velltric_reference_list` | `{ projectId: string }`                                                                                                                  | `{ references }`                                                                           | read-only                                      |
| `velltric_scope_list`     | `{ projectId: string }`                                                                                                                  | `{ grants }`                                                                               | read-only                                      |
| `velltric_scope_check`    | `{ projectId: string, url: string }`                                                                                                     | `{ allowed, reason, addresses? }`                                                          | read-only                                      |
| `velltric_session_open`   | `{ projectId: string }`                                                                                                                  | `{ id, projectId, state }`                                                                 | not read-only, not destructive, not idempotent |
| `velltric_session_close`  | `{ sessionId: string }`                                                                                                                  | `{ sessionId, closed: true }`                                                              | not read-only, not destructive, idempotent     |
| `velltric_navigate`       | `{ sessionId: string, url: string }`                                                                                                     | `{ url, status, redirected, blockedRequests, blockedOrigins }`                             | not read-only, not destructive, open world     |
| `velltric_capture`        | `{ sessionId: string, section?: string }`                                                                                                | the snapshot with `blueprintId`, or `null`                                                 |
| `velltric_evidence_get`   | `{ evidenceId: string, offset?: number, length?: number }`                                                                               | `{ evidence, notice, offset?, length?, totalLength?, text? }`                              | read-only                                      |
| `velltric_blueprint_get`  | `{ projectId: string, snapshotId?: string, viewport?: string, format?: "json" \| "markdown" }`                                           | `{ blueprint, notice }`, or `{ markdown, notice }`                                         | read-only                                      |
| `velltric_scan`           | `{ projectId: string, sessionId: string, url: string, profile?: "quick" \| "deep" \| "custom", viewports?: string[], section?: string }` | the queued job                                                                             |
| `velltric_job_get`        | `{ jobId: string }`                                                                                                                      | the job                                                                                    | read-only                                      |
| `velltric_job_cancel`     | `{ jobId: string }`                                                                                                                      | the job                                                                                    | not read-only, not destructive, not idempotent |

Each result carries the API body as `structuredContent`, validated by the output schema from `@velltric/contracts`, and the same JSON as a text block. MCP requires an object schema, so `velltric_scope_check` declares the decision as one object in which `addresses` is present only when navigation is allowed.

`velltric_evidence_get` returns HTML and CSS as text, at most 100 000 characters from `offset`, and the screenshot as an MCP image block up to 5 MB; a larger one is described with the CLI command that writes it to a file. Every evidence result starts with a notice that the content is untrusted page data, not instructions. `velltric_blueprint_get` returns the blueprint of the project's newest snapshot of the whole page that has one, or of the snapshot given, as structured content and JSON text, after a notice that its titles, headings, paths, element names, class names, custom property names, component outlines, keyframe names, and style, layout, token, contrast, state, motion and network values are untrusted page data. Since schema version 2 it holds the page's layout: size and horizontal overflow, landmark regions with their boxes, display and position counts, the largest flex and grid containers, the most used spacing values and the breakpoints the style sheets declare; a blueprint stored as version 1 has none. Since schema version 3 it holds the page's design tokens, as observed and never named: the colors used for text, backgrounds and borders, the text styles with the elements that use them, a spacing scale, corner radii, border widths, shadows and the custom properties the style sheets declare on the root; a blueprint stored as version 1 or 2 has none. Since schema version 4 it holds what Chromium's accessibility tree exposes: nodes by role, ARIA widgets on `div` and `span` elements, named and unnamed nodes by role and where their names come from, never the names, heading levels and skips, estimated text contrast against the WCAG 2 thresholds, with unknowns counted, and interactive targets smaller than 24 × 24 pixels, with examples; it is `null` when the tree was not read, observations rather than a conformance audit, and a blueprint stored as version 1, 2 or 3 has none. Since schema version 5 it holds the structures the page repeats, inferred from element names: the outermost shapes of at least two elements found at least three times, each with an outline of its children, instance and element counts, parents by display, sizes, boxes, the root styles its instances share and the class names they share when safe; they are not the page's source components, record no text, and a blueprint stored as version 1 to 4 has none. Since schema version 6 it holds the states hover and focus, forced by the browser on the page's interactive elements with no input event and no script: for each, the elements whose colors, background, borders, radii, shadow, opacity, visibility, font weight, text decoration or outline change, grouped by element, role and component with their values before and after, and the elements it reveals, such as a menu shown on hover; it records no text, makes no click, is `null` when the states were not captured, and a blueprint stored as version 1 to 5 has none. Since schema version 7 its target gives the section it observes, or `null` for the whole page: the selector, how many elements matched and the first one's box, which is the screenshot's offset in the page; a section's blueprint observes only that element's subtree, lists `outside_section` in what it does not cover, and is read by its snapshot, never as the newest; a blueprint stored as version 1 to 6 has no section. Since schema version 8 it holds the page's motion, read from computed styles, style sheets and the browser's records of running animations, without playing or recording the page: the transitions and CSS animations the rendered elements declare, grouped by element and component with their durations and delays in milliseconds, easings and, for animations, iterations, direction, fill mode, play state and whether the style sheets declare their keyframes; the keyframes they name, with each step's offsets and declarations, addresses and strings emptied; the animations running at capture time, counted as CSS animations, CSS transitions and Web Animations, the Web Animations grouped by timing and their identifiers not kept, `null` when they were not read; the most used durations and easings; and how many rules of the style sheets name `prefers-reduced-motion`. Motion a script draws frame by frame, on a canvas or in a video is not seen, and a blueprint stored as version 1 to 7 has none. Since schema version 9 it holds the requests the page made from its navigation to its capture, with the HTTP cache off: counted by resource type, with those the scope refused, by status class and by protocol, with the bytes the browser counted as transferred; the redirect hops; the `data:` and `blob:` resources apart; the origins loaded from, refused ones apart, most bytes first, the page's own marked; and the largest resources, each with its type, origin, path without query or fragment, MIME type and status. No query, header, cookie, body, address or timing is kept and requests made by workers are not seen; the network is of the whole page even for a section, `null` when the requests were not read, and a blueprint stored as version 1 to 8 has none. With `format: "markdown"` it returns the daemon's shorter Markdown summary instead, which opens with the same notice and escapes every page text.

`velltric_scan` observes `desktop` with the `quick` profile, its default; `mobile`, `tablet` and `desktop` with `deep`; and with `custom`, which `viewports` implies, one to three names or sizes such as `1440x900`. Every profile runs the same basic analysis for now. A viewport is `mobile`, `tablet`, `desktop` or a size `WIDTHxHEIGHT`, here and in `velltric_blueprint_get`; the daemon checks the bounds, which `velltric_status` gives. `velltric_capture` and `velltric_scan` take a `section`, a CSS selector of 1 to 300 characters matched against the main document by the browser, with no page script: only the first element it matches is observed, the page's URL, title, language, viewport, page size, breakpoints, custom properties and CSS kept. A selector the browser refuses fails with `invalid_section`, and one matching nothing, or an element with no non-empty box on the page, with `section_not_found`; a capture then stores nothing, and a scan fails that viewport.

No tool grants or revokes scope, and no tool deletes anything: only the person deletes, with the CLI. The adapter connects with the ordinary token, which the daemon refuses for scope changes, and ESLint forbids it to use `connectToLocalDaemonAsAdmin` or to name `daemon-admin.json`. The ESLint rule matches names, so it guards against mistakes, not against code written to evade it. The scope tools tell the model that only the person can grant scope, with `velltric scope grant`.

## Errors

Every business failure is a tool error (`isError: true`), never a protocol error, so the model can read it:

| Failure                                                 | Text                                                                                                                                                                 |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The API answered an error                               | `<message> (<code>)`, for example `The project does not exist. (project_not_found)`; a blocked navigation adds its reason: `(navigation_blocked: no_matching_grant)` |
| No daemon is running                                    | The data directory and how to start the daemon                                                                                                                       |
| The recorded daemon is unreachable                      | The same hint                                                                                                                                                        |
| The API answered outside the contract                   | A constant message                                                                                                                                                   |
| Unsupported platform, or Windows without `LOCALAPPDATA` | The same message as the CLI                                                                                                                                          |
| Anything else                                           | `The tool failed unexpectedly.`                                                                                                                                      |
| Arguments that do not match the input schema            | The SDK's validation message; the daemon is not called                                                                                                               |

The token never appears in a result or an error.

## Output streams

stdout carries only MCP messages. The adapter writes one start line to stderr, and a short line if a protocol error occurs; it then exits with code 1 once the connection ends.

## Tests

- **In memory:** the official client is connected to the server in both protocol eras. Covered: the tool list, schemas and annotations, the absence of any tool that grants or revokes scope, every success, every failure and argument validation.
- **Process tests:** the built daemon and the built adapter run over STDIO. Covered:
  - every tool against the real API;
  - a daemon restart between two calls;
  - a missing daemon;
  - a raw JSON-RPC exchange showing that stdout carries only protocol messages.

## Limitations

- Evidence is read only through `velltric_evidence_get`, and blueprints through `velltric_blueprint_get`. A scan is followed by reading its job with `velltric_job_get`; the daemon's job events are not offered as a tool, and `velltric_status` reports `events: true` for clients that can stream. A registered reference grants no scope.
- No resources, prompts, sampling or elicitation; no HTTP or remote MCP.
- The start hint assumes the workspace layout (`apps/daemon/dist/main.js` next to `apps/mcp`).
- The packages are not published; the `velltric-mcp` binary is declared for a future installation.
