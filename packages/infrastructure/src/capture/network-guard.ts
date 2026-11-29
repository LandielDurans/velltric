import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  request as httpRequest,
  type Server,
  type ServerResponse,
} from "node:http";
import { connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";

import type {
  ScopeDecision,
  ScopeDenialReason,
  ScopeGate,
} from "@velltric/core";

/** Header the guard puts on a refusal, with the scope reason. */
export const blockedHeader = "x-velltric-blocked";

/** Header the guard puts on its own 502, when no checked address answers. */
export const unreachableHeader = "x-velltric-unreachable";

/** Default bound on connecting to one address, in milliseconds. */
export const defaultConnectTimeout = 10_000;

// Headers meant for the proxy itself or for one connection, never forwarded.
const hopHeaders = new Set([
  "proxy-connection",
  "proxy-authorization",
  "proxy-authenticate",
  "connection",
  "keep-alive",
]);

/** A refused tunnel, recorded so the browser adapter can explain a failure. */
export interface TunnelRefusal {
  /** `host:port` as the browser asked for it, host in lowercase. */
  readonly authority: string;
  readonly reason: ScopeDenialReason;
}

/**
 * A forward proxy on `127.0.0.1` through which one browser sends all its
 * traffic. It is the network boundary of a session:
 *
 * - A plain HTTP request is decided on its full URL with `gate.checkUrl`.
 * - A tunnel (`CONNECT`, used for HTTPS and WebSocket) is decided on its host
 *   and port with `gate.checkConnection`.
 * - An allowed connection goes only to the addresses of its decision, tried
 *   in order; the guard never resolves a name itself.
 * - A refusal answers 403 with the `x-velltric-blocked` header and is counted.
 *   When no checked address answers, the guard answers 502 with the
 *   `x-velltric-unreachable` header. Upstream responses never carry either
 *   header, so the browser adapter can trust them on plain HTTP.
 * - Each forwarded request uses its own upstream connection, closed with the
 *   response. Upgrades on plain requests are refused: browsers tunnel
 *   WebSockets.
 */
export class NetworkGuard {
  readonly #server: Server;
  readonly #gate: ScopeGate;
  readonly #connectTimeout: number;
  readonly #sockets = new Set<Duplex>();
  readonly #tunnelRefusals: TunnelRefusal[] = [];
  #refusals = 0;
  #lastRefusal: ScopeDenialReason | undefined;

  private constructor(server: Server, gate: ScopeGate, connectTimeout: number) {
    this.#server = server;
    this.#gate = gate;
    this.#connectTimeout = connectTimeout;
  }

  /** Starts a guard on `127.0.0.1` with a port chosen by the system. */
  static async start(
    gate: ScopeGate,
    options: { readonly connectTimeout?: number } = {},
  ): Promise<NetworkGuard> {
    const server = createServer();
    const guard = new NetworkGuard(
      server,
      gate,
      options.connectTimeout ?? defaultConnectTimeout,
    );

    server.on("connection", (socket) => {
      guard.#track(socket);
    });
    server.on("request", (request, response) => {
      void guard.#onRequest(request, response);
    });
    server.on("connect", (request, socket, head) => {
      void guard.#onConnect(request, socket, head);
    });
    server.on("upgrade", (_request, socket) => {
      socket.destroy();
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });

    return guard;
  }

  get port(): number {
    const address = this.#server.address();
    return typeof address === "object" && address !== null ? address.port : 0;
  }

  /** How many connections or requests the guard has refused. */
  get refusals(): number {
    return this.#refusals;
  }

  /** The reason of the latest refusal. */
  get lastRefusal(): ScopeDenialReason | undefined {
    return this.#lastRefusal;
  }

  /** The tunnels refused so far, oldest first. */
  get tunnelRefusals(): readonly TunnelRefusal[] {
    return this.#tunnelRefusals;
  }

  /** Stops accepting and ends every open connection. */
  async close(): Promise<void> {
    for (const socket of this.#sockets) {
      socket.destroy();
    }
    await new Promise<void>((resolve) => {
      this.#server.close(() => {
        resolve();
      });
    });
  }

  #track(socket: Duplex): void {
    this.#sockets.add(socket);
    socket.once("close", () => {
      this.#sockets.delete(socket);
    });
  }

  #refuse(decision: ScopeDecision): ScopeDenialReason {
    const reason = decision.allowed ? "no_matching_grant" : decision.reason;
    this.#refusals += 1;
    this.#lastRefusal = reason;
    return reason;
  }

  async #onRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    let target: URL;
    try {
      // Requests to a proxy carry the absolute URL.
      target = new URL(request.url ?? "");
    } catch {
      response.writeHead(400, { connection: "close" }).end();
      return;
    }

    const decision =
      target.protocol === "http:"
        ? await this.#gate.checkUrl(target.href)
        : ({ allowed: false, reason: "invalid_url" } as const);

    if (!decision.allowed) {
      const reason = this.#refuse(decision);
      response
        .writeHead(403, { [blockedHeader]: reason, connection: "close" })
        .end();
      return;
    }

    let upstream: Socket;
    try {
      upstream = await this.#open(decision.addresses, portOf(target, 80));
    } catch {
      response
        .writeHead(502, { [unreachableHeader]: "1", connection: "close" })
        .end();
      return;
    }
    response.once("close", () => {
      upstream.destroy();
    });

    const forwarded = httpRequest(
      {
        createConnection: () => upstream,
        method: request.method ?? "GET",
        path: `${target.pathname}${target.search}`,
        headers: { ...withoutHopHeaders(request.headers), connection: "close" },
        setHost: false,
      },
      (answer) => {
        response.writeHead(
          answer.statusCode ?? 502,
          withoutGuardHeaders(withoutHopHeaders(answer.headers)),
        );
        answer.pipe(response);
      },
    );
    forwarded.on("error", () => {
      if (response.headersSent) {
        response.destroy();
      } else {
        response.writeHead(502, { connection: "close" }).end();
      }
    });
    request.pipe(forwarded);
  }

  async #onConnect(
    request: IncomingMessage,
    client: Duplex,
    head: Buffer,
  ): Promise<void> {
    this.#track(client);
    client.on("error", () => {
      client.destroy();
    });

    const target = parseAuthority(request.url ?? "");
    const decision =
      target === undefined
        ? ({ allowed: false, reason: "invalid_url" } as const)
        : await this.#gate.checkConnection(target.host, target.port);

    if (!decision.allowed || target === undefined) {
      const reason = this.#refuse(decision);
      if (target !== undefined) {
        this.#tunnelRefusals.push({
          authority: `${target.host}:${String(target.port)}`,
          reason,
        });
      }
      client.end(
        `HTTP/1.1 403 Forbidden\r\n${blockedHeader}: ${reason}\r\nConnection: close\r\n\r\n`,
      );
      return;
    }

    let upstream: Socket;
    try {
      upstream = await this.#open(decision.addresses, target.port);
    } catch {
      client.end(
        `HTTP/1.1 502 Bad Gateway\r\n${unreachableHeader}: 1\r\nConnection: close\r\n\r\n`,
      );
      return;
    }

    // The browser may have given up while the decision or the connection was
    // pending.
    if (client.destroyed) {
      upstream.destroy();
      return;
    }

    upstream.once("close", () => client.destroy());
    client.once("close", () => upstream.destroy());
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) {
      upstream.write(head);
    }
    upstream.pipe(client);
    client.pipe(upstream);
  }

  /** Connects to the first of `addresses` that answers, in order. */
  async #open(addresses: readonly string[], port: number): Promise<Socket> {
    for (const address of addresses) {
      try {
        const socket = await this.#connectTo(address, port);
        this.#track(socket);
        return socket;
      } catch {
        // Try the next checked address.
      }
    }

    throw new Error("No checked address could be reached.");
  }

  #connectTo(address: string, port: number): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const socket = connect({ host: address, port });
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error("timeout"));
      }, this.#connectTimeout);
      socket.once("connect", () => {
        clearTimeout(timer);
        socket.removeAllListeners("error");
        socket.on("error", () => socket.destroy());
        resolve(socket);
      });
      socket.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }
}

function portOf(url: URL, fallback: number): number {
  return url.port === "" ? fallback : Number(url.port);
}

/** Splits `host:port` of a `CONNECT` request; IPv6 hosts keep their brackets. */
export function parseAuthority(
  text: string,
): { host: string; port: number } | undefined {
  const match = /^(\[[^\]]+\]|[^:[\]]+):([0-9]{1,5})$/.exec(text);

  if (match === null) {
    return undefined;
  }

  const port = Number(match[2]);

  return port >= 1 && port <= 65535
    ? { host: (match[1] ?? "").toLowerCase(), port }
    : undefined;
}

function withoutHopHeaders(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => !hopHeaders.has(name)),
  );
}

function withoutGuardHeaders(
  headers: IncomingHttpHeaders,
): IncomingHttpHeaders {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => name !== blockedHeader && name !== unreachableHeader,
    ),
  );
}
