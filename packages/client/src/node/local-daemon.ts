import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { daemonStateSchema } from "@velltric/contracts";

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
 */
export async function connectToLocalDaemon(
  options: { readonly dataDirectory?: string } = {},
): Promise<LocalDaemonConnection> {
  const dataDirectory = resolveDataDirectory({
    option: options.dataDirectory,
    environment: process.env,
    platform: process.platform,
    homeDirectory: homedir(),
    currentDirectory: process.cwd(),
  });

  let text: string;
  try {
    text = await readFile(join(dataDirectory, dataFiles.state), "utf8");
  } catch {
    throw new DaemonNotRunningError(dataDirectory);
  }

  let content: unknown;
  try {
    content = JSON.parse(text);
  } catch {
    throw new DaemonNotRunningError(dataDirectory);
  }

  const state = daemonStateSchema.safeParse(content);
  if (!state.success) {
    throw new DaemonNotRunningError(dataDirectory);
  }

  return {
    client: new VelltricClient({
      baseUrl: `http://127.0.0.1:${String(state.data.port)}/api/v1`,
      token: state.data.token,
    }),
    dataDirectory,
    port: state.data.port,
    instanceId: state.data.instanceId,
  };
}
