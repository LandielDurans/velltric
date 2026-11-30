import { DaemonUnreachableError, VelltricClient } from "@velltric/client";
import {
  DaemonNotRunningError,
  type LocalDaemonConnection,
} from "@velltric/client/node";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { exitCodes } from "./exit-codes.js";
import type { Output } from "./output.js";
import { runCli } from "./program.js";
import type { Terminal } from "./terminal.js";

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

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly authorization: string | null;
  readonly body: unknown;
}

/** A connection that records each request and answers with `status` and `body`. */
function recording(
  sent: Sent[],
  token: string,
  status: number,
  body: unknown,
): (options: { dataDirectory?: string }) => Promise<LocalDaemonConnection> {
  return () =>
    Promise.resolve({
      dataDirectory: "/d",
      port: 1,
      instanceId: "i",
      client: new VelltricClient({
        baseUrl: "http://127.0.0.1:43210/api/v1",
        token,
        fetch: (input, init) => {
          sent.push({
            method: init?.method ?? "GET",
            url: input instanceof Request ? input.url : String(input),
            authorization: new Headers(init?.headers).get("authorization"),
            body:
              typeof init?.body === "string"
                ? (JSON.parse(init.body) as unknown)
                : undefined,
          });
          return status === 204
            ? Promise.resolve(new Response(null, { status }))
            : json(status, body);
        },
      }),
    });
}

/** A terminal that answers with the given lines, recording the questions. */
function terminal(
  interactive: boolean,
  ...answers: string[]
): Terminal & { questions: string[] } {
  const questions: string[] = [];
  return {
    interactive,
    questions,
    ask: (question) => {
      questions.push(question);
      return Promise.resolve(answers.shift() ?? "");
    },
  };
}

const grantBody = {
  id: "01890000-0000-7000-8000-000000000003",
  projectId: project.id,
  origin: "https://app.example",
  pathPrefix: "/app",
  allowPrivateNetwork: false,
};

const refuseOrdinary = () =>
  Promise.reject(new Error("The ordinary connection must not be used."));

