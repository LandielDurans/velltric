#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { connectToLocalDaemon } from "@velltric/client/node";

import { createVelltricMcpServer } from "./server.js";

function readVersion(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );

  return typeof manifest === "object" &&
    manifest !== null &&
    "version" in manifest &&
    typeof manifest.version === "string"
    ? manifest.version
    : "unknown";
}

/** Path of the daemon entry point next to this adapter in the workspace. */
const daemonEntryPoint = fileURLToPath(
  new URL("../../daemon/dist/main.js", import.meta.url),
);

function startHint(dataDirectory: string | undefined): string {
  const dataOption =
    dataDirectory === undefined ? "" : ` --data-dir "${dataDirectory}"`;
  return `Start it with: node "${daemonEntryPoint}"${dataOption}`;
}

let dataDirectory: string | undefined;
try {
  const { values } = parseArgs({
    options: { "data-dir": { type: "string" } },
    strict: true,
    allowPositionals: false,
  });
  dataDirectory = values["data-dir"];
} catch {
  process.stderr.write("Usage: velltric-mcp [--data-dir <path>]\n");
  process.exit(2);
}

const version = readVersion();

// stdout carries the protocol only; every message for humans goes to stderr.
serveStdio(
  () =>
    createVelltricMcpServer({
      version,
      startHint,
      connect: () =>
        connectToLocalDaemon(
          dataDirectory === undefined ? {} : { dataDirectory },
        ),
    }),
  {
    onerror: () => {
      process.stderr.write(
        "Velltric MCP adapter: a protocol error occurred.\n",
      );
      process.exitCode = 1;
    },
  },
);

process.stderr.write(`Velltric MCP adapter ${version} serving on stdio.\n`);
