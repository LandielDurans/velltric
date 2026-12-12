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

describe("velltric project delete and snapshot delete", () => {
  const snapshot = {
    id: "01890000-0000-7000-a000-000000000001",
    projectId: project.id,
    url: "https://app.example/app",
    viewport: { width: 1280, height: 800 },
    section: null,
    capturedAt: "2026-11-29T12:00:00.000Z",
    complete: true,
    limitations: [],
    evidence: [],
  };

  /** The person's admin connection, answering what a deletion reads first. */
  function admin(calls: string[]) {
    return connectionWith((method, url) => {
      calls.push(
        `${method} ${url.replace("http://127.0.0.1:43210/api/v1", "")}`,
      );
      if (method === "DELETE") {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (url.endsWith("/references")) return json(200, { references: [] });
      if (url.endsWith("/scope/grants"))
        return json(200, { grants: [grantBody] });
      if (url.endsWith("/snapshots"))
        return json(200, { snapshots: [snapshot] });
      if (url.endsWith("/jobs")) return json(200, { jobs: [] });
      if (url.includes("/snapshots/")) return json(200, snapshot);
      return json(200, project);
    });
  }

  it("deletes a project after its name is typed, showing what goes with it", async () => {
    const output = recorder();
    const calls: string[] = [];
    const person = terminal(true, "  DEMO ");

    const code = await runCli(
      ["project", "delete", project.id],
      output,
      refuseOrdinary,
      { connectAsAdmin: admin(calls), terminal: person },
    );

    expect(code).toBe(exitCodes.success);
    expect(output.stderr).toStrictEqual([
      `The project Demo (${project.id}) will be deleted, with:`,
      "  0 references",
      "  1 scope grants",
      "  1 snapshots, with their evidence and blueprints",
      "  0 jobs",
      "This cannot be undone.",
    ]);
    expect(person.questions).toStrictEqual([
      "Type the project name to confirm: ",
    ]);
    expect(calls.at(-1)).toBe(`DELETE /projects/${project.id}`);
    expect(output.stdout).toStrictEqual([`Deleted project ${project.id}.`]);
  });

  it("confirms a project whose name is in brackets, typed as it is", async () => {
    const calls: string[] = [];
    const bracketed = connectionWith((method, url) => {
      calls.push(method);
      if (method === "DELETE") {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (url.endsWith("/references")) return json(200, { references: [] });
      if (url.endsWith("/scope/grants")) return json(200, { grants: [] });
      if (url.endsWith("/snapshots")) return json(200, { snapshots: [] });
      if (url.endsWith("/jobs")) return json(200, { jobs: [] });
      return json(200, { ...project, name: "[Team]" });
    });

    const code = await runCli(
      ["project", "delete", project.id],
      recorder(),
      refuseOrdinary,
      { connectAsAdmin: bracketed, terminal: terminal(true, "[Team]") },
    );

    expect(code).toBe(exitCodes.success);
    expect(calls.at(-1)).toBe("DELETE");
  });

  it("deletes a snapshot after its identifier is typed", async () => {
    const output = recorder();
    const calls: string[] = [];

    const code = await runCli(
      ["snapshot", "delete", snapshot.id],
      output,
      refuseOrdinary,
      { connectAsAdmin: admin(calls), terminal: terminal(true, snapshot.id) },
    );

    expect(code).toBe(exitCodes.success);
    expect(calls).toStrictEqual([
      `GET /snapshots/${snapshot.id}`,
      `DELETE /snapshots/${snapshot.id}`,
    ]);
    expect(output.stderr[0]).toBe(
      "This snapshot will be deleted, with its evidence and blueprint:",
    );
    expect(output.stdout).toStrictEqual([`Deleted snapshot ${snapshot.id}.`]);
  });

  it.each([
    [
      "project",
      project.id,
      "without an interactive terminal",
      terminal(false, "Demo"),
    ],
    [
      "project",
      project.id,
      "when another name is typed",
      terminal(true, "yes"),
    ],
    [
      "snapshot",
      snapshot.id,
      "without an interactive terminal",
      terminal(false, snapshot.id),
    ],
    [
      "snapshot",
      snapshot.id,
      "when another identifier is typed",
      terminal(true, "yes"),
    ],
  ])("deletes no %s %s %s", async (kind, id, _description, person) => {
    const output = recorder();
    const calls: string[] = [];

    const code = await runCli([kind, "delete", id], output, refuseOrdinary, {
      connectAsAdmin: admin(calls),
      terminal: person,
    });

    expect(code).toBe(exitCodes.notConfirmed);
    expect(calls.filter((call) => call.startsWith("DELETE"))).toStrictEqual([]);
    expect(output.stderr.at(-1)).toMatch(/nothing was changed\.$/);
  });
});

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
          blockedOrigins: ["https://fonts.example", "http://127.0.0.1:9"],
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
          blockedOrigins: [],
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
      "Loaded https://app.example/app (status 200, after a redirect); 2 requests outside the scope blocked; origins: https://fonts.example, http://127.0.0.1:9.",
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

describe("velltric scan and job", () => {
  const job = {
    id: "01890000-0000-7000-a000-000000000005",
    projectId: project.id,
    sessionId: "01890000-0000-7000-9000-000000000001",
    kind: "scan",
    profile: "quick",
    viewports: ["desktop"],
    section: null,
    state: "queued",
    stage: null,
    targetUrl: "https://app.example/app",
    createdAt: "2026-11-30T12:00:00.000Z",
    startedAt: null,
    finishedAt: null,
    result: null,
    error: null,
    limitations: [],
  };
  const running = {
    ...job,
    state: "running",
    stage: "capturing",
    startedAt: "2026-11-30T12:00:01.000Z",
  };
  // A deep scan whose tablet viewport failed.
  const partial = {
    ...running,
    profile: "deep",
    viewports: ["mobile", "tablet", "desktop"],
    state: "partial",
    finishedAt: "2026-11-30T12:00:05.000Z",
    result: {
      captures: [
        {
          viewport: "mobile",
          url: "https://app.example/app",
          status: 200,
          blockedRequests: 0,
          blockedOrigins: [],
          snapshotId: "01890000-0000-7000-a000-000000000002",
          blueprintId: "01890000-0000-7000-a000-000000000009",
        },
        {
          viewport: "desktop",
          url: "https://app.example/app",
          status: 200,
          blockedRequests: 1,
          blockedOrigins: ["https://fonts.example"],
          snapshotId: "01890000-0000-7000-a000-000000000001",
          blueprintId: null,
        },
      ],
    },
    limitations: ["blueprint_not_derived", "viewport_failed"],
  };
  const failed = {
    ...running,
    state: "failed",
    stage: "navigating",
    finishedAt: "2026-11-30T12:00:05.000Z",
    error: "navigation_failed",
  };

  const eventsUrl = `GET http://127.0.0.1:43210/api/v1/events?projectId=${project.id}`;

  /**
   * Answers the scan with `job`, then each reading with the next body. The
   * event stream is answered by `events`; by default it is refused, as by a
   * daemon without events.
   */
  function scripted(
    readings: unknown[],
    calls: string[],
    events: () => Promise<Response> = () =>
      json(404, { error: { code: "not_found", message: "Not found." } }),
  ) {
    return connectionWith((method, url) => {
      calls.push(`${method} ${url}`);
      if (url.includes("/events?")) {
        return events();
      }
      return method === "POST"
        ? json(202, job)
        : json(200, readings.shift() ?? readings.at(-1));
    });
  }

  /**
   * An event stream that sends the given jobs once the scan was submitted,
   * then ends, or fails when `cut`.
   */
  function streaming(
    calls: string[],
    jobs: unknown[],
    cut = false,
  ): () => Promise<Response> {
    return () => {
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(": open\n\n"));
          while (!calls.some((call) => call.startsWith("POST"))) {
            await new Promise((resolve) => setTimeout(resolve, 1));
          }
          for (const item of jobs) {
            controller.enqueue(
              encoder.encode(`event: job\ndata: ${JSON.stringify(item)}\n\n`),
            );
          }
          if (cut) {
            controller.error(new Error("connection reset"));
          }
          // Otherwise left open, as by a daemon that keeps the stream.
        },
      });
      return Promise.resolve(
        new Response(body, {
          headers: { "content-type": "text/event-stream; charset=utf-8" },
        }),
      );
    };
  }

  it("starts a scan and prints the queued job without waiting", async () => {
    const output = recorder();
    const calls: string[] = [];

    const code = await runCli(
      ["scan", project.id, job.sessionId, "https://app.example/app?x=1"],
      output,
      scripted([], calls),
    );

    expect(code).toBe(exitCodes.success);
    expect(calls).toStrictEqual(["POST http://127.0.0.1:43210/api/v1/scans"]);
    expect(output.stdout).toStrictEqual([
      `${job.id}  queued  https://app.example/app`,
      "  quick profile: desktop",
    ]);
  });

  it("scans with the profile and viewports given, and refuses others as a usage error", async () => {
    const output = recorder();
    const sent: Sent[] = [];
    const scanWith = (...options: string[]) =>
      runCli(
        [
          "scan",
          ...options,
          project.id,
          job.sessionId,
          "https://app.example/app",
        ],
        output,
        recording(sent, "secret-token", 202, job),
      );

    const codes = [
      await scanWith("--viewports", "desktop, 1440x900"),
      await scanWith("--profile", "deep"),
      await scanWith("--profile", "custom", "--viewports", "mobile"),
      await scanWith("--section", "main .card"),
      await scanWith("--viewports", "mobile,watch"),
      await scanWith("--viewports", "1440X900"),
      await scanWith("--profile", "basic"),
    ];

    expect(codes).toStrictEqual([
      exitCodes.success,
      exitCodes.success,
      exitCodes.success,
      exitCodes.success,
      exitCodes.usage,
      exitCodes.usage,
      exitCodes.usage,
    ]);
    expect(sent.map((request) => request.body)).toStrictEqual([
      {
        projectId: project.id,
        sessionId: job.sessionId,
        url: "https://app.example/app",
        viewports: ["desktop", "1440x900"],
      },
      {
        projectId: project.id,
        sessionId: job.sessionId,
        url: "https://app.example/app",
        profile: "deep",
      },
      {
        projectId: project.id,
        sessionId: job.sessionId,
        url: "https://app.example/app",
        profile: "custom",
        viewports: ["mobile"],
      },
      {
        projectId: project.id,
        sessionId: job.sessionId,
        url: "https://app.example/app",
        section: "main .card",
      },
    ]);
    const errors = output.stderr.join("\n");
    expect(errors).toContain(
      "mobile, tablet, desktop or a size such as 1440x900",
    );
    expect(errors).toContain("quick, deep, custom");
  });

  it("shows a scan's section safely for a terminal", async () => {
    const output = recorder();
    const sent: Sent[] = [];
    const section = ".card[title='\u202eevil\u009b']";

    const code = await runCli(
      [
        "scan",
        "--section",
        section,
        project.id,
        job.sessionId,
        "https://app.example/app",
      ],
      output,
      recording(sent, "secret-token", 202, { ...job, section }),
    );

    expect(code).toBe(exitCodes.success);
    expect(output.stdout).toContain(
      "  section: .card[title='\\u202eevil\\u009b']",
    );
  });

  it("waits for the job with --wait, reading it between pauses", async () => {
    const output = recorder();
    const calls: string[] = [];
    const pauses: number[] = [];

    const code = await runCli(
      ["scan", "--wait", project.id, job.sessionId, "https://app.example/app"],
      output,
      scripted([running, partial], calls),
      {
        pause: (milliseconds) => {
          pauses.push(milliseconds);
          return Promise.resolve();
        },
      },
    );

    expect(code).toBe(exitCodes.success);
    expect(pauses).toStrictEqual([500, 500]);
    expect(calls).toStrictEqual([
      eventsUrl,
      "POST http://127.0.0.1:43210/api/v1/scans",
      `GET http://127.0.0.1:43210/api/v1/jobs/${job.id}`,
      `GET http://127.0.0.1:43210/api/v1/jobs/${job.id}`,
    ]);
    expect(output.stdout).toStrictEqual([
      `${job.id}  partial (capturing)  https://app.example/app`,
      "  deep profile: mobile, tablet, desktop",
      "  mobile: loaded https://app.example/app (status 200); 0 requests outside the scope blocked",
      "    snapshot 01890000-0000-7000-a000-000000000002",
      "    blueprint 01890000-0000-7000-a000-000000000009",
      "  desktop: loaded https://app.example/app (status 200); 1 requests outside the scope blocked; origins: https://fonts.example",
      "    snapshot 01890000-0000-7000-a000-000000000001",
      "    no blueprint derived",
      "  limitations: blueprint_not_derived, viewport_failed",
    ]);
  });

  it("follows the job by its events with --wait, without reading it", async () => {
    const output = recorder();
    const calls: string[] = [];
    const pauses: number[] = [];

    const code = await runCli(
      ["scan", "--wait", project.id, job.sessionId, "https://app.example/app"],
      output,
      scripted([], calls, streaming(calls, [job, running, partial])),
      {
        pause: (milliseconds) => {
          pauses.push(milliseconds);
          return Promise.resolve();
        },
      },
    );

    expect(code).toBe(exitCodes.success);
    expect(pauses).toStrictEqual([]);
    expect(calls).toStrictEqual([
      eventsUrl,
      "POST http://127.0.0.1:43210/api/v1/scans",
    ]);
    expect(output.stdout[0]).toBe(
      `${job.id}  partial (capturing)  https://app.example/app`,
    );
  });

  it("reads the job when an open stream sends nothing for a while", async () => {
    const output = recorder();
    const calls: string[] = [];
    const pauses: number[] = [];

    const code = await runCli(
      ["scan", "--wait", project.id, job.sessionId, "https://app.example/app"],
      output,
      scripted([partial], calls, streaming(calls, [])),
      {
        pause: (milliseconds) => {
          pauses.push(milliseconds);
          return Promise.resolve();
        },
        quiet: 20,
      },
    );

    expect(code).toBe(exitCodes.success);
    // The stream still works: the job is read once, without a pause.
    expect(pauses).toStrictEqual([]);
    expect(calls).toStrictEqual([
      eventsUrl,
      "POST http://127.0.0.1:43210/api/v1/scans",
      `GET http://127.0.0.1:43210/api/v1/jobs/${job.id}`,
    ]);
    expect(output.stdout[0]).toBe(
      `${job.id}  partial (capturing)  https://app.example/app`,
    );
  });

  it("reads the job when the event stream is cut before it ended", async () => {
    const output = recorder();
    const calls: string[] = [];

    const code = await runCli(
      ["scan", "--wait", project.id, job.sessionId, "https://app.example/app"],
      output,
      scripted([partial], calls, streaming(calls, [running], true)),
      { pause: () => Promise.resolve() },
    );

    expect(code).toBe(exitCodes.success);
    expect(calls).toStrictEqual([
      eventsUrl,
      "POST http://127.0.0.1:43210/api/v1/scans",
      `GET http://127.0.0.1:43210/api/v1/jobs/${job.id}`,
    ]);
    expect(output.stdout[0]).toBe(
      `${job.id}  partial (capturing)  https://app.example/app`,
    );
  });

  it("ignores events of other jobs, and a stream that never opens", async () => {
    const output = recorder();
    const calls: string[] = [];
    const other = { ...partial, id: "01890000-0000-7000-a000-0000000000ff" };

    const code = await runCli(
      ["scan", "--wait", project.id, job.sessionId, "https://app.example/app"],
      output,
      scripted([], calls, streaming(calls, [other, failed])),
      { pause: () => Promise.resolve() },
    );
    expect(code).toBe(exitCodes.apiError);
    expect(output.stdout[0]).toBe(
      `${job.id}  failed (navigating)  https://app.example/app`,
    );

    // A stream whose answer never comes is given up after a while.
    const stalled = recorder();
    const stalledCalls: string[] = [];
    const code2 = await runCli(
      ["scan", "--wait", project.id, job.sessionId, "https://app.example/app"],
      stalled,
      scripted(
        [partial],
        stalledCalls,
        () => new Promise<Response>(() => undefined),
      ),
      { pause: () => Promise.resolve() },
    );
    expect(code2).toBe(exitCodes.success);
    expect(stalledCalls.slice(1)).toStrictEqual([
      "POST http://127.0.0.1:43210/api/v1/scans",
      `GET http://127.0.0.1:43210/api/v1/jobs/${job.id}`,
    ]);
  }, 15_000);

  it("exits with 5 when the job it waited for failed, printing the job as JSON with --json", async () => {
    const output = recorder();

    const code = await runCli(
      [
        "--json",
        "scan",
        "--wait",
        project.id,
        job.sessionId,
        "https://app.example/app",
      ],
      output,
      scripted([failed], []),
      { pause: () => Promise.resolve() },
    );

    expect(code).toBe(exitCodes.apiError);
    expect(
      output.stdout.map((line) => JSON.parse(line) as unknown),
    ).toStrictEqual([failed]);
    expect(output.stderr).toStrictEqual([
      "The scan ended failed (navigation_failed).",
    ]);
  });

  it("prints the job and exits with 1 when it has not finished after an hour", async () => {
    const output = recorder();
    const started = Date.now();
    let now = started;
    const realNow = Date.now;
    Date.now = () => now;
    try {
      const code = await runCli(
        [
          "scan",
          "--wait",
          project.id,
          job.sessionId,
          "https://app.example/app",
        ],
        output,
        scripted([running, running, running, running], []),
        {
          pause: () => {
            now += 20 * 60 * 1000;
            return Promise.resolve();
          },
        },
      );

      expect(code).toBe(exitCodes.failure);
      expect(output.stdout[0]).toBe(
        `${job.id}  running (capturing)  https://app.example/app`,
      );
      expect(output.stderr).toStrictEqual([
        `The job has not finished yet; read it with: velltric job get ${job.id}`,
      ]);
    } finally {
      Date.now = realNow;
    }
  });

  it("shows, cancels and lists jobs", async () => {
    const output = recorder();
    const sent: Sent[] = [];
    const run = (argv: string[], status: number, body: unknown) =>
      runCli(argv, output, recording(sent, "secret-token", status, body));

    const codes = [
      await run(["job", "get", job.id], 200, failed),
      await run(["job", "cancel", job.id], 200, {
        ...running,
        state: "cancelling",
      }),
      await run(["job", "list", project.id], 200, { jobs: [partial, job] }),
      await run(["job", "list", project.id], 200, { jobs: [] }),
      await run(["job", "cancel", job.id], 409, {
        error: {
          code: "job_finished",
          message: "The job has already finished.",
        },
      }),
    ];

    expect(codes).toStrictEqual([0, 0, 0, 0, exitCodes.apiError]);
    expect(
      sent.map((request) => `${request.method} ${request.url}`),
    ).toStrictEqual([
      `GET http://127.0.0.1:43210/api/v1/jobs/${job.id}`,
      `POST http://127.0.0.1:43210/api/v1/jobs/${job.id}/cancel`,
      `GET http://127.0.0.1:43210/api/v1/projects/${project.id}/jobs`,
      `GET http://127.0.0.1:43210/api/v1/projects/${project.id}/jobs`,
      `POST http://127.0.0.1:43210/api/v1/jobs/${job.id}/cancel`,
    ]);
    expect(output.stdout).toStrictEqual([
      `${job.id}  failed (navigating)  https://app.example/app`,
      "  quick profile: desktop",
      "  error: navigation_failed",
      `${job.id}  cancelling (capturing)  https://app.example/app`,
      `${job.id}  partial (capturing)  https://app.example/app`,
      `${job.id}  queued  https://app.example/app`,
      "No jobs.",
    ]);
    expect(output.stderr).toStrictEqual([
      "The job has already finished. (job_finished)",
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
    section: null,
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
      await run(["capture", "s1"], 201, {
        ...snapshot,
        blueprintId: "01890000-0000-7000-a000-000000000009",
      }),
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
      "  blueprint 01890000-0000-7000-a000-000000000009",
      line,
      "No snapshots.",
      line,
      ...details,
    ]);
  });

  it("captures the section given with --section, and shows it safely for a terminal", async () => {
    const output = recorder();
    const sent: Sent[] = [];
    const section = ".card[title='\u202eevil\u009b']";

    const code = await runCli(
      ["capture", "--section", section, "s1"],
      output,
      recording(sent, "secret-token", 201, {
        ...snapshot,
        section,
        blueprintId: null,
      }),
    );

    expect(code).toBe(exitCodes.success);
    expect(sent.map((request) => request.body)).toStrictEqual([{ section }]);
    expect(output.stdout[1]).toBe(
      "  section: .card[title='\\u202eevil\\u009b']",
    );
  });

  it("says when a capture derived no blueprint", async () => {
    const output = recorder();

    await runCli(
      ["capture", "s1"],
      output,
      recording([], "secret-token", 201, { ...snapshot, blueprintId: null }),
    );

    expect(output.stdout.at(-1)).toBe("  no blueprint derived");
  });

  describe("blueprint get", () => {
    const zero = (keys: string[]) =>
      Object.fromEntries(keys.map((key) => [key, 0]));
    // C1 CSI, a bidirectional override and DEL in page text.
    const title = `Shop\u009b31m \u202eevil\u007f`;
    const version1 = {
      schemaVersion: 1,
      kind: "reference",
      id: "01890000-0000-7000-a000-000000000009",
      projectId: project.id,
      referenceId: null,
      revision: 1,
      target: {
        url: "https://app.example/app",
        title,
        language: "en",
        viewport: { width: 1280, height: 800 },
        capturedAt: "2026-11-30T12:00:00.000Z",
        state: "default",
      },
      structure: {
        headings: [],
        landmarks: {
          elements: zero([
            "header",
            "nav",
            "main",
            "aside",
            "footer",
            "form",
            "section",
            "article",
          ]),
          roles: zero([
            "banner",
            "navigation",
            "main",
            "complementary",
            "contentinfo",
            "form",
            "region",
            "search",
          ]),
        },
        links: {
          total: 0,
          sameOrigin: 0,
          otherOrigin: 0,
          nonHttp: 0,
          sameOriginPaths: [],
        },
        images: { total: 0, withoutAlt: 0 },
        forms: {
          total: 0,
          fields: zero([
            "text",
            "search",
            "email",
            "url",
            "tel",
            "password",
            "number",
            "range",
            "date",
            "datetime-local",
            "month",
            "week",
            "time",
            "color",
            "checkbox",
            "radio",
            "file",
            "hidden",
            "select",
            "textarea",
          ]),
          buttons: 0,
        },
      },
      style: {
        colors: [],
        fontFamilies: [],
        fontSizes: [],
        fontWeights: [],
        samples: [],
      },
      coverage: {
        pages: 1,
        viewports: [{ width: 1280, height: 800 }],
        states: ["default"],
        notCovered: ["other_pages"],
      },
      limitations: [],
      provenance: {
        snapshotId: snapshot.id,
        evidence: [],
        producer: { name: "velltric", version: "0.1.0" },
        derivedAt: "2026-11-30T12:00:01.000Z",
      },
    };
    // Schema version 2 adds the layout and version 3 the tokens, whose values
    // also come from the page.
    const blueprint = {
      ...version1,
      schemaVersion: 3,
      layout: {
        page: { width: 1280, height: 2400, horizontalOverflow: false },
        regions: [
          {
            element: "header",
            box: { x: 0, y: 0, width: 1280, height: 60 },
            display: "flex",
            position: "sticky",
          },
        ],
        display: zero([
          "block",
          "inline",
          "inline-block",
          "flex",
          "inline-flex",
          "grid",
          "inline-grid",
          "table",
          "other",
        ]),
        positioned: zero(["relative", "absolute", "fixed", "sticky"]),
        containers: [],
        spacing: {
          margin: [],
          padding: [{ value: "16px\u202e", uses: 2 }],
          gap: [],
        },
        breakpoints: [{ feature: "min-width", width: "48em", conditions: 1 }],
      },
      tokens: {
        colors: { text: [], background: [], border: [] },
        typography: [],
        spacing: [],
        radii: [],
        borderWidths: [],
        shadows: [],
        customProperties: [{ name: "--brand", value: "#2563eb\u009b" }],
      },
    };

    it("prints the newest blueprint, or one snapshot's, as JSON with page text escaped", async () => {
      const output = recorder();
      const sent: Sent[] = [];

      const codes = [
        await runCli(
          ["blueprint", "get", project.id],
          output,
          recording(sent, "secret-token", 200, blueprint),
        ),
        await runCli(
          ["--json", "blueprint", "get", project.id, "--snapshot", snapshot.id],
          output,
          recording(sent, "secret-token", 200, blueprint),
        ),
      ];

      expect(codes).toStrictEqual([exitCodes.success, exitCodes.success]);
      expect(sent.map((request) => request.url)).toStrictEqual([
        `http://127.0.0.1:43210/api/v1/projects/${project.id}/blueprint`,
        `http://127.0.0.1:43210/api/v1/projects/${project.id}/blueprint?snapshotId=${snapshot.id}`,
      ]);
      const [pretty = "", compact = ""] = output.stdout;
      expect(JSON.parse(pretty)).toStrictEqual(blueprint);
      expect(pretty).toContain('\n  "schemaVersion": 3,');
      expect(JSON.parse(compact)).toStrictEqual(blueprint);
      expect(compact).not.toContain("\n");
      for (const printed of [pretty, compact]) {
        expect(printed).not.toMatch(/[\u007f-\u009f\u202e]/);
        expect(printed).toContain("Shop\\u009b31m \\u202eevil\\u007f");
        expect(printed).toContain("16px\\u202e");
        expect(printed).toContain("#2563eb\\u009b");
      }
    });

    it("prints a blueprint stored as schema version 1, which has no layout", async () => {
      const output = recorder();

      const code = await runCli(
        ["--json", "blueprint", "get", project.id],
        output,
        recording([], "secret-token", 200, version1),
      );

      expect(code).toBe(exitCodes.success);
      expect(JSON.parse(output.stdout.join(""))).toStrictEqual(version1);
    });

    it("prints it as Markdown with --markdown, with control and direction characters escaped", async () => {
      const output = recorder();
      const accepted: (string | null)[] = [];
      const markdown = `# Reference blueprint\n\n- Title: Shop${String.fromCharCode(0x1b)}[31m ${String.fromCharCode(0x202e)}evil\n`;
      const connection = () =>
        Promise.resolve({
          dataDirectory: "/d",
          port: 1,
          instanceId: "i",
          client: new VelltricClient({
            baseUrl: "http://127.0.0.1:43210/api/v1",
            token: "secret-token",
            fetch: (_input, init) => {
              accepted.push(new Headers(init?.headers).get("accept"));
              return Promise.resolve(
                new Response(markdown, {
                  headers: { "content-type": "text/markdown; charset=utf-8" },
                }),
              );
            },
          }),
        });

      const code = await runCli(
        ["blueprint", "get", project.id, "--markdown"],
        output,
        connection,
      );
      const refused = await runCli(
        ["--json", "blueprint", "get", project.id, "--markdown"],
        output,
        connection,
      );

      expect([code, refused]).toStrictEqual([
        exitCodes.success,
        exitCodes.failure,
      ]);
      expect(accepted).toStrictEqual(["text/markdown"]);
      expect(output.stdout).toStrictEqual([
        "# Reference blueprint\n\n- Title: Shop\\u001b[31m \\u202eevil",
      ]);
      expect(output.stderr).toStrictEqual([
        "Choose either --json or --markdown.",
      ]);
    });

    it("reads the newest blueprint at a viewport, as JSON or Markdown", async () => {
      const output = recorder();
      const sent: Sent[] = [];

      await runCli(
        ["blueprint", "get", project.id, "--viewport", "mobile"],
        output,
        recording(sent, "secret-token", 200, blueprint),
      );
      const refused = await runCli(
        ["blueprint", "get", project.id, "--viewport", "watch"],
        output,
        recording(sent, "secret-token", 200, blueprint),
      );

      expect(sent.map((request) => request.url)).toStrictEqual([
        `http://127.0.0.1:43210/api/v1/projects/${project.id}/blueprint?viewport=mobile`,
      ]);
      expect(refused).toBe(exitCodes.usage);
    });

    it("exits with 5 when there is no blueprint", async () => {
      const output = recorder();

      const code = await runCli(
        ["blueprint", "get", project.id],
        output,
        recording([], "secret-token", 404, {
          error: {
            code: "blueprint_not_found",
            message: "The blueprint does not exist.",
          },
        }),
      );

      expect(code).toBe(exitCodes.apiError);
      expect(output.stderr).toStrictEqual([
        "The blueprint does not exist. (blueprint_not_found)",
      ]);
    });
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

  it("shows the daemon status, what it can do and its limits", async () => {
    const output = recorder();
    const requested: string[] = [];

    const code = await runCli(
      ["status"],
      output,
      connectionWith((_method, url) => {
        requested.push(url);
        return json(200, {
          status: "ok",
          instanceId: "instance",
          version: "1.2.3",
          schemaVersion: 7,
          capabilities: {
            scanProfiles: ["quick", "deep", "custom"],
            profileViewports: {
              quick: ["desktop"],
              deep: ["mobile", "tablet", "desktop"],
            },
            evidenceKinds: ["screenshot", "dom", "css"],
            blueprintSchemaVersions: [1, 2, 3, 4, 5, 6],
            viewports: ["mobile", "tablet", "desktop"],
            events: false,
          },
          limits: {
            openSessions: 4,
            sessionIdleSeconds: 900,
            runningJobs: 2,
            waitingJobs: 20,
            jobSeconds: 120,
            viewportsPerScan: 3,
            customViewport: {
              minWidth: 320,
              maxWidth: 3840,
              minHeight: 320,
              maxHeight: 2160,
            },
            screenshotBytes: 20 * 1024 * 1024,
            domBytes: 10 * 1024 * 1024,
            cssBytes: 10 * 1024 * 1024,
            blueprintBytes: 256 * 1024,
          },
          usage: {
            projects: 2,
            snapshots: 7,
            artifactFiles: 15,
            artifactBytes: 3 * 1024 * 1024,
            databaseBytes: 1024 * 1024,
          },
        });
      }),
    );

    expect(code).toBe(exitCodes.success);
    expect(requested).toStrictEqual([
      "http://127.0.0.1:43210/api/v1/service/status",
    ]);
    expect(output.stdout).toStrictEqual([
      "Velltric daemon is running: version 1.2.3, instance instance, port 43210.",
      "  database schema 7; evidence: screenshot, dom, css; blueprint schema 1, 2, 3, 4, 5, 6; viewports: mobile, tablet, desktop; events: no",
      "  scan profiles: quick, deep, custom; quick: desktop; deep: mobile, tablet, desktop; custom: up to 3 viewports, named or sized 320 to 3840 wide and 320 to 2160 high",
      "  limits: 4 sessions, idle 15 min; 2 running and 20 waiting jobs of 120 s at most per viewport; screenshot 20 MB, HTML 10 MB, CSS 10 MB, blueprint 256 KiB",
      "  stored: 2 projects, 7 snapshots, 15 evidence files (3 MB), database 1 MB",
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
