import { isAbsolute, join, resolve } from "node:path";

/** File names inside the data directory. They never change once released. */
export const dataFiles = {
  database: "velltric.db",
  state: "daemon.json",
  adminState: "daemon-admin.json",
  artifacts: "artifacts",
  lock: "daemon.lock",
} as const;

export interface DataDirectoryInputs {
  /** Value of the `--data-dir` option, if given. */
  readonly option: string | undefined;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly platform: string;
  readonly homeDirectory: string;
  readonly currentDirectory: string;
}

/** Raised on a platform other than Linux and Windows (ADR-013). */
export class UnsupportedPlatformError extends Error {
  constructor() {
    super("The daemon supports Linux and Windows only.");
    this.name = "UnsupportedPlatformError";
  }
}

/** Raised on Windows when no data directory is given and LOCALAPPDATA is unset. */
export class DataDirectoryUnavailableError extends Error {
  constructor() {
    super(
      "LOCALAPPDATA is not set; give a data directory with --data-dir or VELLTRIC_DATA_DIR.",
    );
    this.name = "DataDirectoryUnavailableError";
  }
}

/**
 * Resolves the data directory. The first rule that applies wins:
 *
 * 1. The `--data-dir` option.
 * 2. The `VELLTRIC_DATA_DIR` environment variable.
 * 3. On Linux, `$XDG_DATA_HOME/velltric`, or `~/.local/share/velltric` when
 *    `XDG_DATA_HOME` is unset or not absolute.
 * 4. On Windows, `%LOCALAPPDATA%\Velltric`.
 *
 * Relative values of the option or the variable are resolved against the
 * current directory. Other platforms are refused, even with an explicit
 * directory.
 */
export function resolveDataDirectory(inputs: DataDirectoryInputs): string {
  if (inputs.platform !== "linux" && inputs.platform !== "win32") {
    throw new UnsupportedPlatformError();
  }

  const explicit =
    nonEmpty(inputs.option) ??
    nonEmpty(inputs.environment["VELLTRIC_DATA_DIR"]);

  if (explicit !== undefined) {
    return resolve(inputs.currentDirectory, explicit);
  }

  if (inputs.platform === "linux") {
    const xdgDataHome = nonEmpty(inputs.environment["XDG_DATA_HOME"]);

    return xdgDataHome !== undefined && isAbsolute(xdgDataHome)
      ? join(xdgDataHome, "velltric")
      : join(inputs.homeDirectory, ".local", "share", "velltric");
  }

  const localAppData = nonEmpty(inputs.environment["LOCALAPPDATA"]);

  if (localAppData === undefined) {
    throw new DataDirectoryUnavailableError();
  }

  return join(localAppData, "Velltric");
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value.trim().length === 0 ? undefined : value;
}
