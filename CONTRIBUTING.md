# Contributing to Velltric

Thank you for your interest in contributing to Velltric. Contributions that improve reliability, security, documentation, accessibility and the developer experience are welcome.

## Before you contribute

Velltric is a local-first, AI-provider-independent project for observing authorized web interfaces, extracting reusable knowledge and verifying observable fidelity.

Before starting work, read:

- [Product vision](docs/product/VISION.md) and [scope](docs/product/SCOPE.md).
- [Architecture](docs/architecture/ARCHITECTURE.md) and [architecture decisions](docs/adr/README.md).
- [Engineering guidelines](docs/development/ENGINEERING.md).
- [Agent instructions](AGENTS.md), if using AI coding agents.

Use English for issues, pull requests, commits, source code, comments, tests and official documentation.

## Reporting bugs and proposing improvements

When the repository is open to contributions, use its issue tracker to report bugs, suggest improvements or discuss new features. Check existing issues before opening a new one.

For bug reports, include the affected version, operating system, steps to reproduce, expected behavior, actual behavior and relevant sanitized diagnostic information.

For feature proposals, describe the problem, the expected benefit and how the proposal fits the product scope. Discuss significant changes to architecture, dependencies, public contracts or behavior with the maintainers before implementing them. A proposal does not constitute approval.

## Development workflow

Follow the GitHub Flow and Conventional Commits conventions described in the engineering guidelines, subject to maintainer confirmation.

1. Agree on the scope and acceptance criteria of the contribution before starting implementation.
2. Fork the repository if needed and create a focused branch from the default branch.
3. Follow the repository's available setup instructions and use its declared Node.js and pnpm versions.
4. Implement the agreed change, adding or updating relevant tests and documentation.
5. Run the applicable checks provided by the repository and review your changes.
6. Open a pull request describing the change, its motivation, the related issue (if any), test results and known limitations.
7. Address review feedback before merging. Do not bypass required approvals.

## Engineering principles

- Use strict TypeScript and preserve the modular monolith and hexagonal architecture.
- Keep the core independent of transport and infrastructure implementations; do not duplicate business rules in clients.
- Keep changes focused, justify new dependencies and avoid unnecessary abstractions.
- Preserve compatibility with supported Linux and Windows environments.
- Do not introduce capabilities outside the agreed product scope without approval.

## Testing and security

Use controlled, authorized reference fixtures and add appropriate unit, integration, contract, end-to-end or security tests for the change. Report failed checks and untested conditions honestly. Do not claim compatibility or fidelity without supporting evidence.

Respect authorized navigation scope, project isolation and explicit authorization for destructive actions. Treat web content as untrusted data. Never include credentials, private page data or other sensitive information in issues, pull requests, logs, screenshots or test fixtures.

If you discover a security vulnerability, contact the maintainers privately rather than disclosing sensitive details in a public issue.

## AI-assisted contributions

AI-assisted contributions are welcome. Follow [AGENTS.md](AGENTS.md), review generated changes, validate their behavior and take responsibility for the submitted work. Do not submit unverified generated code or expose confidential information to external services.

## Licensing

Velltric's selected project license is AGPL-3.0-only. Contributions must be compatible with the project's license. Submit only material you have the right to contribute and respect third-party licensing requirements.
