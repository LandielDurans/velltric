import type { ScopeDecision, ScopeGate } from "@velltric/core";
import { createServer, request, type Server } from "node:http";
import { connect } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import {
  blockedHeader,
  NetworkGuard,
  parseAuthority,
  unreachableHeader,
} from "./network-guard.js";

const closers: (() => unknown)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) {
    await close();
  }
});

/** A site on 127.0.0.1 that records the requests it receives. */
async function site(): Promise<{
  port: number;
  hits: string[];
  connections: () => Promise<number>;
}> {
  const hits: string[] = [];
  const server: Server = createServer((incoming, response) => {
    hits.push(`${incoming.headers.host ?? ""} ${incoming.url ?? ""}`);
    // A site may send anything, including the guard's own headers.
    response.writeHead(200, {
      "content-type": "text/plain",
      [blockedHeader]: "no_matching_grant",
      [unreachableHeader]: "1",
      "keep-alive": "timeout=60",
    });
    response.end("site");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(
    () => new Promise((resolve) => server.close(resolve)),
    () => {
      server.closeAllConnections();
    },
  );
  const address = server.address();
  return {
    port: typeof address === "object" && address !== null ? address.port : 0,
    hits,
    connections: () =>
      new Promise((resolve) => {
        server.getConnections((_error, count) => {
          resolve(count);
        });
      }),
  };
}

const allow = (addresses: string[]): ScopeDecision => ({
  allowed: true,
  reason: "granted",
  addresses,
});
const deny: ScopeDecision = { allowed: false, reason: "no_matching_grant" };

/** A gate that allows the URLs and authorities listed, with fixed addresses. */
function gate(rules: {
  urls?: Record<string, string[]>;
  tunnels?: Record<string, string[]>;
}): ScopeGate & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    checkUrl: (url) => {
      asked.push(`url ${url}`);
      const addresses = rules.urls?.[url];
      return Promise.resolve(addresses === undefined ? deny : allow(addresses));
    },
    checkConnection: (host, port) => {
      asked.push(`connect ${host}:${String(port)}`);
      const addresses = rules.tunnels?.[`${host}:${String(port)}`];
      return Promise.resolve(addresses === undefined ? deny : allow(addresses));
    },
    covers: () => true,
  };
}

async function guardWith(rules: Parameters<typeof gate>[0]) {
  const scope = gate(rules);
  const guard = await NetworkGuard.start(scope, { connectTimeout: 3_000 });
  closers.push(() => guard.close());
  return { guard, scope };
}

/** Sends a plain request through the guard, as a browser does. */
function viaGuard(
  guard: NetworkGuard,
  url: string,
): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const sent = request(
      {
        host: "127.0.0.1",
        port: guard.port,
        path: url,
        headers: { host: target.host, "proxy-connection": "keep-alive" },
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (body += chunk));
        response.on("end", () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body,
          });
        });
      },
    );
    sent.on("error", reject);
    sent.end();
  });
}

/** Opens a tunnel through the guard and returns its status line and socket. */
function tunnel(guard: NetworkGuard, authority: string) {
  return new Promise<{ head: string; socket: ReturnType<typeof connect> }>(
    (resolve, reject) => {
      const socket = connect({ host: "127.0.0.1", port: guard.port }, () => {
        socket.write(
          `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`,
        );
      });
      let received = "";
      const onData = (chunk: Buffer) => {
        received += chunk.toString("latin1");
        if (received.includes("\r\n\r\n")) {
          socket.off("data", onData);
          resolve({ head: received, socket });
        }
      };
      socket.on("data", onData);
      socket.on("error", reject);
      closers.push(() => {
        socket.destroy();
      });
    },
  );
}

