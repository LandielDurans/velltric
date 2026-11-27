# ADR-013 — Cross-platform compatibility

## Context

Native Linux and Windows support is a product requirement.

## Decision or proposed direction

Use cross-platform runtime and platform adapters where needed; CI on both; Docker optional, no mandatory WSL.

## Consequences

Prevents platform-specific assumptions; requires native integration tests.

## Outstanding work

Windows minimum version, Linux distributions, packaging, privilege requirements and Docker interactive flows pending.
