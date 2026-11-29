import eslint from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import { builtinModules } from "node:module";

import tseslint from "typescript-eslint";

export default defineConfig(
  // Explicit so linting does not depend on .gitignore contents.
  globalIgnores(["**/node_modules/", "**/dist/", "**/coverage/"]),
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ["**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    // The core must stay independent of transports, infrastructure, UI
    // frameworks and platform APIs (ADR-001, docs/development/ENGINEERING.md).
    files: ["packages/core/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "node:*",
                "fastify",
                "playwright",
                "playwright-core",
                "@playwright/*",
                "better-sqlite3",
                "@modelcontextprotocol/*",
                "react",
                "react-dom",
                "ink",
                "@velltric/infrastructure",
                "@velltric/infrastructure/*",
                "@velltric/daemon",
                "@velltric/daemon/*",
                "@velltric/contracts",
                "@velltric/contracts/*",
                "@velltric/client",
                "@velltric/client/*",
                "@velltric/cli",
                "@velltric/cli/*",
                "@velltric/mcp",
                "@velltric/mcp/*",
              ],
              message:
                "The core package must not depend on transports, infrastructure, UI frameworks or platform APIs.",
            },
          ],
        },
      ],
    },
  },
  {
    // Other packages reach the core only through its public entry point.
    files: ["packages/infrastructure/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@velltric/core/*", "**/core/src", "**/core/src/**"],
              message:
                "Import the core only through its public entry point, @velltric/core.",
            },
            {
              group: [
                "@velltric/daemon",
                "@velltric/daemon/*",
                "@velltric/cli",
                "@velltric/cli/*",
                "@velltric/mcp",
                "@velltric/mcp/*",
              ],
              message: "Packages must not depend on applications.",
            },
          ],
        },
      ],
    },
  },
  {
    // The daemon is the composition root: it uses packages only through their
    // public entry points.
    files: [
      "apps/daemon/src/**/*.ts",
      "apps/cli/src/**/*.ts",
      "apps/mcp/src/**/*.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@velltric/core/*",
                "@velltric/infrastructure/*",
                "@velltric/contracts/*",
                "@velltric/client/*",
                "!@velltric/client/node",
                "**/packages/*/src",
                "**/packages/*/src/**",
              ],
              message:
                "Import packages only through their public entry points.",
            },
          ],
        },
      ],
    },
  },
  {
    // The MCP adapter serves an agent: it must never use the admin credential,
    // which alone may grant or revoke navigation scope. This block repeats the
    // entry-point patterns above, because a later block replaces the rule.
    files: ["apps/mcp/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@velltric/client/node",
              importNames: ["connectToLocalDaemonAsAdmin"],
              message:
                "The MCP adapter must never use the admin credential; only a person's CLI command may grant or revoke scope.",
            },
          ],
          patterns: [
            {
              group: [
                "@velltric/core/*",
                "@velltric/infrastructure/*",
                "@velltric/contracts/*",
                "@velltric/client/*",
                "!@velltric/client/node",
                "**/packages/*/src",
                "**/packages/*/src/**",
              ],
              message:
                "Import packages only through their public entry points.",
            },
          ],
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          property: "adminState",
          message: "The MCP adapter must never read the admin credential.",
        },
        {
          property: "connectToLocalDaemonAsAdmin",
          message: "The MCP adapter must never use the admin credential.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[value=/daemon-admin/]",
          message: "The MCP adapter must never read the admin credential.",
        },
        {
          selector: "TemplateElement[value.raw=/daemon-admin/]",
          message: "The MCP adapter must never read the admin credential.",
        },
        {
          selector: "ImportExpression",
          message: "Dynamic imports could bypass the admin credential guard.",
        },
      ],
    },
  },
  {
    // Contracts and the main client entry run in browsers too: no Node.js
    // APIs, no native code, and no Velltric package other than the contracts.
    files: ["packages/contracts/src/**/*.ts", "packages/client/src/**/*.ts"],
    ignores: ["packages/client/src/node/**", "**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "node:*",
                ...builtinModules,
                "better-sqlite3",
                "@velltric/*",
                "!@velltric/contracts",
                "**/node",
                "**/node/**",
                "**/apps/**",
                "**/packages/*/src",
                "**/packages/*/src/**",
                "**/core/src/**",
                "**/infrastructure/src/**",
                "**/contracts/src/**",
                "**/client/src/**",
                "**/daemon/**",
                "**/cli/**",
                "**/mcp/**",
              ],
              message:
                "Browser-compatible code must not use Node.js APIs, native code, the Node entry of the client or Velltric packages other than the contracts.",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        "process",
        "Buffer",
        "require",
        "__dirname",
        "__filename",
      ],
      "no-restricted-properties": [
        "error",
        { object: "globalThis", property: "process" },
        { object: "globalThis", property: "Buffer" },
        { object: "globalThis", property: "require" },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportExpression",
          message:
            "Dynamic imports are not allowed in browser-compatible code.",
        },
      ],
    },
  },
  {
    // The Node entry of the client uses the contracts only, never applications
    // or adapters.
    files: ["packages/client/src/node/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@velltric/*", "!@velltric/contracts"],
              message: "The client may depend only on the contracts package.",
            },
          ],
        },
      ],
    },
  },
);