describe("velltric scope", () => {
  it("grants with the admin connection after the host name is typed", async () => {
    const output = recorder();
    const sent: Sent[] = [];
    const person = terminal(true, "  App.Example ");

    const code = await runCli(
      [
        "scope",
        "grant",
        "--path-prefix",
        "/app",
        project.id,
        "https://app.example",
      ],
      output,
      refuseOrdinary,
      {
        connectAsAdmin: recording(sent, "admin-token", 201, grantBody),
        terminal: person,
      },
    );

    expect(code).toBe(exitCodes.success);
    expect(person.questions).toStrictEqual([
      "Type the host name (app.example) to confirm: ",
    ]);
    expect(output.stderr).toContain("  private network: not allowed");
    expect(sent).toStrictEqual([
      {
        method: "POST",
        url: `http://127.0.0.1:43210/api/v1/projects/${project.id}/scope/grants`,
        authorization: "Bearer admin-token",
        body: {
          origin: "https://app.example",
          pathPrefix: "/app",
          allowPrivateNetwork: false,
        },
      },
    ]);
    expect(output.stdout).toStrictEqual([
      `Granted ${grantBody.id}  https://app.example/app  public network only`,
    ]);
  });

  it("sends --allow-private-network and accepts an IPv6 host without brackets", async () => {
    const sent: Sent[] = [];

    const code = await runCli(
      [
        "scope",
        "grant",
        "--allow-private-network",
        project.id,
        "http://[::1]:3000",
      ],
      recorder(),
      refuseOrdinary,
      {
        connectAsAdmin: recording(sent, "admin-token", 201, {
          ...grantBody,
          origin: "http://[::1]:3000",
          pathPrefix: "/",
          allowPrivateNetwork: true,
        }),
        terminal: terminal(true, "::1"),
      },
    );

    expect(code).toBe(exitCodes.success);
    expect(sent[0]?.body).toStrictEqual({
      origin: "http://[::1]:3000",
      allowPrivateNetwork: true,
    });
  });

  it.each([
    ["without an interactive terminal", terminal(false, "app.example")],
    ["when another host name is typed", terminal(true, "evil.example")],
    ["when nothing is typed", terminal(true, "")],
  ])("changes nothing %s", async (_description, person) => {
    const output = recorder();
    let connected = false;

    const code = await runCli(
      ["scope", "grant", project.id, "https://app.example"],
      output,
      refuseOrdinary,
      {
        connectAsAdmin: () => {
          connected = true;
          return Promise.reject(new Error("unexpected"));
        },
        terminal: person,
      },
    );

    expect(code).toBe(exitCodes.notConfirmed);
    expect(connected).toBe(false);
    expect(output.stdout).toStrictEqual([]);
    expect(output.stderr.at(-1)).toMatch(/nothing was changed/);
  });

  it.each([
    [
      "an aborted prompt",
      {
        interactive: true,
        ask: () => Promise.reject(new Error("Aborted with Ctrl+C")),
      },
    ],
    ["an origin that is not a URL", terminal(true, "app.example")],
    ["an origin URL without a host", terminal(true, "")],
  ])("changes nothing after %s", async (description, person) => {
    const output = recorder();
    let connected = false;

    const code = await runCli(
      [
        "scope",
        "grant",
        project.id,
        description.includes("without a host")
          ? "javascript:void(0)"
          : description.includes("URL")
            ? "not a url"
            : "https://app.example",
      ],
      output,
      refuseOrdinary,
      {
        connectAsAdmin: () => {
          connected = true;
          return Promise.reject(new Error("unexpected"));
        },
        terminal: person,
      },
    );

    expect(code).toBe(exitCodes.notConfirmed);
    expect(connected).toBe(false);
    expect(output.stderr.at(-1)).toMatch(/nothing was changed/);
  });

  it("shows only the scheme, host and port of the origin it asks about", async () => {
    const output = recorder();
    const person = terminal(true, "app.example");

    await runCli(
      [
        "scope",
        "grant",
        project.id,
        "https://user:s3cret@App.Example:443/x?token=abc",
      ],
      output,
      refuseOrdinary,
      {
        connectAsAdmin: recording([], "admin-token", 400, {
          error: {
            code: "invalid_scope_origin",
            message: "A scope origin must be an origin.",
          },
        }),
        terminal: person,
      },
    );

    expect(output.stderr).toContain("  origin: https://app.example");
    expect([...output.stderr, ...person.questions].join("\n")).not.toMatch(
      /s3cret|token=abc|user/,
    );
  });

  it("revokes with the admin connection after the grant identifier is typed", async () => {
    const output = recorder();
    const sent: Sent[] = [];

    const code = await runCli(
      ["scope", "revoke", project.id, grantBody.id],
      output,
      refuseOrdinary,
      {
        connectAsAdmin: recording(sent, "admin-token", 204, undefined),
        terminal: terminal(true, grantBody.id.toUpperCase()),
      },
    );

    expect(code).toBe(exitCodes.success);
    expect(sent).toMatchObject([
      {
        method: "DELETE",
        url: `http://127.0.0.1:43210/api/v1/projects/${project.id}/scope/grants/${grantBody.id}`,
        authorization: "Bearer admin-token",
      },
    ]);
    expect(output.stdout).toStrictEqual([`Revoked ${grantBody.id}.`]);
  });

  it.each([
    ["without an interactive terminal", terminal(false, grantBody.id)],
    ["when another identifier is typed", terminal(true, "yes")],
  ])("revokes nothing %s", async (_description, person) => {
    let connected = false;

    const code = await runCli(
      ["scope", "revoke", project.id, grantBody.id],
      recorder(),
      refuseOrdinary,
      {
        connectAsAdmin: () => {
          connected = true;
          return Promise.reject(new Error("unexpected"));
        },
        terminal: person,
      },
    );

    expect(code).toBe(exitCodes.notConfirmed);
    expect(connected).toBe(false);
  });

  it("prints nothing on standard output for a revocation with --json", async () => {
    const output = recorder();

    await runCli(
      ["--json", "scope", "revoke", project.id, grantBody.id],
      output,
      refuseOrdinary,
      {
        connectAsAdmin: recording([], "admin-token", 204, undefined),
        terminal: terminal(true, grantBody.id),
      },
    );

    expect(output.stdout).toStrictEqual([]);
  });

  it("lists grants and checks URLs with the ordinary connection, without confirmation", async () => {
    const output = recorder();
    const person = terminal(false);
    const sent: Sent[] = [];
    const admin = { connectAsAdmin: refuseOrdinary, terminal: person };

    await runCli(
      ["scope", "list", project.id],
      output,
      recording(sent, "secret-token", 200, { grants: [grantBody] }),
      admin,
    );
    await runCli(
      ["scope", "list", project.id],
      output,
      recording(sent, "secret-token", 200, { grants: [] }),
      admin,
    );
    await runCli(
      ["scope", "check", project.id, "https://app.example/app/x"],
      output,
      recording(sent, "secret-token", 200, {
        allowed: true,
        reason: "granted",
        addresses: ["93.184.216.34", "2606:2800::1"],
      }),
      admin,
    );
    await runCli(
      ["scope", "check", project.id, "https://app.example/other"],
      output,
      recording(sent, "secret-token", 200, {
        allowed: false,
        reason: "no_matching_grant",
      }),
      admin,
    );

    expect(person.questions).toStrictEqual([]);
    expect(sent.map((request) => request.authorization)).toStrictEqual(
      Array(4).fill("Bearer secret-token"),
    );
    expect(sent[2]?.body).toStrictEqual({ url: "https://app.example/app/x" });
    expect(output.stdout).toStrictEqual([
      `${grantBody.id}  https://app.example/app  public network only`,
      "No scope grants.",
      "Allowed; checked addresses: 93.184.216.34, 2606:2800::1.",
      "Denied: no_matching_grant.",
    ]);
  });

  it("exits with 5 when the daemon refuses a grant", async () => {
    const output = recorder();

    const code = await runCli(
      ["scope", "grant", project.id, "http://169.254.169.254"],
      output,
      refuseOrdinary,
      {
        connectAsAdmin: recording([], "admin-token", 400, {
          error: {
            code: "always_denied_destination",
            message: "The origin leads to a destination that is never allowed.",
          },
        }),
        terminal: terminal(true, "169.254.169.254"),
      },
    );

    expect(code).toBe(exitCodes.apiError);
    expect(output.stderr.at(-1)).toBe(
      "The origin leads to a destination that is never allowed. (always_denied_destination)",
    );
  });
});

