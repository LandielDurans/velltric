# ADR-015 — Strategic monorepo

## Context

Separate applications from core and infrastructure without one package per engine.

## Decision or proposed direction

pnpm workspaces; apps daemon/CLI/MCP/TUI/Web; packages core/contracts/infrastructure/client. English project language.

Decided for contracts and clients:

- `packages/contracts` holds the wire schemas of the HTTP API and the schema of `daemon.json`. It depends only on Zod and runs in browsers and Node.js.
- `packages/client` has a browser-compatible entry point, `VelltricClient`, built on `fetch`, and a Node-only entry point, `@velltric/client/node`, that resolves the data directory and reads `daemon.json` to find the local daemon. The daemon imports the data directory rules from that entry point, so they exist once.
- `apps/cli` provides the `velltric` command on top of the client.

## Consequences

Explicit boundaries without premature package proliferation.

## Outstanding work

Package publishing names and detailed engineering conventions remain provisional.
