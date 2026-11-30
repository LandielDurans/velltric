# Architecture overview

## Runtime

A modular monolith with hexagonal boundaries. A local daemon owns the application state and coordinates jobs. Clients share a loopback HTTP API; the MCP adapter exposes STDIO externally. The daemon starts explicitly or on demand and remains independent of client connections. The Web UI is activated only when requested; HTTP API availability does not imply Web UI availability. Interactive `velltric` without arguments presents CLI, TUI and Web choices; explicit commands and MCP do not display the menu.

```mermaid
flowchart TD
  A[External coding agent] -->|MCP STDIO| M[MCP adapter]
  M --> H[Local HTTP API]
  C[CLI] --> H
  T[TUI] --> H
  W[On-demand Web UI] --> H
  H --> D[Daemon composition root]
  D --> K[Application and domain modules]
  D --> I[Infrastructure adapters]
  I -->|implements core ports| K
  I --> S[(SQLite)]
  I --> F[Artifact store]
  I --> B[Browser runtime]
```

## Logical modules (ADR-002)

| Module         | Owns                                                   |
| -------------- | ------------------------------------------------------ |
| Workspace      | Projects, references and authorized scope              |
| Capture        | Sessions, snapshots and captured evidence              |
| Analysis       | Extraction results, analysis profiles and coverage     |
| Knowledge      | Normalized facts, relationships, retrieval and indexes |
| Blueprint      | Derived blueprint documents and export                 |
| Composition    | Reference selections, precedence and conflicts         |
| Reconstruction | User requirements, desired specification and target    |
| Verification   | Scenarios, criteria, reports and divergences           |

In the Foundation, the basic reference blueprint derived from one snapshot belongs to Capture (ADR-002).

Jobs, security, diagnostics and configuration are bounded cross-cutting capabilities. The application layer coordinates multi-module workflows. Modules may not mutate another module's private state; public contracts and explicit coordination are required. Avoid circular imports and generic shared services.

## Communication and jobs

Critical operations use explicit calls. Events support notifications and complementary work, not the sole mechanism for critical consistency. Long operations return a job ID; job status is authoritative even if event connections disconnect. Dependency-aware pipelines reuse only valid evidence, run independent steps under resource limits and serialize state-changing browser actions per session. Cancellation and failure must preserve previously valid data.

## Persistence

SQLite is the canonical store for structured information; large or binary artifacts are in local file storage. Use logical identities separately from content identity. Publish validated sanitized files before referencing them in committed database state; recovery must handle orphan files and interrupted operations. Retention is adaptive, not a full capture history. Protect evidence required by active knowledge. Specific database topology, CAS implementation, retention thresholds and backup procedure remain subject to review.

## Knowledge and extensibility

Separate raw sanitized evidence, extracted knowledge, reference blueprint and composite specification. JSON payloads have category-specific schemas and producer metadata. Exports and indexes are derived, not competing sources of truth. Future engines may be integrated through explicit contracts, without a public plugin system or required additional languages.

## Security and platforms

Authorized scope, project and session isolation, authenticated loopback, restrictive browser-origin policies, sanitization before persistence/indexing and untrusted-page handling are fundamental. Detailed threat model and credential implementation remain pending. Linux and Windows support must be verified in CI; Docker is optional.
