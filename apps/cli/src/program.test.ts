import { DaemonUnreachableError, VelltricClient } from "@velltric/client";
import {
  DaemonNotRunningError,
  type LocalDaemonConnection,
} from "@velltric/client/node";
import { describe, expect, it } from "vitest";

import { exitCodes } from "./exit-codes.js";
import type { Output } from "./output.js";
import { runCli } from "./program.js";

const project = { id: "01890000-0000-7000-8000-000000000001", name: "Demo" };
const reference = {
  id: "01890000-0000-7000-8000-000000000002",
  projectId: project.id,
  role: "primary",
  url: "https://a.example/",
};

function recorder(): Output & { stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    out: (line) => stdout.push(line),
    error: (line) => stderr.push(line),
  };
}

/** A client whose requests resolve or fail as scripted, without a network. */
function connectionWith(
  respond: (method: string, url: string) => Promise<Response>,
): (options: { dataDirectory?: string }) => Promise<LocalDaemonConnection> {
  return (options) =>
    Promise.resolve({
      client: new VelltricClient({
        baseUrl: "http://127.0.0.1:43210/api/v1",
        token: "secret-token",
        fetch: (input, init) =>
          respond(
            init?.method ?? "GET",
            input instanceof Request ? input.url : String(input),
          ),
      }),
      dataDirectory: options.dataDirectory ?? "/default",
      port: 43210,
      instanceId: "instance",
    });
}

const json = (status: number, body: unknown): Promise<Response> =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );

