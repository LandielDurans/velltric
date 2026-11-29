import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import {
  daemonAdminStateSchema,
  type DaemonState,
  daemonStateSchema,
} from "@velltric/contracts";

import { VelltricClient } from "../velltric-client.js";
import { dataFiles, resolveDataDirectory } from "./data-directory.js";

/** No daemon state file was found, or it is not valid. */
export class DaemonNotRunningError extends Error {
  readonly dataDirectory: string;

  constructor(dataDirectory: string) {
    super(
      `No Velltric daemon is running with the data directory ${dataDirectory}.`,
    );
    this.name = "DaemonNotRunningError";
    this.dataDirectory = dataDirectory;
  }
}

/**
 * The admin credential of the running daemon cannot be read: its file is
 * missing, not valid, or written by another daemon instance.
 */
export class AdminCredentialUnavailableError extends Error {
  constructor() {
    super(
      "The admin credential of the running Velltric daemon is not available; restart the daemon and try again.",
    );
    this.name = "AdminCredentialUnavailableError";
  }
}

export interface LocalDaemonConnection {
  readonly client: VelltricClient;
  readonly dataDirectory: string;
  readonly port: number;
  readonly instanceId: string;
}

/**
 * Finds the local daemon through its `daemon.json` and returns a client for
 * it. The data directory follows the same rules as the daemon; `dataDirectory`
 * plays the role of the `--data-dir` option.
 *
 * The client carries the ordinary token: it cannot grant or revoke scope.
 */
export async function connectToLocalDaemon(
  options: { readonly dataDirectory?: string } = {},
): Promise<LocalDaemonConnection> {
  const { dataDirectory, state } = await readLocalState(options);

  return connection(dataDirectory, state, state.token);
}

/**
 * Like `connectToLocalDaemon`, but the client carries the admin token read
 * from `daemon-admin.json`, which alone may grant or revoke navigation scope.
 *
 * Only commands run by a person may call it. The MCP server must never call
 * it; ESLint rejects its use there.
 */
export async function connectToLocalDaemonAsAdmin(
  options: { readonly dataDirectory?: string } = {},
): Promise<LocalDaemonConnection> {
  const { dataDirectory, state } = await readLocalState(options);
  const admin = daemonAdminStateSchema.safeParse(
    await readJson(join(dataDirectory, dataFiles.adminState)),
  );

  if (!admin.success || admin.data.instanceId !== state.instanceId) {
    throw new AdminCredentialUnavailableError();
  }

  return connection(dataDirectory, state, admin.data.adminToken);
}

function connection(
  dataDirectory: string,
  state: DaemonState,
  token: string,
): LocalDaemonConnection {
  return {
    client: new VelltricClient({
      baseUrl: `http://127.0.0.1:${String(state.port)}/api/v1`,
      token,
    }),
    dataDirectory,
    port: state.port,
    instanceId: state.instanceId,
  };
}

async function readLocalState(options: {
  readonly dataDirectory?: string;
}): Promise<{ dataDirectory: string; state: DaemonState }> {
  const dataDirectory = resolveDataDirectory({
    option: options.dataDirectory,
    environment: process.env,
    platform: process.platform,
    homeDirectory: homedir(),
    currentDirectory: process.cwd(),
  });

  const state = daemonStateSchema.safeParse(
    await readJson(join(dataDirectory, dataFiles.state)),
  );
  if (!state.success) {
    throw new DaemonNotRunningError(dataDirectory);
  }

  return { dataDirectory, state: state.data };
}

/** The parsed content of a JSON file, or `undefined` when it cannot be read. */
async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch {
    return undefined;
  }
}
