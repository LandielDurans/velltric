import { isAbsolute, join, resolve } from "node:path";

/** File names inside the data directory. They never change once released. */
export const dataFiles = {
  database: "velltric.db",
  state: "daemon.json",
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

/** Raised when no data directory can be resolved on this platform. */
export class UnsupportedPlatformError extends Error {
  constructor() {
    super("The daemon supports Linux and Windows only.");
    this.name = "UnsupportedPlatformError";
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
 * current directory. Other platforms are refused.
 */
export function resolveDataDirectory(inputs: DataDirectoryInputs): string {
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

  if (inputs.platform === "win32") {
    const localAppData = nonEmpty(inputs.environment["LOCALAPPDATA"]);

    if (localAppData !== undefined) {
      return join(localAppData, "Velltric");
    }
  }

  throw new UnsupportedPlatformError();
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value.trim().length === 0 ? undefined : value;
}
