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

## Consequences

Balances integrity and evolution; schema and revision handling required.

## Outstanding work

Identifier formats of entities other than projects, physical schema beyond projects, and category contracts pending.
