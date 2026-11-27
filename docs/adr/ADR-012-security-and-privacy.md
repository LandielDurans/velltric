# ADR-012 — Security and privacy

## Context

Authorized observation includes authenticated pages and local resources.

## Decision or proposed direction

Least privilege, scope enforcement, isolated sessions, temporary manual login by default, sanitized storage/indexing, authenticated loopback, untrusted page content and explicit destructive authorization.

## Consequences

Reduces exposure; sanitization is imperfect and needs verification.

## Outstanding work

Formal ratification, credentials, redirect/private destination policy, browser permissions and threat model pending.
