import {
  DaemonUnreachableError,
  VelltricApiError,
  type VelltricClient,
} from "@velltric/client";
import {
  connectToLocalDaemon,
  DaemonNotRunningError,
  type LocalDaemonConnection,
} from "@velltric/client/node";
import { fileURLToPath } from "node:url";

import { Command, CommanderError } from "commander";

import { exitCodes } from "./exit-codes.js";
import {
  type Output,
  projectLine,
  referenceLine,
  statusLine,
} from "./output.js";

interface GlobalOptions {
  readonly dataDir?: string;
  readonly json?: boolean;
}

/**
 * Runs the `velltric` command with the given arguments (without the node
 * executable and script path) and returns its exit code.
 */
export async function runCli(
  argv: readonly string[],
  output: Output,
  connect: (options: {
    dataDirectory?: string;
  }) => Promise<LocalDaemonConnection> = connectToLocalDaemon,
): Promise<number> {
  let exitCode: number = exitCodes.success;

  const program = new Command("velltric")
    .description("Manage Velltric through the local daemon.")
    .option("--data-dir <path>", "data directory of the daemon")
    .option("--json", "print the API response as JSON")
    .exitOverride()
    .configureOutput({
      writeOut: (text) => {
        output.out(text.trimEnd());
      },
      writeErr: (text) => {
        output.error(text.trimEnd());
      },
    });

  const withDaemon =
    (
      action: (
        connection: LocalDaemonConnection,
        options: GlobalOptions,
        args: readonly string[],
      ) => Promise<void>,
    ) =>
    async (...commandArgs: unknown[]): Promise<void> => {
      const options = program.opts<GlobalOptions>();
      const args = commandArgs.filter(
        (value): value is string => typeof value === "string",
      );
      let dataDirectory = options.dataDir;
      exitCode = await runAction(
        output,
        // Resolved lazily: the connection knows the final data directory.
        () => dataDirectory,
        async () => {
          const connection = await connect(
            options.dataDir === undefined
              ? {}
              : { dataDirectory: options.dataDir },
          );
          dataDirectory = connection.dataDirectory;
          await action(connection, options, args);
        },
      );
    };

  const print = (
    options: GlobalOptions,
    body: unknown,
    human: () => void,
  ): void => {
    if (options.json === true) {
      output.out(JSON.stringify(body));
    } else {
      human();
    }
  };

  program
    .command("status")
    .description("show whether the daemon is running")
    .action(
      withDaemon(async ({ client, port }, options) => {
        const health = await client.health();
        print(options, health, () => {
          output.out(statusLine(health, port));
        });
      }),
    );

  const project = program.command("project").description("manage projects");

  project
    .command("create")
    .argument("<name>", "display name of the project")
    .description("create a project")
    .action(
      withDaemon(async ({ client }, options, [name = ""]) => {
        const created = await client.createProject(name);
        print(options, created, () => {
          output.out(`Created project ${projectLine(created)}`);
        });
      }),
    );

  project
    .command("list")
    .description("list projects")
    .action(
      withDaemon(async ({ client }, options) => {
        const listed = await client.listProjects();
        print(options, listed, () => {
          if (listed.projects.length === 0) {
            output.out("No projects.");
          }
          for (const item of listed.projects) {
            output.out(projectLine(item));
          }
        });
      }),
    );

  project
    .command("get")
    .argument("<id>", "project identifier")
    .description("show a project")
    .action(
      withDaemon(async ({ client }, options, [id = ""]) => {
        const found = await client.getProject(id);
        print(options, found, () => {
          output.out(projectLine(found));
        });
      }),
    );

  const reference = program
    .command("reference")
    .description("manage the references of a project (they grant no scope)");

  const addReferenceCommand = reference
    .command("add")
    .argument("<projectId>", "project identifier")
    .argument(
      "<url>",
      "entry URL: absolute http or https, no credentials, query or fragment",
    )
    .option(
      "--primary",
      "register the primary reference instead of a complementary one",
    )
    .description(
      "register a reference; it grants no scope and is not contacted",
    );

  addReferenceCommand.action(
    withDaemon(async ({ client }, options, [projectId = "", url = ""]) => {
      const role =
        addReferenceCommand.opts<{ primary?: boolean }>().primary === true
          ? "primary"
          : "complementary";
      const added = await client.addReference(projectId, { url, role });
      print(options, added, () => {
        output.out(`Added ${referenceLine(added)}`);
      });
    }),
  );

  reference
    .command("list")
    .argument("<projectId>", "project identifier")
    .description("list the references of a project")
    .action(
      withDaemon(async ({ client }, options, [projectId = ""]) => {
        const listed = await client.listReferences(projectId);
        print(options, listed, () => {
          if (listed.references.length === 0) {
            output.out("No references.");
          }
          for (const item of listed.references) {
            output.out(referenceLine(item));
          }
        });
      }),
    );

  try {
    await program.parseAsync([...argv], { from: "user" });
  } catch (error) {
    if (error instanceof CommanderError) {
      // Commander reports help it shows on request with exit code 0, and help
      // it shows because a command is missing with a non-zero exit code.
      return error.exitCode === 0 ? exitCodes.success : exitCodes.usage;
    }

    throw error;
  }

  return exitCode;
}

/** Path of the daemon entry point next to this CLI in the workspace. */
const daemonEntryPoint = fileURLToPath(
  new URL("../../daemon/dist/main.js", import.meta.url),
);

function startHint(dataDirectory: string | undefined): string {
  const dataOption =
    dataDirectory === undefined ? "" : ` --data-dir "${dataDirectory}"`;
  return `Start it with: node "${daemonEntryPoint}"${dataOption}`;
}

async function runAction(
  output: Output,
  dataDirectory: () => string | undefined,
  action: () => Promise<void>,
): Promise<number> {
  try {
    await action();
    return exitCodes.success;
  } catch (error) {
    if (error instanceof DaemonNotRunningError) {
      output.error(`${error.message} ${startHint(error.dataDirectory)}`);
      return exitCodes.daemonUnavailable;
    }

    if (error instanceof DaemonUnreachableError) {
      output.error(
        `The Velltric daemon recorded in the data directory is not reachable; it may have stopped. ${startHint(dataDirectory())}`,
      );
      return exitCodes.daemonUnavailable;
    }

    if (error instanceof VelltricApiError) {
      output.error(`${error.message} (${error.code})`);
      return exitCodes.apiError;
    }

    output.error(
      error instanceof Error ? error.message : "The command failed.",
    );
    return exitCodes.failure;
  }
}

export type { VelltricClient };