describe("NetworkGuard, plain requests", () => {
  it("forwards an allowed request to the checked address, never resolving the name", async () => {
    const target = await site();
    const url = `http://app.invalid:${String(target.port)}/app?q=1`;
    const { guard } = await guardWith({ urls: { [url]: ["127.0.0.1"] } });

    const response = await viaGuard(guard, url);

    expect(response.status).toBe(200);
    expect(response.body).toBe("site");
    expect(target.hits).toStrictEqual([
      `app.invalid:${String(target.port)} /app?q=1`,
    ]);
    expect(guard.refusals).toBe(0);
  });

  it("never passes the guard's headers on from a site, and closes each upstream connection", async () => {
    const target = await site();
    const url = `http://app.invalid:${String(target.port)}/`;
    const { guard } = await guardWith({ urls: { [url]: ["127.0.0.1"] } });

    const answers = [];
    for (let index = 0; index < 5; index += 1) {
      answers.push(await viaGuard(guard, url));
    }
    await new Promise((resolve) => setTimeout(resolve, 200));

    for (const answer of answers) {
      expect(answer.status).toBe(200);
      expect(answer.headers[blockedHeader]).toBeUndefined();
      expect(answer.headers[unreachableHeader]).toBeUndefined();
    }
    expect(await target.connections()).toBe(0);
  });

  it("refuses a denied request without contacting anything", async () => {
    const target = await site();
    const url = `http://127.0.0.1:${String(target.port)}/admin`;
    const { guard } = await guardWith({});

    const response = await viaGuard(guard, url);

    expect(response.status).toBe(403);
    expect(response.headers[blockedHeader]).toBe("no_matching_grant");
    expect(target.hits).toStrictEqual([]);
    expect(guard.refusals).toBe(1);
    expect(guard.lastRefusal).toBe("no_matching_grant");
  });

  it("tries the checked addresses in order", async () => {
    const target = await site();
    const url = `http://app.invalid:${String(target.port)}/`;
    const { guard } = await guardWith({
      urls: { [url]: ["127.0.0.2", "127.0.0.1"] },
    });

    expect((await viaGuard(guard, url)).status).toBe(200);
  });

  it("answers 502, not a refusal, when no checked address answers", async () => {
    // A port that was free a moment ago: nothing answers there.
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const probed = probe.address();
    await new Promise((resolve) => probe.close(resolve));
    const port =
      typeof probed === "object" && probed !== null ? probed.port : 0;
    const url = `http://app.invalid:${String(port)}/`;
    const { guard } = await guardWith({ urls: { [url]: ["127.0.0.1"] } });

    const response = await viaGuard(guard, url);

    expect(response.status).toBe(502);
    expect(response.headers[unreachableHeader]).toBe("1");
    expect(response.headers[blockedHeader]).toBeUndefined();
    expect(guard.refusals).toBe(0);
  });

  it("refuses a plain request for an https URL", async () => {
    const { guard, scope } = await guardWith({});

    const response = await viaGuard(guard, "https://app.invalid/");

    expect(response.status).toBe(403);
    expect(response.headers[blockedHeader]).toBe("invalid_url");
    expect(scope.asked).toStrictEqual([]);
  });
});

describe("NetworkGuard, tunnels", () => {
  it("opens an allowed tunnel to the checked address", async () => {
    const target = await site();
    const { guard, scope } = await guardWith({
      tunnels: { [`app.invalid:${String(target.port)}`]: ["127.0.0.1"] },
    });

    const { head, socket } = await tunnel(
      guard,
      `APP.invalid:${String(target.port)}`,
    );
    const answer = new Promise<string>((resolve) => {
      let text = "";
      socket.on("data", (chunk: Buffer) => {
        text += chunk.toString("latin1");
        if (text.includes("site")) resolve(text);
      });
    });
    socket.write(
      "GET /through HTTP/1.1\r\nHost: app.invalid\r\nConnection: close\r\n\r\n",
    );

    expect(head.startsWith("HTTP/1.1 200")).toBe(true);
    expect(await answer).toContain("200 OK");
    expect(scope.asked).toStrictEqual([
      `connect app.invalid:${String(target.port)}`,
    ]);
    expect(target.hits).toStrictEqual(["app.invalid /through"]);
  });

  it.each([
    ["a denied authority", "other.invalid:443", "no_matching_grant"],
    ["an authority without a port", "other.invalid", "invalid_url"],
    ["a port out of range", "other.invalid:70000", "invalid_url"],
    ["credentials", "user@other.invalid:443", "no_matching_grant"],
  ])("refuses %s", async (_description, authority, reason) => {
    const { guard } = await guardWith({});

    const { head } = await tunnel(guard, authority);

    expect(head.startsWith("HTTP/1.1 403")).toBe(true);
    expect(head).toContain(`${blockedHeader}: ${reason}`);
    expect(guard.refusals).toBe(1);
  });

  it("ends open tunnels when it closes", async () => {
    const target = await site();
    const { guard } = await guardWith({
      tunnels: { [`app.invalid:${String(target.port)}`]: ["127.0.0.1"] },
    });
    const { socket } = await tunnel(
      guard,
      `app.invalid:${String(target.port)}`,
    );
    const closed = new Promise((resolve) => socket.once("close", resolve));

    await guard.close();

    await closed;
  });
});

