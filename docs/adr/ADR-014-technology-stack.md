# ADR-014 — Technology stack

## Context

Shared TypeScript contracts and mature browser/MCP ecosystem fit the product.

## Decision or proposed direction

TypeScript, Node.js LTS, pnpm, Fastify, official MCP SDK, Playwright, SQLite and Zod. React-based TUI/Web UI later.

Decided for browser sessions (VLT-FND-011):

- `playwright-core` is pinned to 1.65.1 in `@velltric/infrastructure` only; the core does not depend on it. No other Playwright package is used.
- The browser is Playwright's headless Chromium build for that version (Chrome for Testing 159), installed by an explicit command the user runs (`pnpm --filter @velltric/infrastructure exec playwright-core install chromium --only-shell`) into Playwright's per-user location. Nothing downloads it automatically: the daemon reports a missing browser with that command. System Chrome and other browsers are not used.

## Consequences

Common language and tools; native dependencies and CPU-bound work require tests.

## Outstanding work

Exact versions including Node.js 26 and MCP SDK major, driver compatibility and later libraries require verification.
