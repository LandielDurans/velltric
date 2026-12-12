import {
  DaemonUnreachableError,
  VelltricApiError,
  type VelltricClient,
} from "@velltric/client";
import {
  connectToLocalDaemon,
  connectToLocalDaemonAsAdmin,
  DaemonNotRunningError,
  type LocalDaemonConnection,
} from "@velltric/client/node";
import {
  type JobBody,
  scanProfile,
  type ScanProfileBody,
  viewportLabel,
  type ViewportLabelBody,
} from "@velltric/contracts";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  Command,
  CommanderError,
  InvalidArgumentError,
  Option,
} from "commander";

import { exitCodes } from "./exit-codes.js";
import { JobWatch } from "./job-watch.js";
import {
  type Output,
  projectLine,
  referenceLine,
  scopeDecisionLine,
  scopeGrantLine,
  navigationLine,
  sessionLine,
  snapshotLine,
  snapshotLines,
  jobLine,
  jobLines,
  serviceStatusLines,
  terminalJson,
  terminalText,
} from "./output.js";
import { processTerminal, type Terminal } from "./terminal.js";

type Connect = (options: {
  dataDirectory?: string;
}) => Promise<LocalDaemonConnection>;

/** What only a person at a terminal may use, and timing; replaced in tests. */
export interface PersonalAccess {
  /** Connects with the admin token, which may grant or revoke scope. */
  readonly connectAsAdmin?: Connect;
  readonly terminal?: Terminal;
  /** Waits between two readings of a job. */
  readonly pause?: (milliseconds: number) => Promise<void>;
  /** How long `scan --wait` waits for an event before reading the job. */
  readonly quiet?: number;
}

/**
 * How often `scan --wait` reads its job without events, and for how long at
 * most: enough for a full queue on one session, 21 jobs of 120 seconds
 * each. While events arrive, the job is still read when none came for
 * `quiet` milliseconds, so the result never depends on them.
 */
const jobPolling = {
  interval: 500,
  limit: 60 * 60 * 1000,
  quiet: 10_000,
} as const;

const unfinishedStates: readonly string[] = ["queued", "running", "cancelling"];

/** The help of `--section`, shared by `capture` and `scan`. */
const sectionHelp =
  "observe only the first element this CSS selector matches in the page, up to 300 characters; its blueprint keeps page coordinates";

/**
 * Waits until a job ends or the limit passes: by its events while the
 * stream works, by reading the job every interval otherwise.
 */
async function waitForJob(
  client: VelltricClient,
  submitted: JobBody,
  watch: JobWatch | undefined,
  pause: (milliseconds: number) => Promise<void>,
  quiet: number,
): Promise<JobBody> {
  let job = submitted;
  const started = Date.now();
  const left = () => jobPolling.limit - (Date.now() - started);
  while (unfinishedStates.includes(job.state) && left() >= 0) {
    if (watch?.working === true) {
      const version = watch.version;
      const seen = watch.take(job.id);
      if (seen !== undefined) {
        job = seen;
        continue;
      }
      if (!(await watch.changed(version, Math.min(quiet, left())))) {
        job = await client.getJob(job.id);
      }
    } else {
      await pause(jobPolling.interval);
      job = await client.getJob(job.id);
    }
  }
  return job;
}

/**
 * One viewport, a name or a size, as an option gives it; a usage error when
 * it is neither. Which sizes exist, the daemon decides.
 */
function parseViewport(value: string): ViewportLabelBody {
  const parsed = viewportLabel.safeParse(value.trim());
  if (!parsed.success) {
    throw new InvalidArgumentError(
      "Use mobile, tablet, desktop or a size such as 1440x900.",
    );
  }
  return parsed.data;
}

/** A comma-separated list of viewports. */
function parseViewports(value: string): ViewportLabelBody[] {
  return value.split(",").map(parseViewport);
}

