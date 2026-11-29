# ADR-013 — Cross-platform compatibility

## Context

Native Linux and Windows support is a product requirement.

## Decision or proposed direction

Use cross-platform runtime and platform adapters where needed; CI on both; Docker optional, no mandatory WSL.

Decided for browser sessions (VLT-FND-011): CI installs the same headless Chromium on Linux and Windows in a workflow step, cached by the pinned Playwright version, and runs the browser tests on both systems.

## Consequences

Prevents platform-specific assumptions; requires native integration tests.

## Outstanding work

Windows minimum version, Linux distributions, packaging, privilege requirements and Docker interactive flows pending.