describe("velltric session", () => {
  const session = {
    id: "01890000-0000-7000-9000-000000000001",
    projectId: project.id,
    state: "open",
  };

  it("opens, lists, navigates and closes sessions with the ordinary connection", async () => {
    const output = recorder();
    const sent: Sent[] = [];
    const run = (argv: string[], status: number, body: unknown) =>
      runCli(argv, output, recording(sent, "secret-token", status, body), {
        connectAsAdmin: refuseOrdinary,
        terminal: terminal(false),
      });

    const codes = [
      await run(["session", "open", project.id], 201, session),
      await run(["session", "list", project.id], 200, { sessions: [session] }),
      await run(["session", "list", project.id], 200, { sessions: [] }),
      await run(
        ["session", "navigate", session.id, "https://app.example/app?x=1"],
        200,
        {
          url: "https://app.example/app",
          status: 200,
          redirected: true,
          blockedRequests: 2,
        },
      ),
      await run(
        ["session", "navigate", session.id, "https://app.example/app"],
        200,
        {
          url: "https://app.example/app",
          status: null,
          redirected: false,
          blockedRequests: 0,
        },
      ),
      await run(["session", "close", session.id], 204, undefined),
    ];

    expect(codes).toStrictEqual(Array(6).fill(exitCodes.success));
    expect(
      sent.map((request) => `${request.method} ${request.url}`),
    ).toStrictEqual([
      `POST http://127.0.0.1:43210/api/v1/projects/${project.id}/sessions`,
      `GET http://127.0.0.1:43210/api/v1/projects/${project.id}/sessions`,
      `GET http://127.0.0.1:43210/api/v1/projects/${project.id}/sessions`,
      `POST http://127.0.0.1:43210/api/v1/sessions/${session.id}/navigate`,
      `POST http://127.0.0.1:43210/api/v1/sessions/${session.id}/navigate`,
      `DELETE http://127.0.0.1:43210/api/v1/sessions/${session.id}`,
    ]);
    expect(sent[3]?.body).toStrictEqual({ url: "https://app.example/app?x=1" });
    expect(output.stdout).toStrictEqual([
      `Opened session ${session.id}  project ${project.id}`,
      `${session.id}  project ${project.id}`,
      "No open sessions.",
      "Loaded https://app.example/app (status 200, after a redirect); 2 requests outside the scope blocked.",
      "Loaded https://app.example/app (no response); no request blocked.",
      `Closed session ${session.id}.`,
    ]);
  });

  it("prints the scope reason of a blocked navigation and exits with 5", async () => {
    const output = recorder();

    const code = await runCli(
      ["session", "navigate", session.id, "https://other.example/"],
      output,
      recording([], "secret-token", 422, {
        error: {
          code: "navigation_blocked",
          message: "The navigation was blocked.",
          details: { reason: "no_matching_grant" },
        },
      }),
    );

    expect(code).toBe(exitCodes.apiError);
    expect(output.stderr).toStrictEqual([
      "The navigation was blocked. (navigation_blocked: no_matching_grant)",
    ]);
  });
});

