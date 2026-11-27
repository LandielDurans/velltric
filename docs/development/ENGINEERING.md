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

TypeScript strict, Node.js LTS, pnpm, Fastify, official TypeScript MCP SDK, Playwright/Chromium, SQLite, Zod, Commander.js, Pino and Vitest. React/Ink for TUI and React/Vite for Web UI. `better-sqlite3` is preferred subject to compatibility validation; `node:sqlite` remains an alternative. Specific Node.js 26 LTS and SDK major version compatibility must be confirmed against official supported releases and both operating systems before pinning. Later candidates (Sharp, axe-core, CSS parsers, Transformers.js, ONNX, sqlite-vec, Pixelmatch) are not Foundation dependencies unless explicitly needed.

## Conventions (proposed)

English identifiers, comments, errors, documentation, commit messages and collaboration artifacts. ESM, strict typing, kebab-case file names, camelCase functions and PascalCase types. Prefer explicit contracts and simple code. Avoid cycles, broad shared utilities and accidental public exports. Use GitHub Flow, Conventional Commits and reviewed PRs. No Nx or Turborepo initially.

## Quality

Unit, integration, contract, end-to-end, security and architectural checks. Use controlled reference fixtures, not unpredictable third-party pages. CI on Linux and Windows from Foundation. Native dependency installation, daemon lifecycle and MCP interoperability require actual testing. Do not claim a tested compatibility matrix until checks pass.
