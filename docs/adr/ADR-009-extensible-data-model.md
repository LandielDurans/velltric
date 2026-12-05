# ADR-009 — Extensible data model

## Context

Future advanced engines should not require pervasive schema redesign.

## Decision or proposed direction

Use relational core and category-specific validated versioned JSON extensions. Separate evidence, knowledge and derived representations.

Decided for identifiers:

- A project identifier is a UUID version 7 (RFC 9562).
- The core never generates identifiers. It obtains them through a port. The generator is implemented outside the core (ADR-008).
- `ProjectId` accepts only the canonical lowercase textual form of a UUID v7. Any other value is rejected, including uppercase forms and other UUID versions. Values are not normalized.

The identifier format of entities other than projects remains undecided.

Decided for references:

- A reference identifier follows the same rules as a project identifier: a canonical lowercase UUID version 7, supplied through a port.
- A reference has the role `primary` or `complementary`; a project has at most one primary reference.
- A reference URL is absolute `http` or `https`, with a host, no user name or password, no query string and no fragment, at most 2048 characters, stored in normalized form. A URL is a mutable attribute, never an identity.
- The core does not parse URL text: a `UrlParser` port splits it into parts, and the domain applies the rules to them. The infrastructure uses the WHATWG URL parser, so normalization also includes its rewriting: punycode hosts, normalized IPv4 forms, resolved dot segments, backslashes as slashes, removed tabs and newlines, and percent-encoded non-ASCII paths. A trailing dot in a host is kept, so `example.com.` and `example.com` are different URLs; authorized scope (ADR-012) must take this into account.
- Registering a reference grants no scope and never contacts the URL.

Decided for snapshots and evidence (VLT-FND-012):

- Snapshot and evidence identifiers follow the project identifier rules: canonical lowercase UUID version 7, supplied through a port.
- A snapshot belongs to a project and records its page URL (without credentials, query string or fragment), viewport, capture time (ISO 8601, UTC), completeness and a list of known limitations. An evidence record belongs to one snapshot and its project, has a kind (`screenshot`, `dom` or `css`) with a fixed media type, a byte size and the SHA-256 of its content, which is its storage identity. Many records may refer to identical content.

Decided for blueprints (VLT-FND-013):

- A blueprint identifier follows the project identifier rules, supplied through a port.
- A reference blueprint (`kind: "reference"`, `schemaVersion: 1`, `revision: 1`) is derived once from one snapshot, in the same capture call, and never rewritten; a snapshot has at most one. It is plain JSON with exactly the fields of its schema version, validated when written and when read; a consumer rejects any other version rather than guessing.
- It holds the target (page URL, title, language, viewport, capture time, default state); the structure of the main document (headings, landmark elements and roles, links by origin with at most 100 same-origin paths, images and those without `alt`, forms by field type and buttons, never field names or values); the most used computed colors, font families, sizes and weights of rendered elements, with the computed values of `body` and the first `h1`, link and button; its coverage (one page, one desktop viewport, the default state) and what it does not cover; limitations; and provenance (the snapshot, every evidence identifier with its SHA-256, the producer's name and version, the derivation time). Every list is bounded.
- Its reference is the project's registered reference on the page's origin whose path is the longest prefix of the page's path at a segment boundary, or none.
- Snapshots captured before this decision have no blueprint, and blueprints are not re-derived.

Decided for responsive viewports (VLT-ANL-001):

- Each viewport of a scan yields its own snapshot and blueprint; a blueprint still describes one page at one viewport, and its coverage names that viewport. A snapshot taken at `mobile` or `tablet` records the limitation `device_not_emulated`. Combining viewports is the composite blueprint of a later increment.
- A job's result is `{ captures }`: one capture for each viewport that stored a snapshot, in order, with its viewport, final URL, status, blocked requests and origins, snapshot and blueprint. A result stored before reads as one `desktop` capture; no migration is needed, since results are stored as JSON. The job records no list of the viewports it was asked for: a failed or cancelled one shows through `viewport_failed` or `viewport_cancelled`.

Decided for analysis profiles (VLT-ANL-002):

- A viewport is written as its name, or as its size `WIDTHxHEIGHT` when it has no name, in a job's plan, a capture's `viewport` and a blueprint query. A blueprint at a size keeps describing one page at one viewport; the Markdown title gives its size without a name.
- `device_not_emulated` is recorded for every snapshot narrower than the desktop width, 1280 pixels, named or not.
- A job records its plan: the viewports to observe, in order. A capture's viewport belongs to the plan, so a `partial` job shows which viewports have no capture.

## Consequences

Balances integrity and evolution; schema and revision handling required.

## Outstanding work

Identifier formats of entities other than projects, physical schema beyond projects, and category contracts pending.