describe("velltric", () => {
  it("creates a project and prints it", async () => {
    const output = recorder();

    const code = await runCli(
      ["project", "create", "Demo"],
      output,
      connectionWith(() => json(201, project)),
    );

    expect(code).toBe(exitCodes.success);
    expect(output.stdout).toStrictEqual([
      `Created project ${project.id}  Demo`,
    ]);
  });

  it("prints exactly the API body with --json", async () => {
    const output = recorder();

    const code = await runCli(
      ["--json", "project", "list"],
      output,
      connectionWith(() => json(200, { projects: [project] })),
    );

    expect(code).toBe(exitCodes.success);
    expect(
      output.stdout.map((line) => JSON.parse(line) as unknown),
    ).toStrictEqual([{ projects: [project] }]);
  });

  it("says when there are no projects", async () => {
    const output = recorder();

    await runCli(
      ["project", "list"],
      output,
      connectionWith(() => json(200, { projects: [] })),
    );

    expect(output.stdout).toStrictEqual(["No projects."]);
  });

  it("shows the daemon status", async () => {
    const output = recorder();

    const code = await runCli(
      ["status"],
      output,
      connectionWith(() =>
        json(200, { status: "ok", instanceId: "instance", version: "1.2.3" }),
      ),
    );

    expect(code).toBe(exitCodes.success);
    expect(output.stdout).toStrictEqual([
      "Velltric daemon is running: version 1.2.3, instance instance, port 43210.",
    ]);
  });

  it("adds a complementary reference by default and a primary one with --primary", async () => {
    const bodies: unknown[] = [];
    const output = recorder();
    const capture = () =>
      Promise.resolve({
        dataDirectory: "/d",
        port: 1,
        instanceId: "i",
        client: new VelltricClient({
          baseUrl: "http://127.0.0.1:43210/api/v1",
          token: "secret-token",
          fetch: (_input, init) => {
            bodies.push(
              JSON.parse(typeof init?.body === "string" ? init.body : "null"),
            );
            return json(201, reference);
          },
        }),
      });

    const codes = [
      await runCli(
        ["reference", "add", project.id, "https://a.example/"],
        output,
        capture,
      ),
      await runCli(
        ["reference", "add", "--primary", project.id, "https://a.example/"],
        output,
        capture,
      ),
    ];

    expect(codes).toStrictEqual([exitCodes.success, exitCodes.success]);
    expect(bodies).toStrictEqual([
      { url: "https://a.example/", role: "complementary" },
      { url: "https://a.example/", role: "primary" },
    ]);
    expect(output.stdout[0]).toBe(
      `Added ${reference.id}  primary  https://a.example/`,
    );
  });

  it("lists references, or says there are none", async () => {
    const output = recorder();

    await runCli(
      ["reference", "list", project.id],
      output,
      connectionWith(() => json(200, { references: [reference] })),
    );
    await runCli(
      ["reference", "list", project.id],
      output,
      connectionWith(() => json(200, { references: [] })),
    );

    expect(output.stdout).toStrictEqual([
      `${reference.id}  primary  https://a.example/`,
      "No references.",
    ]);
  });

  it("passes --data-dir to the connection", async () => {
    let received: string | undefined;

    await runCli(
      ["--data-dir", "/chosen", "project", "list"],
      recorder(),
      (options) => {
        received = options.dataDirectory;
        return connectionWith(() => json(200, { projects: [] }))(options);
      },
    );

    expect(received).toBe("/chosen");
  });

  it("exits with 5 and prints the message and code of an API error", async () => {
    const output = recorder();

    const code = await runCli(
      ["project", "get", "missing"],
      output,
      connectionWith(() =>
        json(404, {
          error: {
            code: "project_not_found",
            message: "The project does not exist.",
          },
        }),
      ),
    );

    expect(code).toBe(exitCodes.apiError);
    expect(output.stderr).toStrictEqual([
      "The project does not exist. (project_not_found)",
    ]);
    expect(output.stdout).toStrictEqual([]);
  });

  it("exits with 4 when no daemon is running", async () => {
    const output = recorder();

    const code = await runCli(["status"], output, () =>
      Promise.reject(new DaemonNotRunningError("/data")),
    );

    expect(code).toBe(exitCodes.daemonUnavailable);
    expect(output.stderr[0]).toContain("No Velltric daemon is running");
    expect(output.stderr[0]).toContain("Start it with");
  });

  it("exits with 4 when the recorded daemon is unreachable", async () => {
    const output = recorder();

    const code = await runCli(
      ["status"],
      output,
      connectionWith(() => Promise.reject(new DaemonUnreachableError())),
    );

    expect(code).toBe(exitCodes.daemonUnavailable);
    expect(output.stderr[0]).toContain("Start it with");
    expect(output.stderr[0]).toContain('--data-dir "/default"');
  });

  it("exits with 1 on an unexpected failure", async () => {
    const output = recorder();

    const code = await runCli(
      ["project", "list"],
      output,
      connectionWith(() => json(200, { unexpected: true })),
    );

    expect(code).toBe(exitCodes.failure);
    expect(output.stderr).toStrictEqual([
      "The Velltric daemon sent a response that does not match the API contract.",
    ]);
  });

  it.each([
    ["an unknown command", ["unknown"]],
    ["a missing argument", ["project", "create"]],
    ["an unknown option", ["--nope", "status"]],
    ["no command", []],
    ["a command group without a subcommand", ["project"]],
    ["reference add without a URL", ["reference", "add", "p"]],
  ])("exits with 2 for %s", async (_description, argv) => {
    const code = await runCli(
      argv,
      recorder(),
      connectionWith(() => json(200, {})),
    );

    expect(code).toBe(exitCodes.usage);
  });

  it("exits with 0 for --help", async () => {
    const output = recorder();

    const code = await runCli(
      ["--help"],
      output,
      connectionWith(() => json(200, {})),
    );

    expect(code).toBe(exitCodes.success);
    expect(output.stdout.join("\n")).toContain("Usage: velltric");
  });

  it("never prints the token", async () => {
    const output = recorder();

    await runCli(
      ["project", "list"],
      output,
      connectionWith(() =>
        json(401, {
          error: {
            code: "unauthorized",
            message: "A valid bearer token is required.",
          },
        }),
      ),
    );

    expect([...output.stdout, ...output.stderr].join("\n")).not.toContain(
      "secret-token",
    );
  });
});
