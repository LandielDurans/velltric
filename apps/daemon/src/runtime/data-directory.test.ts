import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  DataDirectoryUnavailableError,
  type DataDirectoryInputs,
  resolveDataDirectory,
  UnsupportedPlatformError,
} from "./data-directory.js";

const home = resolve("/home/someone");
const cwd = resolve("/work/current");

function inputs(overrides: Partial<DataDirectoryInputs>): DataDirectoryInputs {
  return {
    option: undefined,
    environment: {},
    platform: "linux",
    homeDirectory: home,
    currentDirectory: cwd,
    ...overrides,
  };
}

describe("resolveDataDirectory", () => {
  it("prefers the --data-dir option over everything else", () => {
    expect(
      resolveDataDirectory(
        inputs({
          option: resolve("/from/option"),
          environment: {
            VELLTRIC_DATA_DIR: resolve("/from/variable"),
            XDG_DATA_HOME: resolve("/xdg"),
          },
        }),
      ),
    ).toBe(resolve("/from/option"));
  });

  it("uses VELLTRIC_DATA_DIR when no option is given", () => {
    expect(
      resolveDataDirectory(
        inputs({
          environment: {
            VELLTRIC_DATA_DIR: resolve("/from/variable"),
            XDG_DATA_HOME: resolve("/xdg"),
          },
        }),
      ),
    ).toBe(resolve("/from/variable"));
  });

  it("resolves relative explicit values against the current directory", () => {
    expect(resolveDataDirectory(inputs({ option: "data" }))).toBe(
      join(cwd, "data"),
    );
    expect(
      resolveDataDirectory(
        inputs({ environment: { VELLTRIC_DATA_DIR: "env-data" } }),
      ),
    ).toBe(join(cwd, "env-data"));
  });

  it("ignores blank explicit values", () => {
    expect(
      resolveDataDirectory(
        inputs({ option: " ", environment: { VELLTRIC_DATA_DIR: "" } }),
      ),
    ).toBe(join(home, ".local", "share", "velltric"));
  });

  it("uses an absolute XDG_DATA_HOME on Linux", () => {
    expect(
      resolveDataDirectory(
        inputs({ environment: { XDG_DATA_HOME: resolve("/xdg") } }),
      ),
    ).toBe(join(resolve("/xdg"), "velltric"));
  });

  it.each([
    ["unset", {}],
    ["relative", { XDG_DATA_HOME: "relative/xdg" }],
  ])(
    "falls back to ~/.local/share/velltric on Linux when XDG_DATA_HOME is %s",
    (_description, environment) => {
      expect(resolveDataDirectory(inputs({ environment }))).toBe(
        join(home, ".local", "share", "velltric"),
      );
    },
  );

  it("uses %LOCALAPPDATA%\\Velltric on Windows", () => {
    const localAppData = resolve("/users/someone/AppData/Local");

    expect(
      resolveDataDirectory(
        inputs({
          platform: "win32",
          environment: { LOCALAPPDATA: localAppData },
        }),
      ),
    ).toBe(join(localAppData, "Velltric"));
  });

  it("asks for an explicit directory on Windows without LOCALAPPDATA", () => {
    expect(() => resolveDataDirectory(inputs({ platform: "win32" }))).toThrow(
      DataDirectoryUnavailableError,
    );
  });

  it("accepts an explicit directory on Windows without LOCALAPPDATA", () => {
    expect(
      resolveDataDirectory(
        inputs({ platform: "win32", option: resolve("/explicit") }),
      ),
    ).toBe(resolve("/explicit"));
  });

  it.each([
    ["without an explicit directory", {}],
    ["with --data-dir", { option: resolve("/explicit") }],
    [
      "with VELLTRIC_DATA_DIR",
      { environment: { VELLTRIC_DATA_DIR: resolve("/explicit") } },
    ],
  ])("refuses other platforms %s", (_description, overrides) => {
    expect(() =>
      resolveDataDirectory(inputs({ platform: "darwin", ...overrides })),
    ).toThrow(UnsupportedPlatformError);
  });
});
