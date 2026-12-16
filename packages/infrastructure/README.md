# @velltric/infrastructure

Infrastructure adapters for Velltric. They implement the ports defined by `@velltric/core` and may use Node.js APIs and native dependencies.

The dependency points one way only:

- This package imports `@velltric/core` through its public entry point. ESLint rejects deep imports into the core.
- The core never imports this package. ESLint rejects that import in `packages/core/src`.
- The package resolves `@velltric/core` to its built output, so `pnpm run build` runs before linting, type checking and tests.

## Implemented

| Export                                                                                           | Implements           | Notes                                                                                                  |
| ------------------------------------------------------------------------------------------------ | -------------------- | ------------------------------------------------------------------------------------------------------ |
| `SqliteWorkspaceDatabase`                                                                        |                      | Owns the SQLite connection and schema; offers `projects`, `references` and `scopeGrants`               |
| `SqliteProjectStore` (type)                                                                      | `ProjectStore`       | `SqliteWorkspaceDatabase.projects`                                                                     |
| `SqliteReferenceStore` (type)                                                                    | `ReferenceStore`     | `SqliteWorkspaceDatabase.references`                                                                   |
| `RandomUuidV7ProjectIdSource`                                                                    | `ProjectIdSource`    | `randomUUIDv7()` from `node:crypto`; each value goes through `ProjectId.from`                          |
| `RandomUuidV7ReferenceIdSource`                                                                  | `ReferenceIdSource`  | The same, through `ReferenceId.from`                                                                   |
| `SqliteScopeGrantStore` (type)                                                                   | `ScopeGrantStore`    | `SqliteWorkspaceDatabase.scopeGrants`                                                                  |
| `RandomUuidV7ScopeGrantIdSource`                                                                 | `ScopeGrantIdSource` | The same, through `ScopeGrantId.from`                                                                  |
| `PlaywrightBrowser`                                                                              | `Browser`            | Playwright's headless Chromium, one process per session, behind a `NetworkGuard`                       |
| `NetworkGuard`                                                                                   |                      | The forward proxy that applies a session's `ScopeGate` to every connection                             |
| `RandomUuidV7SessionIdSource`                                                                    | `SessionIdSource`    | `randomUUIDv7()`, through `SessionId.from`                                                             |
| `SqliteSnapshotStore` (type)                                                                     | `SnapshotStore`      | `SqliteWorkspaceDatabase.snapshots`                                                                    |
| `FileArtifactStore`                                                                              | `ArtifactStore`      | Content-addressed files under `sha256/` in the data directory's `artifacts` folder                     |
| `RandomUuidV7CaptureIdSource`                                                                    | `CaptureIdSource`    | `randomUUIDv7()`, through `SnapshotId.from` and `EvidenceId.from`                                      |
| `StoredSnapshotIntegrityError`, `StoredEvidenceIntegrityError`                                   |                      | A stored snapshot row, or stored content, is not valid                                                 |
| `NodeDnsHostResolver`                                                                            | `HostResolver`       | `dns.lookup` of Node.js (the system resolver, hosts file included), five-second timeout; never rejects |
| `WhatwgUrlParser`                                                                                | `UrlParser`          | The WHATWG `URL` class of Node.js; never contacts the URL                                              |
| `IncompatibleProjectDatabaseError`                                                               |                      | A database was refused when opening it                                                                 |
| `StoredProjectIntegrityError`, `StoredReferenceIntegrityError`, `StoredScopeGrantIntegrityError` |                      | A stored row is not a valid domain value                                                               |

## SQLite Workspace database

`SqliteWorkspaceDatabase.open(location)` opens the database and `close()` releases it. The caller always supplies the location: a file path or `:memory:`. Foreign keys are enforced.

Schema version 8:

```sql
CREATE TABLE projects (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL
) STRICT;

CREATE TABLE project_references (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects (id),
  role TEXT NOT NULL CHECK (role IN ('primary', 'complementary')),
  url TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX project_references_one_primary
  ON project_references (project_id) WHERE role = 'primary';
CREATE INDEX project_references_by_project ON project_references (project_id);

CREATE TABLE scope_grants (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects (id),
  origin TEXT NOT NULL,
  path_prefix TEXT NOT NULL,
  allow_private_network INTEGER NOT NULL
    CHECK (allow_private_network IN (0, 1)),
  UNIQUE (project_id, origin, path_prefix)
) STRICT;

CREATE TABLE snapshots (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects (id),
  url TEXT NOT NULL,
  viewport_width INTEGER NOT NULL CHECK (viewport_width > 0),
  viewport_height INTEGER NOT NULL CHECK (viewport_height > 0),
  captured_at TEXT NOT NULL,
  complete INTEGER NOT NULL CHECK (complete IN (0, 1)),
  limitations TEXT NOT NULL,
  section TEXT,
  UNIQUE (id, project_id)
) STRICT;
CREATE INDEX snapshots_by_project ON snapshots (project_id, captured_at);
CREATE TABLE evidence (
  id TEXT PRIMARY KEY NOT NULL,
  snapshot_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('screenshot', 'dom', 'css')),
  media_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  UNIQUE (snapshot_id, kind),
  FOREIGN KEY (snapshot_id, project_id) REFERENCES snapshots (id, project_id)
) STRICT;

CREATE TABLE blueprints (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL UNIQUE,
  schema_version INTEGER NOT NULL CHECK (schema_version > 0),
  kind TEXT NOT NULL,
  derived_at TEXT NOT NULL,
  content TEXT NOT NULL
    CHECK (json_valid(content) AND length(CAST(content AS BLOB)) <= 262144),
  FOREIGN KEY (snapshot_id, project_id) REFERENCES snapshots (id, project_id)
) STRICT;
CREATE INDEX blueprints_by_project ON blueprints (project_id);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects (id),
  session_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('scan')),
  profile TEXT NOT NULL,
  viewports TEXT NOT NULL DEFAULT '["desktop"]' CHECK (json_valid(viewports)),
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'cancelling',
    'completed', 'partial', 'failed', 'cancelled', 'interrupted')),
  stage TEXT CHECK (stage IN ('navigating', 'capturing')),
  target_url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  result TEXT CHECK (json_valid(result)),
  error TEXT,
  limitations TEXT NOT NULL CHECK (json_valid(limitations)),
  section TEXT
) STRICT;
CREATE INDEX jobs_by_project ON jobs (project_id, created_at);
```

Opening a database runs in one immediate transaction:

- An empty database receives the whole schema and `PRAGMA user_version = 8`.
- A database at schema version 1 to 7 is upgraded to version 8 by adding the missing tables, columns and indexes (version 7 adds the column `viewports` to `jobs`, after the others, and gives each job already stored the viewports its result captured, or `["desktop"]`; version 8 adds the column `section` to `snapshots` and `jobs`, `NULL` for every one already stored, a capture of the whole page), but only when it holds exactly the schema this code wrote at that version and no application identifier; otherwise it is refused as `not_a_project_database`. The expected schema is built in an in-memory database from the same statements and compared object by object (type, name, table and SQL, ignoring whitespace and letter case). Its data is kept.
- A database at schema version 8 is used as it is and not modified.
- A database at a higher schema version is refused with `IncompatibleProjectDatabaseError` (`newer_schema_version`).
- A database at schema version 0 that already holds other objects, at a negative schema version, or with an application identifier is refused with `IncompatibleProjectDatabaseError` (`not_a_project_database`).
- A blank location is rejected before anything is opened.
- A refused database is left unmodified, and the connection is closed before the error is thrown.

## Stores

- The stores honor the contracts documented in `@velltric/core`.
- **Projects:** a primary-key violation becomes `DuplicateProjectIdError`.
- **References:**
  - a primary-key violation becomes `DuplicateReferenceIdError`;
  - a second primary reference violates the unique index and becomes `PrimaryReferenceExistsError`, so the check and the insertion form one step;
  - a foreign-key violation becomes `ProjectNotFoundError`;
  - `listReferences` reads only the given project.
