import eslint from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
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
              group: ["@velltric/daemon", "@velltric/daemon/*"],
              message: "Packages must not depend on the daemon application.",
            },
          ],
        },
      ],
    },
  },
  {
    // The daemon is the composition root: it uses packages only through their
    // public entry points.
    files: ["apps/daemon/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@velltric/core/*",
                "@velltric/infrastructure/*",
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
);
