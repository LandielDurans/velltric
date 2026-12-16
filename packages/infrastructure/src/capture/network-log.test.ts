import { blueprintLimits } from "@velltric/core";
import { EventEmitter } from "node:events";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import type { CDPSession } from "playwright-core";
import { describe, expect, it } from "vitest";

import { loggedUrlLength, NetworkLog } from "./network-log.js";

/** A DevTools session that records what is sent and emits what a test says. */
function fakeSession() {
  const events = new EventEmitter();
  const sent: [string, unknown][] = [];
  const session = {
    on: (name: string, listener: (event: unknown) => void) => {
      events.on(name, listener);
      return session;
    },
    send: (method: string, params: unknown) => {
      sent.push([method, params]);
      return Promise.resolve({});
    },
  };
  return {
    session: session as unknown as CDPSession,
    sent,
    emit: (name: string, event: unknown) => events.emit(name, event),
  };
}

async function started() {
  const fake = fakeSession();
  const log = new NetworkLog();
  await log.attach(fake.session);
  log.start();
  return { ...fake, log };
}

const response = (
  url: string,
  fields: Record<string, unknown> = {},
): Record<string, unknown> => ({
  url,
  status: 200,
  headers: {},
  mimeType: "text/html",
  protocol: "http/1.1",
  encodedDataLength: 120,
  ...fields,
});

const sent = (
  emit: (name: string, event: unknown) => unknown,
  requestId: string,
  url: string,
  fields: Record<string, unknown> = {},
) =>
  emit("Network.requestWillBeSent", {
    requestId,
    request: { url },
    type: "Document",
    ...fields,
  });