- **Scope grants:**
  - the unique constraint on project, origin and path prefix makes a duplicate a `ScopeGrantExistsError`, in one step with the insertion;
  - a foreign-key violation becomes `ProjectNotFoundError`;
  - a duplicate grant identifier is reported as the driver reports it;
  - `removeGrant` deletes only a grant of the given project.
- **Rows are rebuilt** with the core's value objects. A reference URL is parsed again and must equal its stored normalized form. A grant's origin and prefix are rebuilt the same way and must equal their stored forms. An invalid row raises `StoredProjectIntegrityError`, `StoredReferenceIntegrityError` or `StoredScopeGrantIntegrityError`, keeping the domain failure as `cause`. Listing fails instead of skipping the row.
- **Jobs:** `SqliteJobStore` adds a job and saves its state, stage, times, result, error and limitations; a foreign-key violation becomes `ProjectNotFoundError`, and saving a job never added raises `TypeError`. `interruptUnfinished` turns every `queued`, `running` or `cancelling` job into `interrupted` in one statement. A job's plan and section are stored once, when it is added. A row is checked when read: a section that is `null` or passes `isSectionSelector`, known state, stage, kind, error code and limitations, a profile with its plan as `planScan` makes it (the retired `basic` reads as `quick` with the plan `["desktop"]`, and as `custom` otherwise), each capture at a later viewport of the plan than the one before, every viewport of the plan captured in a `completed` job, real ISO times, target and result URLs without credentials, query string or fragment, a result of exactly the scan's fields with a status from 100 to 599 or `null`, and the agreement between them (a finished job has a finish time, a failed one an error, a completed or partial one a result, a partial one its limitations, a started one a start time and a stage, a queued one neither, and times in order); an invalid row raises `StoredJobIntegrityError`.
- **Deletion:** `SqliteSnapshotStore.deleteSnapshot` removes a snapshot, its evidence records and its blueprint in one transaction and returns the digests they referred to; `referencedDigests` (all of them, or those among given digests, in one read) and `countSnapshots` serve reclamation and usage. `SqliteWorkspaceDatabase.eraseProject` removes a project with its references, scope grants, snapshots, evidence records, blueprints and jobs in one immediate transaction, or nothing when the project does not exist.
- **Statements** are prepared once, and values are always bound, never written into SQL.
- **Error messages** never include the database location or stored values.

## Browser sessions

`playwright-core` 1.65.1 is the only browser dependency. It does not download a browser: install Playwright's headless Chromium for that version once, from the repository root, with:

```sh
pnpm --filter @velltric/infrastructure exec playwright-core install chromium --only-shell
```

It goes to Playwright's per-user location (`~/.cache/ms-playwright` on Linux, `%LOCALAPPDATA%\ms-playwright` on Windows). Without it, opening a session fails with `BrowserUnavailableError`, whose message gives this command. Chromium always runs with its sandbox; where the system cannot provide it, opening a session fails with `BrowserUnavailableError` explaining it, and the browser never runs without the sandbox. The daemon never downloads anything.

`PlaywrightBrowser.open` starts, for each session:

- a `NetworkGuard` on `127.0.0.1`, port chosen by the system;
- a headless Chromium process with its sandbox enabled and a temporary profile that Playwright deletes on close, its proxy set to the guard with loopback not exempted, QUIC disabled and WebRTC kept to the proxy;
- one browser context with service workers blocked, shared workers disabled, downloads refused and no permission granted, and one tab; any other page is closed as it opens;
- a request check on every request of the page, its frames and its workers: a request that `gate.covers` refuses is aborted and counted;
- a redirect check: every response is held (Chrome DevTools Protocol `Fetch`, response stage) until a redirect's `Location` is checked with `gate.covers`; one outside the scope is refused before the browser follows it, even inside TLS;
- a WebSocket check: a WebSocket that `gate.covers` refuses is closed before it connects; an allowed one connects from the browser, through the guard.
- a network log (`NetworkLog`), on a DevTools session of its own: the `Network` domain, enabled with no buffer (`maxTotalBufferSize` and `maxResourceBufferSize` 0), so the browser keeps no body for it. From the start of each navigation to its first capture, it keeps, for each request of the tab and its frames, its URL without query or fragment, a longer one cut back to its last `/` within `loggedUrlLength` (4 096) characters so that no path segment is kept in part, or only the scheme of a `data:` or `blob:` URL, the resource type the browser names, its outcome, status, protocol, MIME type and the bytes the browser counted (`encodedDataLength`), at most `blueprintLimits.networkRequests` (5 000), and whether more were made. Every string kept is a copy of its own, which holds none of the longer one the browser sent. The script a dedicated worker starts from is reported sent but never answered on the tab's session, and stays pending. The first read of a navigation ends its log, and every later capture of the navigation reads the same requests; clearing the page drops it. A redirect hop is kept as a finished request of its own with the redirect's status. A request the browser blocked (`ERR_BLOCKED_BY_CLIENT`, or `blockedReason: "inspector"`) is refused, and so is one the guard answered with `x-velltric-blocked` on plain HTTP; with `x-velltric-unreachable` it failed; other failures, refused tunnels included, failed. WebSockets are kept from `webSocketCreated` with their handshake status, URL written with `http` or `https`, and those the WebSocket check refuses, which the browser never opens, are added as refused. Headers, cookies, bodies, addresses and timings are never read into it, and the requests of workers are not reported to the tab's session.
- on `revalidate`, after the guard has closed what the scope no longer allows, the page is cleared when the page itself, a request still in flight or an open WebSocket is no longer covered: inside TLS the guard sees only origins, so a revoked path prefix is enforced here.

`NetworkGuard`:

- decides plain HTTP requests on their full URL (`gate.checkUrl`) and tunnels (`CONNECT`, used for HTTPS and WebSocket) on their host and port (`gate.checkConnection`);
- connects only to the addresses of the decision, tried in order, and never resolves a name; the browser resolves nothing either, since all its traffic goes to the guard;
- answers a refusal with `403` and the `x-velltric-blocked` header carrying the reason, counts it, and records refused tunnels by host and port; answers `502` with the `x-velltric-unreachable` header when no checked address can be reached; removes both headers from upstream answers, so on plain HTTP they can only come from the guard;
- opens one upstream connection per plain request and closes it with the answer;
- records every open upstream connection with the address it goes to; `revalidate` decides each one again and closes those the gate no longer allows or whose address the new decision does not include, with the browser side they carry (a cut answer ends the browser's response too). A request or tunnel still being decided or connected while a revalidation runs is decided again before it is let through;
- refuses plain-request upgrades and closes every connection when the session ends.

A navigation waits for the `load` event, 30 seconds at most. The adapter reports as blocked a main document refused by the request, redirect or WebSocket check, a guard `403` on plain HTTP, or a refused tunnel to the document's own host and port; as failed a guard `502`, a timeout or another network failure; and otherwise the final URL, the status and the redirect chain.

## Captures and evidence

`PlaywrightSession.resize` sets the size the tab renders at (the device scale factor stays 1), within `defaultResizeTimeout` (10 seconds), past which it fails with `NavigationFailedError`; a capture records the size it was taken at. `PlaywrightSession.capture` first reads the network log (`RawCapture.network`; `undefined` when the tab was not navigated or was cleared since), so the requests that forcing the states or taking the screenshot causes are left out; it then opens its own DevTools session and collects, without running code in the page: `DOMSnapshot.captureSnapshot` for the main document (shadow-tree nodes skipped and reported, other frames not included) with the computed styles of `computedStyleProperties` for the kept elements, pseudo-elements excepted, rendered with a non-empty box, in document order (at most one more than the core's limit, so that it can report the truncation), each with its box in page coordinates and the position of its nearest kept ancestor (skipping elements that are not kept, such as those with `display: contents`), and the page's size (the content width and height the DOM snapshot reports, which Chromium never makes smaller than the viewport, or the viewport's when it reports none), the style sheets owned by elements the DOM snapshot kept, through the `CSS` domain (not those of shadow trees, frames, the browser or constructed sheets; deduplicated), in document order by their owner elements, since the browser announces them as they load, each with its owner's `media` attribute, or `not all` when the browser reports the sheet disabled (Chromium announces neither alternate sheets nor sheets disabled by a script), and `Page.captureScreenshot` of the full page, clipped at 16 384 CSS pixels in either direction. Each element also records whether it holds a text node with more than whitespace, and its `class` attribute as the snapshot read it, or an empty string, for the core to filter (no other attribute is passed on). Last, unless the main document has more than `blueprintLimits.accessibilityElements` (50 000) elements, those of shadow trees included (`elementCountOf`), it reads `Accessibility.getFullAXTree` within `accessibilityTimeout` (10 seconds), or within the time the capture has left less `accessibilityMargin` (1 second), skipping it when none is left, and keeps, through `accessibleNodesOf`, the nodes that are not ignored, have a role among the core's `accessibilityRoles` and belong to a kept element, in document order: the role, where the name came from (the first source that gave a value and was not superseded, or `null` when the name is empty or only whitespace), the heading level and the element's name and position among the styled elements. The names themselves are dropped there. When the tree is skipped, fails, times out or gives a reply it cannot read, `RawCapture.accessibility` is `undefined`, and the capture goes on. Then, on a page within the same element bound, `readRunningAnimations` reads the running animations within `runningTimeout` (2 seconds), or within the time the capture has left less `runningMargin` (1 second), skipping them when none is left, and before the states, which change the animations' playback rate: enabling the `Animation` domain makes the browser report every animation it is running, CSS animations, CSS transitions and Web Animations a script started, before it answers, with no wait, no page code run and no event fired. `runningAnimationOf` keeps those on styled elements, joined by backend node identifier, with their kind, duration, delay, iterations (absent when they play for ever), easing, direction, fill and play state; their identifiers and names are dropped there. At most `blueprintLimits.runningAnimations` (2 000) are kept, in the order reported, and the domain is disabled afterwards. When they are skipped, fail or time out, `RawCapture.running` is `undefined`, and the capture goes on. Chromium does not report paused animations or those naming keyframes no sheet declares. Measured on Chromium, reading them takes about 4 milliseconds for 50 animations and 88 milliseconds for about 1 500 on a page of 2 000 elements. Then, on a page within the same element bound, `observeStates` forces the states within `statesTimeout` (10 seconds), or within the time the capture has left less `statesMargin` (1 second), without running code in the page or dispatching an input event: `stateTargetsOf` takes the styled elements the core's `stateTarget` accepts, at most 500 in document order, with `hover` for them and every element above them, `focus`, `focus-visible` and `focus-within` for the focusable ones and `focus-within` above those. It enables the `DOM`, `CSS` and `Animation` domains, sets the animations' playback rate to `animationRate` (100 000), waits `stateSettle` (100 milliseconds) and reads a snapshot with the computed `stateProperties`; then, for each state, it forces the pseudo-classes with `CSS.forcePseudoState`, waits, reads a snapshot, clears them, waits and reads again, that read serving as the next state's read before. `observationOf` compares each state's read with the reads before and after it by backend node identifier: the styled elements whose values differ from those before, when the values after are those before and those before are what the capture read (otherwise an animation or a script changed them meanwhile), and the elements rendered in the state but neither before nor after, outside shadow trees and pseudo-elements apart. The page's own code may react to the styles, through a listener for the end of a transition or an observer; what it changes for good is left out this way. Afterwards, even when a call fails, it clears the forced states, restores the playback rate to 1 and disables the domains; when the states time out, the capture detaches its DevTools session, and Chromium then clears the forced states and the rate. When the states are skipped, fail or time out, `RawCapture.states` is `undefined`, and the capture goes on. A request the forced states make goes through the session's request filter, which aborts one outside the scope. Measured on Chromium with 500 targets, the states take about 1.5 seconds on a page of 8 500 elements, 2 seconds on one of 20 500 and 2.9 seconds on one of 38 500. The browser's pointer rests at the viewport's top left corner, so an element there already matches `:hover` in the default state. Sessions render at 1280 × 800 with a device scale factor of 1. A capture is bounded to 60 seconds (`CaptureTimeoutError`).

With a section, the capture first resolves its selector through the `DOM` domain, which runs no page code (`resolveSection`): `DOM.getDocument` without children, then `DOM.querySelectorAll` from the main document's root, which searches neither frames nor shadow trees and lists matches in document order, then `DOM.describeNode` for the first match's backend node identifier, the domain disabled afterwards. A selector the browser refuses (`DOM Error while querying`) raises `InvalidSectionError`, and one matching nothing `SectionNotFoundError`; any other failure of the query, such as a page navigating away, is the capture's. The DOM snapshot that follows finds the element by that identifier (`sectionIn`), and its first layout box; an element outside it, not an element, rendered without a non-empty box, or with one wholly outside the page (`onPage`) raises `SectionNotFoundError` too. `subtreeOf` lists the snapshot indices under the element, through each node's parent, and the capture keeps only them: the styled elements, and so the running animations, the elements the accessibility nodes join, the state targets and the elements a state reveals (`observationOf` takes their backend node identifiers as `within`), and the shadow trees it reports. The section's rendered ancestors (`ancestorsOf`) are listed as styled elements in `RawSection.ancestors`, for its context, or `undefined` beyond the styled element bound. `RawCapture.document` stays the whole main document, the core cutting the evidence from it, and `RawCapture.section` holds the element built in it (`domTreeOf`), the number of matches and the box. The style sheets read are those of the whole page, and the page's size is unchanged. `Page.captureScreenshot` is clipped to the box in whole CSS pixels (`clipOf`): left and top rounded down and clamped at zero, right and bottom rounded up, never empty, and within the same 16 384-pixel bound; `captureBeyondViewport` lets it reach a section below the fold. Measured on Chromium, `DOM.querySelectorAll` takes under a millisecond for a few matches; one matching 20 000 elements takes about 1.7 seconds the first time, since the browser sends every match.

`FileArtifactStore` stores content once under `sha256/<two hex digits>/<digest>`: written to a temporary name with mode `0o600` (directories `0o700` on Linux), synced and renamed, and the directory synced on Linux, so a file is absent or complete, and durable, before `publish` resolves. Opening the store removes temporary files an interrupted publication left. `read` refuses a malformed digest and content that no longer matches its digest. `release` removes content whose digest no record refers to any more, unless it was published in the last ten minutes (`releaseGrace`), as this process remembers or as the file's time says: publishing content that already exists marks it as just published, so a capture that is about to record it keeps it. A publication and a release of the same digest are serialized in the process, so neither can interleave with the other. It never fails. `sweep` removes every content no record refers to, whatever its age, skipping what it cannot remove; the daemon runs it at start, before serving. `usage` counts the stored files and bytes, reading every file's size.

`SqliteSnapshotStore` writes a snapshot, its evidence and its blueprint in one transaction; the composite foreign keys keep every evidence record and the blueprint in the snapshot's project, and a snapshot has at most one blueprint. Blueprints of schema version 1 to 8, stored before what later versions add, are read back as they were stored; the `schema_version` column must match the content's. A blueprint of another snapshot or project is refused with `TypeError`, and one over 256 KiB of JSON with `RangeError`. A snapshot records its section, or `NULL` for the whole page. Rows are checked when read (identifiers, a section that is `NULL` or passes `isSectionSelector`, ISO time, known limitations without repetition, media type matching the kind, digest form; a blueprint's content against `parseBlueprint` and against its own columns) and an invalid one raises `StoredSnapshotIntegrityError`. `findLatestBlueprint` orders by the snapshots' capture time and takes only snapshots of the whole page, so that the newest blueprint never describes a part of it; a section's blueprint is read by its snapshot or identifier.

## Tests

- **Contract suites.** `project-store-contract.test-support.ts`, `reference-store-contract.test-support.ts` and `scope-grant-store-contract.test-support.ts` turn the observable statements of the three store contracts into test suites. They run against an in-memory database and a file database.
- **Database tests:**
  - reopening a file database;
  - the creation of version 3;
  - the upgrades from versions 1 and 2 with their data kept, and the same schema as a new database;
  - the refusal of foreign version 1 and version 2 databases;
  - reopening version 3 without modification;
  - the refusal rules;
  - corrupted rows;
  - the role and private-network checks of the database.
- **Captures:** the artifact store (deduplication, concurrent publication, permissions, cleanup of temporary files, refused digests and altered content); the snapshot store (transactions, ordering and limit, project isolation, the composite foreign key, corrupted rows); the DOM snapshot conversion; and, with the real browser, a page carrying every kind of secret the sanitizer removes, a page taller than the screenshot limit, a page that left the scope, and a page with two matching sections, the first below the fold, headings, links, repeated items and a hover style inside and outside it, a selector the browser refuses, one matching nothing, an element not rendered, and a section hidden at one viewport of a scan.
- **Adapter tests:** the URL parser, the identifier sources and the host resolver (`localhost` through the system resolver; failures and timeouts through an injected lookup).
- **Network guard:** raw HTTP and `CONNECT` clients against a site on `127.0.0.1`: allowed and refused requests and tunnels, a name that exists only in the gate's answer (the guard never resolves it), address fallback, unreachable addresses and closing.
- **Browser:** Playwright's Chromium behind `SessionManager`, an in-memory database and a site on `127.0.0.1`, covering subresources, `fetch` and WebSocket outside the scope, redirects to another origin, outside the prefix and to the metadata address, a redirect within the scope, a name pinned to its checked address, a resolution that turns to an always-denied address, revocation, a timeout and two projects kept apart. With a scripted gate, each barrier is tested on its own: the request check with the network allowing everything, the guard on loopback with Playwright's own loopback forcing turned off, redirects of a `fetch`, a frame, a worker and the page held as inside TLS, WebSockets outside the prefix and to a refused origin, a popup closed before it can act, an unreachable address reported as a failure, refusal headers sent by a site ignored, an open WebSocket closed when its origin is revoked, and no shared workers offered to pages. The classification of launch failures (missing browser, unavailable sandbox) is tested on its own. These tests need the browser installed.
- **Clean-up.** File databases live in a temporary directory per test. Every connection a test opens, including opens expected to fail, is registered and closed in `afterEach`, before the directory is removed.

## Provisional choices

| Choice                                                                             | Pending decision                   |
| ---------------------------------------------------------------------------------- | ---------------------------------- |
| Default rollback journal; no WAL mode, busy timeout left at the driver default     | Database topology (ADR-008)        |
| Schema versions handled inline (one upgrade step); no migration framework          | Data model evolution (ADR-009)     |
| Infrastructure failures of the driver itself are thrown as the driver reports them | Error mapping (ADR-016)            |
| Package name `@velltric/infrastructure`, private and unpublished                   | Package publishing names (ADR-015) |

## Limitations

- No test fails if the schema preparation is moved out of its transaction. Atomicity rests on the code structure and on a test showing that SQLite rolls back the schema and its version together.
- The database is not designed for several processes writing the same file at once.
- A foreign database at schema version 8 with tables of the same names is not detected: it is used as its own. At versions 1 to 7, only the exact Velltric schema is upgraded.
- The host resolver cannot cancel a slow system lookup; after the timeout its answer is ignored.
- Revocation applies to open sessions only when the daemon revokes through its route, which every client uses. A connection is also closed when the host's new resolution no longer includes its address, so a host whose DNS rotates among addresses may lose a connection the scope still allows when another grant of the project is revoked.
- The Chromium sandbox must be available. On Linux distributions that restrict unprivileged user namespaces through AppArmor, such as Ubuntu 23.10 and later, sessions cannot open until Chromium may use them: install an AppArmor profile that allows it for Playwright's Chromium, or set `kernel.apparmor_restrict_unprivileged_userns=0` (which is what CI does on its disposable runner).
- Only Linux has been exercised locally. Windows is validated by CI.
- Artifacts are removed only when the person deletes their snapshot or project, and content published in the last ten minutes waits for the next start. Frames other than the main document, shadow trees and canvas content are not captured.