/** A job that `scan --wait` followed ended without its result. */
class JobUnsuccessfulError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JobUnsuccessfulError";
  }
}

/** A person did not confirm, or could not confirm, a scope change. */
class NotConfirmedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotConfirmedError";
  }
}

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
  connect: Connect = connectToLocalDaemon,
  personal: PersonalAccess = {},
): Promise<number> {
  let exitCode: number = exitCodes.success;
  const connectAsAdmin = personal.connectAsAdmin ?? connectToLocalDaemonAsAdmin;
  const terminal = personal.terminal ?? processTerminal;
  const pause =
    personal.pause ??
    ((milliseconds: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));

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
      connector: Connect = connect,
      // Runs before connecting; a confirmation happens here.
      before: (args: readonly string[]) => Promise<void> = () =>
        Promise.resolve(),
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
          await before(args);
          const connection = await connector(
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
      output.out(terminalJson(body));
    } else {
      human();
    }
  };

  program
    .command("status")
    .description(
      "show whether the daemon is running, what it can do and its limits",
    )
    .action(
      withDaemon(async ({ client, port }, options) => {
        const status = await client.serviceStatus();
        print(options, status, () => {
          for (const line of serviceStatusLines(status, port)) {
            output.out(line);
          }
        });
      }),
    );

  const project = program.command("project").description("manage projects");

  project
    .command("delete")
    .argument("<projectId>", "project identifier")
    .description(
      "delete a project and everything stored for it; asks you to type its name to confirm",
    )
    .action(
      withDaemon(
        async ({ client }, options, [projectId = ""]) => {
          const found = await client.getProject(projectId);
          const [references, grants, snapshots, jobs] = await Promise.all([
            client.listReferences(found.id),
            client.listScopeGrants(found.id),
            client.listSnapshots(found.id),
            client.listJobs(found.id),
          ]);
          const atLeast = (count: number, limit: number) =>
            count >= limit ? `${String(count)} or more` : String(count);
          await confirm(
            [
              `The project ${found.name} (${found.id}) will be deleted, with:`,
              `  ${String(references.references.length)} references`,
              `  ${String(grants.grants.length)} scope grants`,
              `  ${atLeast(snapshots.snapshots.length, 100)} snapshots, with their evidence and blueprints`,
              `  ${atLeast(jobs.jobs.length, 100)} jobs`,
              "This cannot be undone.",
            ],
            "Type the project name to confirm: ",
            // Compared as the answer is, with surrounding brackets dropped.
            withoutBrackets(found.name.toLowerCase()),
            "Deleting",
          );
          await client.deleteProject(found.id);
          if (options.json !== true) {
            output.out(`Deleted project ${found.id}.`);
          }
        },
        (options) => connectAsAdmin(options),
      ),
    );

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

  /**
   * Asks the person at the terminal to type `expected` back. Scope changes and
   * deletions are refused without an interactive terminal; there is no option
   * to skip this.
   */
  const confirm = async (
    summary: readonly string[],
    prompt: string,
    expected: string,
    change = "Granting or revoking navigation scope",
  ): Promise<void> => {
    if (!terminal.interactive) {
      throw new NotConfirmedError(
        `${change} needs a person at an interactive terminal; nothing was changed.`,
      );
    }

    for (const line of summary) {
      output.error(line);
    }

    let answer: string;
    try {
      answer = await terminal.ask(prompt);
    } catch {
      // Ctrl+C or Ctrl+D at the prompt.
      throw new NotConfirmedError("Not confirmed; nothing was changed.");
    }

    if (withoutBrackets(answer.trim().toLowerCase()) !== expected) {
      throw new NotConfirmedError("Not confirmed; nothing was changed.");
    }
  };

  const scope = program
    .command("scope")
    .description("manage where Velltric may navigate within a project");

  const grantCommand = scope
    .command("grant")
    .argument("<projectId>", "project identifier")
    .argument(
      "<origin>",
      "exact origin, such as https://app.example.com; no wildcards",
    )
    .option(
      "--path-prefix <prefix>",
      "allow only this path and the paths below it",
    )
    .option(
      "--allow-private-network",
      "allow loopback and private network destinations",
    )
    .description(
      "grant navigation scope; asks you to type the host name to confirm",
    );

  grantCommand.action(
    withDaemon(
      async ({ client }, options, [projectId = "", origin = ""]) => {
        const flags = grantCommand.opts<{
          pathPrefix?: string;
          allowPrivateNetwork?: boolean;
        }>();
        const granted = await client.grantScope(projectId, {
          origin,
          ...(flags.pathPrefix === undefined
            ? {}
            : { pathPrefix: flags.pathPrefix }),
          allowPrivateNetwork: flags.allowPrivateNetwork === true,
        });
        print(options, granted, () => {
          output.out(`Granted ${scopeGrantLine(granted)}`);
        });
      },
      (options) => connectAsAdmin(options),
      async ([projectId = "", origin = ""]) => {
        const flags = grantCommand.opts<{
          pathPrefix?: string;
          allowPrivateNetwork?: boolean;
        }>();
        // Only the scheme, host and port are shown, never credentials, a
        // path or a query string; the daemon applies the full origin rules.
        const url = parsedUrl(origin);
        if (url === undefined || url.hostname === "") {
          throw new NotConfirmedError(
            "The origin is not a URL with a host; nothing was changed.",
          );
        }
        await confirm(
          [
            `Velltric will be allowed to navigate, in project ${projectId}:`,
            `  origin: ${url.origin}`,
            `  paths: ${flags.pathPrefix ?? "/"} and below`,
            `  private network: ${flags.allowPrivateNetwork === true ? "allowed" : "not allowed"}`,
          ],
          `Type the host name (${url.hostname}) to confirm: `,
          withoutBrackets(url.hostname),
        );
      },
    ),
  );

  scope
    .command("list")
    .argument("<projectId>", "project identifier")
    .description("list the scope grants of a project")
    .action(
      withDaemon(async ({ client }, options, [projectId = ""]) => {
        const listed = await client.listScopeGrants(projectId);
        print(options, listed, () => {
          if (listed.grants.length === 0) {
            output.out("No scope grants.");
          }
          for (const item of listed.grants) {
            output.out(scopeGrantLine(item));
          }
        });
      }),
    );

  scope
    .command("revoke")
    .argument("<projectId>", "project identifier")
    .argument("<grantId>", "identifier of the grant")
    .description(
      "revoke a scope grant; asks you to type the grant identifier to confirm",
    )
    .action(
      withDaemon(
        async ({ client }, options, [projectId = "", grantId = ""]) => {
          await client.revokeScopeGrant(projectId, grantId);
          if (options.json !== true) {
            output.out(`Revoked ${grantId}.`);
          }
        },
        (options) => connectAsAdmin(options),
        async ([projectId = "", grantId = ""]) => {
          await confirm(
            [`The grant ${grantId} of project ${projectId} will be revoked.`],
            "Type the grant identifier to confirm: ",
            grantId.toLowerCase(),
          );
        },
      ),
    );

  scope
    .command("check")
    .argument("<projectId>", "project identifier")
    .argument("<url>", "URL to check")
    .description("show whether navigating to a URL is within the scope")
    .action(
      withDaemon(async ({ client }, options, [projectId = "", url = ""]) => {
        const decision = await client.checkScope(projectId, url);
        print(options, decision, () => {
          output.out(scopeDecisionLine(decision));
        });
      }),
    );

  const session = program
    .command("session")
    .description("open isolated browser sessions and navigate within scope");

  session
    .command("open")
    .argument("<projectId>", "project identifier")
    .description("open a headless browser session for a project")
    .action(
      withDaemon(async ({ client }, options, [projectId = ""]) => {
        const opened = await client.openSession(projectId);
        print(options, opened, () => {
          output.out(`Opened session ${sessionLine(opened)}`);
        });
      }),
    );

  session
    .command("list")
    .argument("<projectId>", "project identifier")
    .description("list the open sessions of a project")
    .action(
      withDaemon(async ({ client }, options, [projectId = ""]) => {
        const listed = await client.listSessions(projectId);
        print(options, listed, () => {
          if (listed.sessions.length === 0) {
            output.out("No open sessions.");
          }
          for (const item of listed.sessions) {
            output.out(sessionLine(item));
          }
        });
      }),
    );

  session
    .command("close")
    .argument("<sessionId>", "session identifier")
    .description("close a session and its browser")
    .action(
      withDaemon(async ({ client }, options, [sessionId = ""]) => {
        await client.closeSession(sessionId);
        if (options.json !== true) {
          output.out(`Closed session ${sessionId}.`);
        }
      }),
    );

  session
    .command("navigate")
    .argument("<sessionId>", "session identifier")
    .argument("<url>", "URL to load; it must be within the granted scope")
    .description("load a URL in a session; only the granted scope is reached")
    .action(
      withDaemon(async ({ client }, options, [sessionId = "", url = ""]) => {
        const navigation = await client.navigate(sessionId, url);
        print(options, navigation, () => {
          output.out(navigationLine(navigation));
        });
      }),
    );

  const capture = program
    .command("capture")
    .argument("<sessionId>", "session identifier")
    .option("--section <selector>", sectionHelp)
    .description(
      "capture the page loaded in a session: screenshot, sanitized HTML and CSS",
    );

  capture.action(
    withDaemon(async ({ client }, options, [sessionId = ""]) => {
      const { section } = capture.opts<{ section?: string }>();
      const snapshot = await client.capture(sessionId, section);
      print(options, snapshot, () => {
        const [first = "", ...rest] = snapshotLines(snapshot);
        output.out(`Captured snapshot ${first}`);
        for (const line of rest) {
          output.out(line);
        }
        output.out(
          snapshot.blueprintId === null
            ? "  no blueprint derived"
            : `  blueprint ${snapshot.blueprintId}`,
        );
      });
    }),
  );

  const snapshot = program
    .command("snapshot")
    .description("read and delete captured snapshots");

  snapshot
    .command("delete")
    .argument("<snapshotId>", "snapshot identifier")
    .description(
      "delete a snapshot with its evidence and blueprint; asks you to type its identifier to confirm",
    )
    .action(
      withDaemon(
        async ({ client }, options, [snapshotId = ""]) => {
          const found = await client.getSnapshot(snapshotId);
          await confirm(
            [
              "This snapshot will be deleted, with its evidence and blueprint:",
              `  ${snapshotLine(found)}`,
              `  ${String(found.evidence.length)} evidence records`,
              "Jobs that name it keep their record. This cannot be undone.",
            ],
            "Type the snapshot identifier to confirm: ",
            found.id.toLowerCase(),
            "Deleting",
          );
          await client.deleteSnapshot(found.id);
          if (options.json !== true) {
            output.out(`Deleted snapshot ${found.id}.`);
          }
        },
        (options) => connectAsAdmin(options),
      ),
    );

  snapshot
    .command("list")
    .argument("<projectId>", "project identifier")
    .description("list the newest snapshots of a project")
    .action(
      withDaemon(async ({ client }, options, [projectId = ""]) => {
        const listed = await client.listSnapshots(projectId);
        print(options, listed, () => {
          if (listed.snapshots.length === 0) {
            output.out("No snapshots.");
          }
          for (const item of listed.snapshots) {
            output.out(snapshotLine(item));
          }
        });
      }),
    );

  snapshot
    .command("get")
    .argument("<snapshotId>", "snapshot identifier")
    .description("show a snapshot and its evidence")
    .action(
      withDaemon(async ({ client }, options, [snapshotId = ""]) => {
        const found = await client.getSnapshot(snapshotId);
        print(options, found, () => {
          for (const line of snapshotLines(found)) {
            output.out(line);
          }
        });
      }),
    );

  const scan = program
    .command("scan")
    .argument("<projectId>", "project identifier")
    .argument("<sessionId>", "session identifier")
    .argument("<url>", "URL to scan; it must be within the granted scope")
    .option(
      "--wait",
      "wait until the job ends, and exit with 5 unless it succeeded",
    )
    .addOption(
      new Option(
        "--profile <name>",
        "what to observe: quick (desktop), deep (mobile, tablet and desktop) or custom (the --viewports given); default quick, or custom with --viewports",
      ).choices(scanProfile.options),
    )
    .addOption(
      new Option(
        "--viewports <list>",
        "comma-separated viewports for the custom profile, 1 to 3, each with its own snapshot and blueprint: mobile, tablet, desktop or a size such as 1440x900",
      ).argParser(parseViewports),
    )
    .option("--section <selector>", sectionHelp)
    .description(
      "scan a page as a job: navigate the session to the URL, then capture it",
    );

  scan.action(
    withDaemon(
      async (
        { client },
        options,
        [projectId = "", sessionId = "", url = ""],
      ) => {
        const {
          wait: waitOption,
          profile,
          viewports,
          section,
        } = scan.opts<{
          wait?: boolean;
          profile?: ScanProfileBody;
          viewports?: ViewportLabelBody[];
          section?: string;
        }>();
        const wait = waitOption === true;
        const unfinished = () => unfinishedStates.includes(job.state);
        // The stream opens before the scan starts, so no change is missed.
        const stream = new AbortController();
        let job: JobBody;
        try {
          const watch = wait
            ? await JobWatch.open(client, projectId, stream.signal)
            : undefined;
          job = await client.scan({
            projectId,
            sessionId,
            url,
            ...(profile === undefined ? {} : { profile }),
            ...(viewports === undefined ? {} : { viewports }),
            ...(section === undefined ? {} : { section }),
          });
          if (wait) {
            job = await waitForJob(
              client,
              job,
              watch,
              pause,
              personal.quiet ?? jobPolling.quiet,
            );
          }
        } finally {
          stream.abort();
        }

        print(options, job, () => {
          for (const line of jobLines(job)) {
            output.out(line);
          }
        });
        if (wait && unfinished()) {
          throw new Error(
            `The job has not finished yet; read it with: velltric job get ${job.id}`,
          );
        }
        if (["failed", "cancelled", "interrupted"].includes(job.state)) {
          throw new JobUnsuccessfulError(
            `The scan ended ${job.state}${job.error === null ? "" : ` (${job.error})`}.`,
          );
        }
      },
    ),
  );

  const job = program.command("job").description("read and cancel jobs");

  job
    .command("get")
    .argument("<jobId>", "job identifier")
    .description("show a job: its state, stage, result or error")
    .action(
      withDaemon(async ({ client }, options, [jobId = ""]) => {
        const found = await client.getJob(jobId);
        print(options, found, () => {
          for (const line of jobLines(found)) {
            output.out(line);
          }
        });
      }),
    );

  job
    .command("cancel")
    .argument("<jobId>", "job identifier")
    .description(
      "cancel a queued job, or stop a running one before its next step",
    )
    .action(
      withDaemon(async ({ client }, options, [jobId = ""]) => {
        const cancelled = await client.cancelJob(jobId);
        print(options, cancelled, () => {
          output.out(jobLine(cancelled));
        });
      }),
    );

  job
    .command("list")
    .argument("<projectId>", "project identifier")
    .description("list the newest jobs of a project")
    .action(
      withDaemon(async ({ client }, options, [projectId = ""]) => {
        const listed = await client.listJobs(projectId);
        print(options, listed, () => {
          if (listed.jobs.length === 0) {
            output.out("No jobs.");
          }
          for (const item of listed.jobs) {
            output.out(jobLine(item));
          }
        });
      }),
    );

  const blueprintGet = program
    .command("blueprint")
    .description("read blueprints derived from captures")
    .command("get")
    .argument("<projectId>", "project identifier")
    .option(
      "--snapshot <snapshotId>",
      "read the blueprint of this snapshot instead of the newest one",
    )
    .addOption(
      new Option(
        "--viewport <viewport>",
        "read the newest blueprint taken at this viewport: mobile, tablet, desktop or a size such as 1440x900",
      ).argParser(parseViewport),
    )
    .option(
      "--markdown",
      "print it as Markdown, a readable summary, instead of JSON",
    )
    .description(
      "print a project's blueprint as JSON; its texts are untrusted page data",
    );

  blueprintGet.action(
    withDaemon(async ({ client }, options, [projectId = ""]) => {
      const { snapshot, viewport, markdown } = blueprintGet.opts<{
        snapshot?: string;
        viewport?: ViewportLabelBody;
        markdown?: boolean;
      }>();
      if (markdown === true) {
        if (options.json === true) {
          throw new Error("Choose either --json or --markdown.");
        }
        // The Markdown escapes page texts for a Markdown viewer; the
        // terminal still gets control and direction characters escaped.
        output.out(
          terminalText(
            await client.getProjectBlueprintMarkdown(
              projectId,
              snapshot,
              viewport,
            ),
          ).trimEnd(),
        );
        return;
      }
      const blueprint = await client.getProjectBlueprint(
        projectId,
        snapshot,
        viewport,
      );
      // JSON either way: the texts it holds are page data, escaped so the
      // terminal shows them as text.
      output.out(
        terminalJson(blueprint, options.json === true ? undefined : 2),
      );
    }),
  );

  const evidence = program
    .command("evidence")
    .description("read captured evidence");

  const evidenceGet = evidence
    .command("get")
    .argument("<evidenceId>", "evidence identifier")
    .requiredOption(
      "--output <file>",
      "file to write the content to; it must not exist yet",
    )
    .description(
      "write the sanitized content of an evidence record to a new file",
    );

  evidenceGet.action(
    withDaemon(async ({ client }, options, [evidenceId = ""]) => {
      const file = evidenceGet.opts<{ output: string }>().output;
      const metadata = await client.getEvidence(evidenceId);
      const { content } = await client.getEvidenceContent(evidenceId);

      // Page content never goes to the terminal, and a file is never replaced.
      try {
        await writeFile(file, content, { flag: "wx", mode: 0o600 });
      } catch (error) {
        throw new Error(
          error instanceof Error && "code" in error && error.code === "EEXIST"
            ? "The output file already exists; choose another path."
            : "The output file could not be written.",
          { cause: error },
        );
      }

      print(options, metadata, () => {
        output.out(
          `Wrote ${String(content.length)} bytes of ${metadata.kind} evidence to ${file}.`,
        );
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

/** The scope reason a blocked navigation carries, as `: <reason>`. */
function reasonOf(details: unknown): string {
  return typeof details === "object" &&
    details !== null &&
    "reason" in details &&
    typeof details.reason === "string"
    ? `: ${details.reason}`
    : "";
}

function parsedUrl(text: string): URL | undefined {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
}

function withoutBrackets(host: string): string {
  return host.replace(/^\[(.*)\]$/, "$1");
}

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
    if (error instanceof NotConfirmedError) {
      output.error(error.message);
      return exitCodes.notConfirmed;
    }

    if (error instanceof JobUnsuccessfulError) {
      output.error(error.message);
      return exitCodes.apiError;
    }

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
      output.error(
        `${error.message} (${error.code}${reasonOf(error.details)})`,
      );
      return exitCodes.apiError;
    }

    output.error(
      error instanceof Error ? error.message : "The command failed.",
    );
    return exitCodes.failure;
  }
}

export type { VelltricClient };