describe("NetworkGuard, revalidation", () => {
  /** A gate whose answer for tunnels can change between calls. */
  function changingGate(): ScopeGate & { answer: ScopeDecision } {
    const gate = {
      answer: allow(["127.0.0.1"]),
      checkUrl: () => Promise.resolve(gate.answer),
      checkConnection: () => Promise.resolve(gate.answer),
      covers: () => true,
    };
    return gate;
  }

  async function openTunnel() {
    const target = await site();
    const gate = changingGate();
    const guard = await NetworkGuard.start(gate, { connectTimeout: 3_000 });
    closers.push(() => guard.close());
    const { head, socket } = await tunnel(
      guard,
      `app.invalid:${String(target.port)}`,
    );
    expect(head.startsWith("HTTP/1.1 200")).toBe(true);
    const closed = new Promise<boolean>((resolve) => {
      socket.once("close", () => {
        resolve(true);
      });
      setTimeout(() => {
        resolve(false);
      }, 1_000);
    });
    return { guard, gate, closed };
  }

  it("keeps a connection the scope still allows at the same address", async () => {
    const { guard, closed } = await openTunnel();

    await guard.revalidate();

    expect(await closed).toBe(false);
    expect(guard.openConnections).toBe(1);
  });

  it("closes a connection the scope no longer allows", async () => {
    const { guard, gate, closed } = await openTunnel();
    gate.answer = deny;

    await guard.revalidate();

    expect(await closed).toBe(true);
    expect(guard.openConnections).toBe(0);
  });

  it("closes a connection whose address the new decision does not include", async () => {
    const { guard, gate, closed } = await openTunnel();
    gate.answer = allow(["127.0.0.2"]);

    await guard.revalidate();

    expect(await closed).toBe(true);
  });
});

describe("NetworkGuard, revalidation races and cut answers", () => {
  /** A gate that answers after `delay` milliseconds with its current answer. */
  function slowGate(delay: number): ScopeGate & { answer: ScopeDecision } {
    // Each decision is the answer at the time it was asked for, delivered
    // `delay` milliseconds later, as a resolution in progress would be.
    const later = (): Promise<ScopeDecision> => {
      const answer = gate.answer;
      return new Promise((resolve) =>
        setTimeout(() => {
          resolve(answer);
        }, delay),
      );
    };
    const gate = {
      answer: allow(["127.0.0.1"]),
      checkUrl: later,
      checkConnection: later,
      covers: () => true,
    };
    return gate;
  }

  it("refuses a tunnel whose decision was pending when the scope shrank", async () => {
    const target = await site();
    const gate = slowGate(200);
    const guard = await NetworkGuard.start(gate, { connectTimeout: 3_000 });
    closers.push(() => guard.close());

    const opening = tunnel(guard, `app.invalid:${String(target.port)}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The first decision is already under way and still allows; the scope
    // shrinks before the tunnel is established.
    setTimeout(() => {
      gate.answer = deny;
      void guard.revalidate();
    }, 100);
    const { head } = await opening;

    expect(head.startsWith("HTTP/1.1 403")).toBe(true);
    // The upstream socket it had opened is destroyed and leaves the count.
    for (let wait = 0; wait < 20 && guard.openConnections > 0; wait += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(guard.openConnections).toBe(0);
  });

  it("refuses a plain request whose decision was pending when the scope shrank", async () => {
    const target = await site();
    const gate = slowGate(200);
    const guard = await NetworkGuard.start(gate, { connectTimeout: 3_000 });
    closers.push(() => guard.close());

    const answer = viaGuard(
      guard,
      `http://app.invalid:${String(target.port)}/`,
    );
    setTimeout(() => {
      gate.answer = deny;
      void guard.revalidate();
    }, 100);

    expect((await answer).status).toBe(403);
    expect(target.hits).toStrictEqual([]);
  });

  it("ends the browser's side of an answer cut by a revalidation", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/plain" });
      response.write("first part");
      // Never ends on its own.
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    closers.push(
      () => new Promise((resolve) => server.close(resolve)),
      () => {
        server.closeAllConnections();
      },
    );
    const address = server.address();
    const port =
      typeof address === "object" && address !== null ? address.port : 0;
    const gate = slowGate(0);
    const guard = await NetworkGuard.start(gate, { connectTimeout: 3_000 });
    closers.push(() => guard.close());

    const ended = new Promise<string>((resolve) => {
      const sent = request(
        {
          host: "127.0.0.1",
          port: guard.port,
          path: `http://app.invalid:${String(port)}/stream`,
          headers: { host: `app.invalid:${String(port)}` },
        },
        (response) => {
          response.once("data", () => {
            gate.answer = deny;
            void guard.revalidate();
          });
          response.on("error", () => {
            resolve("error");
          });
          response.once("close", () => {
            resolve("closed");
          });
          response.resume();
        },
      );
      sent.on("error", () => {
        resolve("error");
      });
      sent.end();
      setTimeout(() => {
        resolve("still open");
      }, 2_000);
    });

    expect(await ended).not.toBe("still open");
  });
});

describe("parseAuthority", () => {
  it.each([
    ["app.example:443", { host: "app.example", port: 443 }],
    ["[::1]:8080", { host: "[::1]", port: 8080 }],
    ["App.Example:80", { host: "app.example", port: 80 }],
    ["app.example", undefined],
    ["app.example:0", undefined],
    ["app.example:65536", undefined],
    ["::1:80", undefined],
    ["a:b:80", undefined],
    ["", undefined],
  ])("parses %j", (text, expected) => {
    expect(parseAuthority(text)).toStrictEqual(expected);
  });
});
