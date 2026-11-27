# ADR-015 — Strategic monorepo

## Context

Separate applications from core and infrastructure without one package per engine.

## Decision or proposed direction

pnpm workspaces; apps daemon/CLI/MCP/TUI/Web; packages core/contracts/infrastructure/client. English project language.

## Consequences

Explicit boundaries without premature package proliferation.

## Outstanding work

Package publishing names and detailed engineering conventions remain provisional.
