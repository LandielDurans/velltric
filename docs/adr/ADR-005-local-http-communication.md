# ADR-005 — Local HTTP communication

## Context

MCP, CLI and Web UI require common cross-platform transport.

## Decision or proposed direction

Use authenticated HTTP restricted to loopback; MCP STDIO adapter externally. Do not introduce native IPC or remote MCP initially.

## Consequences

Simplifies transport reuse; increases need for origin and local credential protection.

## Outstanding work

Dynamic port discovery, authentication bootstrap, SSE and API contracts pending review.
