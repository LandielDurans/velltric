# ADR-005 — Local HTTP communication

## Context

MCP, CLI and Web UI require common cross-platform transport.

## Decision or proposed direction

Use authenticated HTTP restricted to loopback; MCP STDIO adapter externally. Do not introduce native IPC or remote MCP initially.

Decided for the local daemon:

- The daemon listens on `127.0.0.1` only, on a port chosen by the operating system.
- It writes `daemon.json` in the data directory with exactly `schemaVersion` (1), `instanceId`, `pid`, `port`, `token`, `startedAt` and `version`. The file is written atomically (temporary file in the same directory, then rename), and only once the server is listening.
- The token is 32 random bytes encoded as base64url, regenerated at every start, and never logged or written anywhere except `daemon.json`.
- On Linux, a data directory created by the daemon has mode `0o700` and `daemon.json` has mode `0o600`. On Windows, no POSIX mode is relied on: protection comes from the user-private default location and its profile ACL. Permissions of an existing directory are never changed.
- Every route except health requires `Authorization: Bearer <token>`, compared in constant time. Missing or wrong credentials answer `401` with `WWW-Authenticate: Bearer`.
- Before authentication, the `Host` header must be exactly `127.0.0.1:<port>` or `localhost:<port>` with the bound port, and any request with an `Origin` header is refused; both answer `403`, health included.

Decided for the MCP adapter:

- `velltric-mcp` is started by an MCP host as a local process and serves one connection over STDIO with the official TypeScript SDK, version 2 (`@modelcontextprotocol/server`).
- It reaches the daemon only through `@velltric/client`, reading `daemon.json` again at every tool call, and never starts the daemon.
- stdout carries only the protocol; the adapter writes one start line to stderr.

## Consequences

Simplifies transport reuse; increases need for origin and local credential protection.

## Outstanding work

Dynamic port discovery, authentication bootstrap, SSE and API contracts pending review.
