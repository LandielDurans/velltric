# ADR-014 — Technology stack

## Context

Shared TypeScript contracts and mature browser/MCP ecosystem fit the product.

## Decision or proposed direction

TypeScript, Node.js LTS, pnpm, Fastify, official MCP SDK, Playwright, SQLite and Zod. React-based TUI/Web UI later.

## Consequences

Common language and tools; native dependencies and CPU-bound work require tests.

## Outstanding work

Exact versions including Node.js 26 and MCP SDK major, driver compatibility and later libraries require verification.