describe("velltric capture, snapshot and evidence", () => {
  const evidence = {
    id: "01890000-0000-7000-a000-000000000002",
    snapshotId: "01890000-0000-7000-a000-000000000001",
    projectId: project.id,
    kind: "dom",
    mediaType: "text/html; charset=utf-8",
    byteSize: 12,
    sha256: "a".repeat(64),
  };
  const snapshot = {
    id: "01890000-0000-7000-a000-000000000001",
    projectId: project.id,
    url: "https://app.example/app",
    viewport: { width: 1280, height: 800 },
    capturedAt: "2026-11-29T12:00:00.000Z",
    complete: false,
    limitations: ["css_too_large", "frames_not_captured"],
    evidence: [evidence],
  };

  it("captures, lists and shows snapshots", async () => {
    const output = recorder();
    const sent: Sent[] = [];
    const run = (argv: string[], status: number, body: unknown) =>
      runCli(argv, output, recording(sent, "secret-token", status, body));

    const codes = [
      await run(["capture", "s1"], 201, snapshot),
      await run(["snapshot", "list", project.id], 200, {
        snapshots: [snapshot],
      }),
      await run(["snapshot", "list", project.id], 200, { snapshots: [] }),
      await run(["snapshot", "get", snapshot.id], 200, snapshot),
    ];

    expect(codes).toStrictEqual(Array(4).fill(exitCodes.success));
    expect(
      sent.map((request) => `${request.method} ${request.url}`),
    ).toStrictEqual([
      "POST http://127.0.0.1:43210/api/v1/sessions/s1/capture",
      `GET http://127.0.0.1:43210/api/v1/projects/${project.id}/snapshots`,
      `GET http://127.0.0.1:43210/api/v1/projects/${project.id}/snapshots`,
      `GET http://127.0.0.1:43210/api/v1/snapshots/${snapshot.id}`,
    ]);
    const line = `${snapshot.id}  2026-11-29T12:00:00.000Z  https://app.example/app  partial`;
    const details = [
      `  ${evidence.id}  dom  12 bytes`,
      "  limitations: css_too_large, frames_not_captured",
    ];
    expect(output.stdout).toStrictEqual([
      `Captured snapshot ${line}`,
      ...details,
      line,
      "No snapshots.",
      line,
      ...details,
    ]);
  });

  it("writes evidence content to a new file only, never to the terminal", async () => {
    const directory = mkdtempSync(join(tmpdir(), "velltric-cli-evidence-"));
    try {
      const file = join(directory, "page.html");
      const output = recorder();
      const connect = () =>
        Promise.resolve({
          dataDirectory: "/d",
          port: 1,
          instanceId: "i",
          client: new VelltricClient({
            baseUrl: "http://127.0.0.1:43210/api/v1",
            token: "secret-token",
            fetch: (input) => {
              const url = input instanceof Request ? input.url : String(input);
              return url.endsWith("/content")
                ? Promise.resolve(
                    new Response("<p>page</p>", {
                      status: 200,
                      headers: { "content-type": "text/html; charset=utf-8" },
                    }),
                  )
                : json(200, evidence);
            },
          }),
        });

      const first = await runCli(
        ["evidence", "get", evidence.id, "--output", file],
        output,
        connect,
      );
      const again = await runCli(
        ["evidence", "get", evidence.id, "--output", file],
        output,
        connect,
      );
      const missing = await runCli(
        ["evidence", "get", evidence.id],
        recorder(),
        connect,
      );

      expect(first).toBe(exitCodes.success);
      expect(readFileSync(file, "utf8")).toBe("<p>page</p>");
      expect(output.stdout).toStrictEqual([
        `Wrote 11 bytes of dom evidence to ${file}.`,
      ]);
      expect(again).toBe(exitCodes.failure);
      expect(output.stderr).toStrictEqual([
        "The output file already exists; choose another path.",
      ]);
      expect(readFileSync(file, "utf8")).toBe("<p>page</p>");
      expect(missing).toBe(exitCodes.usage);
      expect(output.stdout.join("\n")).not.toContain("<p>page</p>");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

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
    ["scope without a subcommand", ["scope"]],
    ["scope grant without an origin", ["scope", "grant", "p"]],
    ["scope revoke without a grant", ["scope", "revoke", "p"]],
    ["session without a subcommand", ["session"]],
    ["session navigate without a URL", ["session", "navigate", "s"]],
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