describe("NetworkLog", () => {
  it("asks the browser to keep no body", async () => {
    const { sent: commands } = await started();

    expect(commands).toStrictEqual([
      ["Network.enable", { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }],
    ]);
  });

  it("reads nothing outside a navigation, and forgets the last one at each start", async () => {
    const fake = fakeSession();
    const log = new NetworkLog();
    await log.attach(fake.session);

    sent(fake.emit, "1", "https://app.example/");
    expect(log.read()).toBeUndefined();

    log.start();
    sent(fake.emit, "2", "https://app.example/a");
    log.start();
    sent(fake.emit, "3", "https://app.example/b");
    expect(log.read()?.requests.map((request) => request.url)).toStrictEqual([
      "https://app.example/b",
    ]);

    log.stop();
    sent(fake.emit, "4", "https://app.example/c");
    expect(log.read()).toBeUndefined();
    log.refuseSocket("wss://app.example/socket");
    log.start();
    expect(log.read()).toStrictEqual({ requests: [], truncated: false });

    log.start();
    sent(fake.emit, "5", "https://app.example/d");
    log.stop();
    sent(fake.emit, "6", "https://app.example/e");
    expect(log.read()).toBeUndefined();
  });

  it("records a request's type, status, protocol, MIME type and transferred bytes", async () => {
    const { emit, log } = await started();

    sent(emit, "1", "https://app.example/", { type: "Stylesheet" });
    sent(emit, "2", "https://app.example/b", { type: undefined });
    emit("Network.responseReceived", {
      requestId: "1",
      response: response("https://app.example/", {
        mimeType: "text/css",
        protocol: "h2",
      }),
    });
    emit("Network.loadingFinished", { requestId: "1", encodedDataLength: 900 });
    emit("Network.responseReceived", {
      requestId: "2",
      response: response("https://app.example/b", {
        protocol: undefined,
        status: 404,
      }),
    });

    expect(log.read()).toStrictEqual({
      requests: [
        {
          url: "https://app.example/",
          type: "Stylesheet",
          outcome: "finished",
          status: 200,
          protocol: "h2",
          mimeType: "text/css",
          bytes: 900,
          redirect: false,
        },
        {
          url: "https://app.example/b",
          type: "Other",
          outcome: "pending",
          status: 404,
          protocol: "",
          mimeType: "text/html",
          bytes: 120,
          redirect: false,
        },
      ],
      truncated: false,
    });
  });

  it("records each redirect hop as a finished request of its own", async () => {
    const { emit, log } = await started();

    sent(emit, "1", "https://app.example/old");
    sent(emit, "1", "https://app.example/new", {
      redirectResponse: response("https://app.example/old", {
        status: 301,
        mimeType: "",
        encodedDataLength: 80,
      }),
    });
    emit("Network.loadingFinished", { requestId: "1", encodedDataLength: 500 });

    expect(log.read()?.requests).toStrictEqual([
      {
        url: "https://app.example/old",
        type: "Document",
        outcome: "finished",
        status: 301,
        protocol: "http/1.1",
        mimeType: "",
        bytes: 80,
        redirect: true,
      },
      {
        url: "https://app.example/new",
        type: "Document",
        outcome: "finished",
        status: null,
        protocol: "",
        mimeType: "",
        bytes: 500,
        redirect: false,
      },
    ]);
  });

  it("tells requests the scope refused from those that failed", async () => {
    const { emit, log } = await started();

    for (const id of ["1", "2", "3", "4"]) {
      sent(emit, id, `https://app.example/${id}`);
    }
    emit("Network.loadingFailed", {
      requestId: "1",
      errorText: "net::ERR_BLOCKED_BY_CLIENT.Inspector",
      blockedReason: "inspector",
    });
    emit("Network.loadingFailed", {
      requestId: "2",
      errorText: "net::ERR_BLOCKED_BY_CLIENT",
    });
    emit("Network.loadingFailed", {
      requestId: "3",
      errorText: "net::ERR_TUNNEL_CONNECTION_FAILED",
    });
    emit("Network.loadingFailed", {
      requestId: "4",
      errorText: "net::ERR_ABORTED",
      blockedReason: "inspector",
    });

    expect(log.read()?.requests.map((request) => request.outcome)).toEqual([
      "refused",
      "refused",
      "failed",
      "refused",
    ]);
  });

  it("takes the guard's answers only on plain HTTP, and keeps them", async () => {
    const { emit, log } = await started();
    const answered = (id: string, url: string, header: string) => {
      sent(emit, id, url);
      emit("Network.responseReceived", {
        requestId: id,
        response: response(url, {
          status: 403,
          headers: { [header]: "no_matching_grant" },
        }),
      });
      emit("Network.loadingFinished", { requestId: id, encodedDataLength: 9 });
      emit("Network.loadingFailed", { requestId: id, errorText: "late" });
    };

    answered("1", "http://app.example/a", "X-Velltric-Blocked");
    answered("2", "http://app.example/b", "x-velltric-unreachable");
    answered("3", "https://app.example/c", "x-velltric-blocked");
    answered("4", "http://app.example/d", "x-other");

    expect(
      log.read()?.requests.map((request) => [request.outcome, request.bytes]),
    ).toStrictEqual([
      ["refused", 120],
      ["failed", 120],
      ["finished", 9],
      ["finished", 9],
    ]);
  });

  it("ignores what it is told of requests it does not hold", async () => {
    const { emit, log } = await started();

    emit("Network.responseReceived", {
      requestId: "9",
      response: response("https://app.example/"),
    });
    emit("Network.loadingFinished", { requestId: "9", encodedDataLength: 1 });
    emit("Network.loadingFailed", { requestId: "9", errorText: "x" });
    emit("Network.webSocketHandshakeResponseReceived", {
      requestId: "9",
      response: { status: 101 },
    });
    emit("Network.webSocketFrameError", { requestId: "9" });
    sent(emit, "9", "https://app.example/", {
      redirectResponse: response("https://app.example/x", { status: 302 }),
    });

    expect(log.read()?.requests).toHaveLength(1);
    expect(log.read()?.requests[0]?.redirect).toBe(false);
  });

  it("records WebSockets with http or https, those refused and those that failed", async () => {
    const { emit, log } = await started();

    emit("Network.webSocketCreated", {
      requestId: "1",
      url: "wss://app.example/live",
    });
    emit("Network.webSocketCreated", {
      requestId: "2",
      url: "ws://app.example/broken",
    });
    emit("Network.webSocketCreated", {
      requestId: "3",
      url: "WS://app.example/waiting",
    });
    emit("Network.webSocketHandshakeResponseReceived", {
      requestId: "1",
      response: { status: 101 },
    });
    emit("Network.webSocketFrameError", { requestId: "1" });
    emit("Network.webSocketFrameError", { requestId: "2" });
    log.refuseSocket("ws://app.example/admin");

    expect(
      log
        .read()
        ?.requests.map((request) => [
          request.url,
          request.type,
          request.outcome,
          request.status,
          request.bytes,
        ]),
    ).toStrictEqual([
      ["https://app.example/live", "WebSocket", "finished", 101, 0],
      ["http://app.example/broken", "WebSocket", "failed", null, 0],
      ["http://app.example/waiting", "WebSocket", "pending", null, 0],
      ["http://app.example/admin", "WebSocket", "refused", null, 0],
    ]);
  });

  it("keeps at most the bound of requests, and says that it left others out", async () => {
    const atBound = await started();
    for (let at = 0; at < blueprintLimits.networkRequests; at += 1) {
      sent(atBound.emit, String(at), `https://app.example/${String(at)}`);
    }
    expect(atBound.log.read()?.truncated).toBe(false);

    const { emit, log } = await started();
    for (let at = 0; at < blueprintLimits.networkRequests; at += 1) {
      sent(emit, String(at), `https://app.example/${String(at)}`);
    }

    // The last request kept is redirected: its next hop is left out, and
    // what the browser says of it afterwards is not taken as the hop's.
    const last = String(blueprintLimits.networkRequests - 1);
    sent(emit, last, "https://app.example/next", {
      redirectResponse: response("https://app.example/last", { status: 302 }),
    });
    emit("Network.responseReceived", {
      requestId: last,
      response: response("https://app.example/next", { status: 200 }),
    });
    emit("Network.loadingFinished", {
      requestId: last,
      encodedDataLength: 7,
    });
    log.refuseSocket("ws://app.example/socket");

    const read = log.read();
    expect(read?.truncated).toBe(true);
    expect(read?.requests).toHaveLength(blueprintLimits.networkRequests);
    expect(read?.requests.at(-1)).toMatchObject({
      outcome: "finished",
      status: 302,
      redirect: true,
      bytes: 120,
    });
  });

  it("ends a navigation's log at its first read, which every later read returns", async () => {
    const { emit, log } = await started();
    sent(emit, "1", "https://app.example/");

    const first = log.read();
    emit("Network.loadingFinished", { requestId: "1", encodedDataLength: 5 });
    sent(emit, "2", "https://app.example/hover.png");
    log.refuseSocket("ws://app.example/socket");

    expect(first?.requests).toHaveLength(1);
    expect(first?.requests[0]?.outcome).toBe("pending");
    expect(log.read()).toBe(first);

    log.start();
    sent(emit, "3", "https://app.example/next");
    expect(log.read()?.requests.map((request) => request.url)).toStrictEqual([
      "https://app.example/next",
    ]);
    log.stop();
    expect(log.read()).toBeUndefined();
  });

  it("keeps URLs without query or fragment, bounded, and of data: and blob: URLs the scheme", async () => {
    const { emit, log } = await started();
    const long = `https://app.example/assets/${"a".repeat(loggedUrlLength)}`;

    sent(emit, "1", "https://app.example/a?token=private#more");
    sent(emit, "2", "https://app.example/b#private?x");
    sent(emit, "3", long);
    sent(emit, "4", `data:image/png;base64,${"A".repeat(10_000)}`);
    sent(emit, "5", "BLOB:https://app.example/private-id");
    emit("Network.webSocketCreated", {
      requestId: "6",
      url: "wss://app.example/live?key=private",
    });
    emit("Network.responseReceived", {
      requestId: "1",
      response: response("https://app.example/a?token=private", {
        mimeType: "x".repeat(10_000),
      }),
    });

    const requests = log.read()?.requests;
    expect(requests?.map((request) => request.url)).toStrictEqual([
      "https://app.example/a",
      "https://app.example/b",
      "https://app.example/assets/",
      "data:",
      "blob:",
      "https://app.example/live",
    ]);
    expect(requests?.[0]?.mimeType).toHaveLength(200);
    expect(JSON.stringify(requests)).not.toContain("private");
  });

  it("keeps no path segment in part when it cuts a URL", async () => {
    const { emit, log } = await started();
    const head = `https://app.example/${"b".repeat(loggedUrlLength - 60)}`;

    sent(emit, "1", `${head}/${"c".repeat(80)}`);
    sent(emit, "2", `${head}/${"d".repeat(20)}?${"e".repeat(80)}`);

    expect(log.read()?.requests.map((request) => request.url)).toStrictEqual([
      `${head}/`,
      `${head}/${"d".repeat(20)}`,
    ]);
  });

  it(
    "holds no more of a long URL or MIME type than it keeps",
    { timeout: 30_000 },
    async () => {
      setFlagsFromString("--expose-gc");
      const gc = runInNewContext("gc") as () => void;
      const { emit, log } = await started();
      const size = 1024 * 1024;
      const count = 32;

      gc();
      const before = process.memoryUsage().heapUsed;
      for (let index = 0; index < count; index += 1) {
        // Parsed as the protocol's messages are, so each string is whole.
        const { url, mimeType } = JSON.parse(
          JSON.stringify({
            url: `https://app.example/${String(index)}?${"q".repeat(size)}`,
            mimeType: `text/${"m".repeat(size)}`,
          }),
        ) as { url: string; mimeType: string };
        sent(emit, String(index), url);
        emit("Network.responseReceived", {
          requestId: String(index),
          response: response(url, { mimeType }),
        });
      }
      const requests = log.read()?.requests;
      gc();
      const held = process.memoryUsage().heapUsed - before;

      expect(requests).toHaveLength(count);
      expect(held).toBeLessThan((count * size) / 4);
    },
  );
});
