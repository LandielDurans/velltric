# Engineering guidelines

## Repository layout (target, not required at first commit)

```text
apps/{daemon,cli,mcp,tui,web}/
packages/{core,contracts,infrastructure,client}/
docs/{product,architecture,specifications,adr,planning,development,release}/
tests/{integration,e2e,security,fixtures,benchmarks}/
scripts/
docker/
.github/workflows/
AGENTS.md
```

Use pnpm workspaces. Create a package or folder when a feature requires it, not to fill the target tree. The daemon is the composition root. Core cannot depend on Fastify, Playwright, SQLite drivers or MCP transport types. Infrastructure implements core ports. Public wire contracts are separate from internal domain entities. The browser-compatible client must not import filesystem, process discovery or native credential code; isolate those capabilities in Node-only entry points.

## Technology baseline

TypeScript strict, Node.js LTS, pnpm, Fastify, official TypeScript MCP SDK, Playwright/Chromium, SQLite, Zod, Commander.js, Pino and Vitest. React/Ink for TUI and React/Vite for Web UI. `better-sqlite3` is the SQLite driver (ADR-008); it ships prebuilt binaries for Linux and Windows and needs no install script. Specific Node.js 26 LTS and SDK major version compatibility must be confirmed against official supported releases and both operating systems before pinning. Later candidates (Sharp, axe-core, CSS parsers, Transformers.js, ONNX, sqlite-vec, Pixelmatch) are not Foundation dependencies unless explicitly needed.

## Conventions (proposed)

English identifiers, comments, errors, documentation, commit messages and collaboration artifacts. ESM, strict typing, kebab-case file names, camelCase functions and PascalCase types. Prefer explicit contracts and simple code. Avoid cycles, broad shared utilities and accidental public exports. Use GitHub Flow, Conventional Commits and reviewed PRs. No Nx or Turborepo initially.

## Quality

Unit, integration, contract, end-to-end, security and architectural checks. Use controlled reference fixtures, not unpredictable third-party pages. CI on Linux and Windows from Foundation. Native dependency installation, daemon lifecycle and MCP interoperability require actual testing. Do not claim a tested compatibility matrix until checks pass.

## Toolchain

Versions were checked against the official release information on 2026-11-27 and are pinned exactly.

| Tool                         | Version | Pinned in                                  | Notes                                                                                                  |
| ---------------------------- | ------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Node.js                      | 26.13.1 | `.node-version`, `engines` in package.json | Node.js 26 "Lithium" has been Active LTS since 2026-10-28                                              |
| pnpm                         | 12.23.0 | `packageManager` in package.json           | Supports Node.js 26                                                                                    |
| TypeScript                   | 6.0.3   | `catalog` in pnpm-workspace.yaml           | See below                                                                                              |
| Vitest                       | 5.1.2   | each package's package.json                | Requires Node.js 22.12 or later and Vite 6.4 or later                                                  |
| better-sqlite3               | 13.2.0  | packages/infrastructure/package.json       | SQLite driver; see below                                                                               |
| @types/better-sqlite3        | 9.6.0   | packages/infrastructure/package.json       | Type definitions for the driver, which ships none                                                      |
| @types/node                  | 26.6.11 | infrastructure, client, daemon, cli, mcp   | Node.js typings outside the core and contracts                                                         |
| fastify                      | 5.12.8  | apps/daemon/package.json                   | HTTP server; stable 5.x line supports Node.js 20 to 26                                                 |
| zod                          | 4.6.7   | packages/contracts, apps/daemon, apps/mcp  | Validation of request, response and state file shapes; the MCP adapter defines its tool inputs with it |
| commander                    | 15.1.0  | apps/cli/package.json                      | Command-line parsing; ESM, no dependencies                                                             |
| @modelcontextprotocol/server | 2.4.0   | apps/mcp/package.json                      | Official MCP SDK, version 2; STDIO server                                                              |
| @modelcontextprotocol/client | 2.4.0   | apps/mcp/package.json (dev)                | Official MCP client, used by tests only                                                                |
| ESLint                       | 10.15.0 | package.json                               |                                                                                                        |
| typescript-eslint            | 8.74.0  | package.json                               | Supports TypeScript `>=4.8.4 <6.1.0`                                                                   |
| Prettier                     | 3.10.1  | package.json                               | Default options; reads `.editorconfig`                                                                 |

TypeScript 7.0 is the current release but ships without a programmatic API, and typescript-eslint does not support it. TypeScript 6.0 is therefore used for compilation, type checking and linting so that all three share one compiler. This choice is provisional and should be revisited when lint tooling supports TypeScript 7.

`better-sqlite3` ships prebuilt binaries for Linux and Windows on x64 and arm64 inside its package and has no install script, so pnpm 12 has no build script to approve. It depends on `node-addon-api`. `node:sqlite` was considered and not chosen: the [Node.js 26 documentation](https://nodejs.org/docs/latest-v26.x/api/sqlite.html) marks it as a release candidate, documents no error codes for constraint violations, and lists `DatabaseSync` as a deprecated alias of the renamed `Database` class. `@velltric/core` stays free of Node.js typings; only `packages/infrastructure` uses them.

Only Linux has been exercised locally. Windows is validated by CI only, and the CI matrix does not define the final operating-system support policy (ADR-013).

## Development commands

Install the pinned Node.js and pnpm versions, then run commands from the repository root.

| Command                          | Purpose                                              |
| -------------------------------- | ---------------------------------------------------- |
| `pnpm install --frozen-lockfile` | Install dependencies exactly as locked               |
| `pnpm run format`                | Format files with Prettier                           |
| `pnpm run format:check`          | Verify formatting                                    |
| `pnpm run lint`                  | Lint with ESLint                                     |
| `pnpm run typecheck`             | Type-check every workspace package                   |
| `pnpm run test`                  | Run unit tests                                       |
| `pnpm run build`                 | Compile every workspace package to its `dist` folder |
| `pnpm run check`                 | Run every check above, in the order CI runs them     |

Packages consume `@velltric/core` through its built entry point, so `pnpm run build` must run before `lint`, `typecheck` and `test` in a fresh clone. `pnpm run check` and CI build first.

CI (`.github/workflows/ci.yml`) runs the same checks on Linux and Windows for pull requests and pushes to `main`.
