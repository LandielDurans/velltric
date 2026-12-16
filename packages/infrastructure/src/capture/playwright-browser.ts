import {
  blockedOriginLimit,
  type Browser,
  type BrowserSession,
  BrowserUnavailableError,
  desktopViewport,
  NavigationFailedError,
  type NavigationOutcome,
  type RawCapture,
  reportedOrigins,
  type ScopeDenialReason,
  type ScopeGate,
  type Viewport,
} from "@velltric/core";
import {
  type CDPSession,
  chromium,
  type Page,
  type Request,
  type Response,
} from "playwright-core";

import { captureTimeout, collectPage } from "./cdp-capture.js";
import { NetworkLog } from "./network-log.js";
import {
  blockedHeader,
  NetworkGuard,
  unreachableHeader,
} from "./network-guard.js";

/** Default bound on one navigation, in milliseconds. */
export const defaultNavigationTimeout = 30_000;

/**
 * Longest a resize may take, in milliseconds. A page whose script never
 * yields blocks it; past this, the resize fails instead of holding the
 * session.
 */
export const defaultResizeTimeout = 10_000;

/** Command that installs the browser this adapter uses. */
export const browserInstallCommand =
  "pnpm --filter @velltric/infrastructure exec playwright-core install chromium --only-shell";

// Chromium flags: no QUIC, which a proxy cannot carry, no WebRTC traffic
// outside the proxy, and no shared workers, whose redirects run outside the
// tab where they are checked.
const launchArguments = [
  "--disable-quic",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--disable-shared-workers",
];

const denialReasons: ReadonlySet<string> = new Set<ScopeDenialReason>([
  "invalid_url",
  "trailing_dot_host",
  "always_denied_destination",
  "no_matching_grant",
  "private_destination_not_granted",
  "unresolvable_host",
]);

/** Requests and connections of a session that the scope refused. */
interface Counters {
  aborted: number;
  /**
   * The distinct origins refused by the request and redirect checks since
   * the current navigation began, as the core reports them, at most
   * `blockedOriginLimit`.
   */
  origins: string[];
}

/**
 * Records the origin of a refused URL, if it has one. It is kept as the
 * core reports it, so origins that redaction makes alike take one place
 * and cannot crowd out the others.
 */
function noteRefusal(counters: Counters, url: string): void {
  counters.aborted += 1;
  if (counters.origins.length >= blockedOriginLimit) {
    return;
  }
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return;
  }
  const [reported] = reportedOrigins([origin]);
  if (reported !== undefined && !counters.origins.includes(reported)) {
    counters.origins.push(reported);
  }
}

/** What the tab has open now, to check again when the scope shrinks. */
interface InFlight {
  readonly requests: Set<Request>;
  /** URLs of the open WebSockets, written with `http` or `https`. */
  readonly sockets: Set<string>;
}

/**
 * `Browser` on Playwright's Chromium, with its sandbox. Each session gets its
 * own headless Chromium process with a temporary profile, sending all
 * traffic through its own `NetworkGuard`, with loopback not exempted.
 *
 * Within the browser, three checks apply `gate.covers` to what the guard
 * cannot see inside TLS:
 *
 * - every request the page, its frames and its workers make is aborted
 *   outside the scope;
 * - every redirect response is held until its `Location` is checked, and
 *   refused outside the scope, before the browser follows it;
 * - every WebSocket is refused outside the scope.
 *
 * Downloads, service workers and permissions are denied, and any page other
 * than the session's tab is closed as it opens. The tab's requests are
 * logged from each navigation (`NetworkLog`), with the HTTP cache off, as
 * routing every request turns it off.
 */
export class PlaywrightBrowser implements Browser {
  readonly #navigationTimeout: number;
  readonly #resizeTimeout: number;

  constructor(
    options: {
      readonly navigationTimeout?: number;
      readonly resizeTimeout?: number;
    } = {},
  ) {
    this.#navigationTimeout =
      options.navigationTimeout ?? defaultNavigationTimeout;
    this.#resizeTimeout = options.resizeTimeout ?? defaultResizeTimeout;
  }

  async open({ gate }: { readonly gate: ScopeGate }): Promise<BrowserSession> {
    const guard = await NetworkGuard.start(gate);
    let browser: Awaited<ReturnType<typeof chromium.launch>>;

    try {
      browser = await chromium.launch({
        headless: true,
        chromiumSandbox: true,
        proxy: {
          server: `http://127.0.0.1:${String(guard.port)}`,
          bypass: "<-loopback>",
        },
        args: launchArguments,
      });
    } catch (error) {
      await guard.close();
      throw launchFailure(error);
    }

    const stop = async (): Promise<void> => {
      try {
        await browser.close();
      } finally {
        await guard.close();
      }
    };

    try {
      const context = await browser.newContext({
        viewport: { ...desktopViewport },
        deviceScaleFactor: 1,
        serviceWorkers: "block",
        acceptDownloads: false,
        permissions: [],
      });
      const counters: Counters = { aborted: 0, origins: [] };
      const log = new NetworkLog();

      await context.route("**/*", async (route) => {
        const requested = route.request().url();
        if (gate.covers(requested)) {
          await route.continue();
          return;
        }
        noteRefusal(counters, requested);
        await route.abort("blockedbyclient");
      });

      const inFlight: InFlight = { requests: new Set(), sockets: new Set() };
      context.on("request", (request) => inFlight.requests.add(request));
      const settle = (request: Request) => inFlight.requests.delete(request);
      context.on("requestfinished", settle);
      context.on("requestfailed", settle);

      await context.routeWebSocket(/.*/, async (socket) => {
        const url = socket.url().replace(/^ws/, "http");
        if (gate.covers(url)) {
          socket.connectToServer();
          inFlight.sockets.add(url);
          socket.onClose(() => {
            inFlight.sockets.delete(url);
          });
          return;
        }
        counters.aborted += 1;
        log.refuseSocket(url);
        await socket.close();
      });

      const page = await context.newPage();
      context.on("page", (opened) => {
        if (opened !== page) {
          void opened.close();
        }
      });
      await holdRedirects(await context.newCDPSession(page), gate, counters);
      await log.attach(await context.newCDPSession(page));

      return new PlaywrightSession({
        page,
        guard,
        gate,
        counters,
        inFlight,
        log,
        timeout: this.#navigationTimeout,
        resizeTimeout: this.#resizeTimeout,
        stop,
      });
    } catch (error) {
      await stop();
      throw error;
    }
  }
}

/**
 * Holds every response of the page, its frames and its workers until it is
 * checked: a redirect whose `Location` is outside the scope is refused before
 * the browser can follow it. This is the path check of redirect hops, which
 * neither the request check nor the guard (inside TLS) can see.
 */
async function holdRedirects(
  session: CDPSession,
  gate: ScopeGate,
  counters: Counters,
): Promise<void> {
  session.on("Fetch.requestPaused", (event) => {
    const status = event.responseStatusCode ?? 0;
    const location = event.responseHeaders?.find(
      (header) => header.name.toLowerCase() === "location",
    )?.value;
    let refuse = false;
    let target = "";

    if (status >= 300 && status < 400 && location !== undefined) {
      try {
        target = new URL(location, event.request.url).href;
        refuse = !gate.covers(target);
      } catch {
        refuse = true;
      }
    }

    if (refuse) {
      noteRefusal(counters, target);
    }

    void session
      .send(
        refuse ? "Fetch.failRequest" : "Fetch.continueResponse",
        refuse
          ? { requestId: event.requestId, errorReason: "BlockedByClient" }
          : { requestId: event.requestId },
      )
      .catch(() => undefined);
  });

  await session.send("Fetch.enable", {
    patterns: [{ urlPattern: "*", requestStage: "Response" }],
  });
}

class PlaywrightSession implements BrowserSession {
  readonly #page: Page;
  readonly #guard: NetworkGuard;
  readonly #gate: ScopeGate;
  readonly #counters: Counters;
  readonly #inFlight: InFlight;
  readonly #log: NetworkLog;
  readonly #timeout: number;
  readonly #resizeTimeout: number;
  readonly #stop: () => Promise<void>;

  constructor(parts: {
    readonly page: Page;
    readonly guard: NetworkGuard;
    readonly gate: ScopeGate;
    readonly counters: Counters;
    readonly inFlight: InFlight;
    readonly log: NetworkLog;
    readonly timeout: number;
    readonly resizeTimeout: number;
    readonly stop: () => Promise<void>;
  }) {
    this.#page = parts.page;
    this.#guard = parts.guard;
    this.#gate = parts.gate;
    this.#counters = parts.counters;
    this.#inFlight = parts.inFlight;
    this.#log = parts.log;
    this.#timeout = parts.timeout;
    this.#resizeTimeout = parts.resizeTimeout;
    this.#stop = parts.stop;
  }

  async navigate(url: string): Promise<NavigationOutcome> {
    const refusedBefore = this.#guard.refusals;
    const tunnelsBefore = this.#guard.tunnelRefusals.length;
    const abortedBefore = this.#counters.aborted;
    // Origins are reported for this navigation only.
    this.#counters.origins = [];
    const blocked = () =>
      this.#guard.refusals -
      refusedBefore +
      this.#counters.aborted -
      abortedBefore;

    // The last URL the tab's own document was requested at, redirects
    // included, to tell a refusal of the main document from other failures.
    let documentUrl = url;
    const onRequest = (request: Request) => {
      if (
        request.isNavigationRequest() &&
        request.frame() === this.#page.mainFrame()
      ) {
        documentUrl = request.url();
      }
    };
    this.#page.on("request", onRequest);
    this.#log.start();

    let response: Response | null;
    try {
      response = await this.#page.goto(url, {
        waitUntil: "load",
        timeout: this.#timeout,
      });
    } catch (error) {
      await this.clear();
      const message = error instanceof Error ? error.message : "";

      // Refused by the request check, the redirect check or the WebSocket
      // check: the URL is outside the path prefixes.
      if (message.includes("ERR_BLOCKED_BY_CLIENT")) {
        return {
          kind: "blocked",
          reason: "no_matching_grant",
          blockedRequests: blocked(),
        };
      }

      // A tunnel the guard refused for the document's own host and port.
      if (message.includes("ERR_TUNNEL_CONNECTION_FAILED")) {
        const authority = authorityOf(documentUrl);
        const refusal = this.#guard.tunnelRefusals
          .slice(tunnelsBefore)
          .findLast((entry) => entry.authority === authority);
        if (refusal !== undefined) {
          return {
            kind: "blocked",
            reason: refusal.reason,
            blockedRequests: blocked(),
          };
        }
      }

      return { kind: "failed", blockedRequests: blocked() };
    } finally {
      this.#page.off("request", onRequest);
    }

    if (response === null) {
      return {
        kind: "loaded",
        url: this.#page.url(),
        status: null,
        redirects: [],
        blockedRequests: blocked(),
        blockedOrigins: [...this.#counters.origins],
      };
    }

    // On plain HTTP, these headers can only come from the guard, which
    // removes them from upstream responses; inside TLS they cannot be the
    // guard's and are ignored.
    if (response.url().startsWith("http:")) {
      const headers = response.headers();
      const refusal = headers[blockedHeader];

      if (refusal !== undefined) {
        await this.clear();
        return {
          kind: "blocked",
          reason: denialReasons.has(refusal)
            ? (refusal as ScopeDenialReason)
            : undefined,
          blockedRequests: blocked(),
        };
      }

      if (headers[unreachableHeader] !== undefined) {
        await this.clear();
        return { kind: "failed", blockedRequests: blocked() };
      }
    }

    const redirects: string[] = [];
    for (
      let hop = response.request().redirectedFrom();
      hop !== null;
      hop = hop.redirectedFrom()
    ) {
      redirects.unshift(hop.url());
    }

    return {
      kind: "loaded",
      url: response.url(),
      status: response.status(),
      redirects,
      blockedRequests: blocked(),
      blockedOrigins: [...this.#counters.origins],
    };
  }

  /**
   * Closes the connections the guard holds that the scope no longer allows,
   * then clears the page when the page itself, a request still in flight or
   * an open WebSocket is no longer covered: the guard sees only origins
   * inside TLS, so a revoked path prefix is enforced here.
   */
  async revalidate(): Promise<void> {
    await this.#guard.revalidate();

    const page = this.#page.url();
    const open = [
      ...(page.startsWith("http") ? [page] : []),
      ...[...this.#inFlight.requests].map((request) => request.url()),
      ...this.#inFlight.sockets,
    ];

    if (open.some((url) => !this.#gate.covers(url))) {
      await this.clear();
    }
  }

  /**
   * Collects the page through its own DevTools session, which is detached
   * afterwards; nothing runs in the page. The requests are read first, so
   * that those the forced states cause are not among them.
   */
  async capture(section?: string): Promise<RawCapture> {
    const network = this.#log.read();
    const session = await this.#page.context().newCDPSession(this.#page);
    try {
      return {
        ...(await collectPage(
          session,
          this.#page.url(),
          this.#page.viewportSize() ?? desktopViewport,
          captureTimeout,
          section,
        )),
        network,
      };
    } finally {
      await session.detach().catch(() => undefined);
    }
  }

  url(): string {
    return this.#page.url();
  }

  /**
   * Bounded in time: a page whose script never yields blocks the resize, so
   * past `resizeTimeout` it fails with `NavigationFailedError`.
   */
  async resize(viewport: Viewport): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new NavigationFailedError());
      }, this.#resizeTimeout);
    });
    const resized = this.#page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    // A resize given up on may still fail later; nobody waits for it.
    resized.catch(() => undefined);
    try {
      await Promise.race([resized, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  async clear(): Promise<void> {
    this.#log.stop();
    try {
      await this.#page.goto("about:blank", { timeout: this.#timeout });
    } catch {
      // The page may already be closing.
    }
  }

  close(): Promise<void> {
    return this.#stop();
  }
}

/**
 * The error to report when Chromium does not start: a missing browser or an
 * unavailable sandbox becomes `BrowserUnavailableError` with what to do; any
 * other failure is returned as it is. The browser never runs without its
 * sandbox.
 */
export function launchFailure(error: unknown): Error {
  const message = error instanceof Error ? error.message : "";

  if (/Executable doesn't exist/i.test(message)) {
    return new BrowserUnavailableError(
      `No browser is installed for Velltric. Install it with: ${browserInstallCommand}`,
      { cause: error },
    );
  }

  if (/No usable sandbox/i.test(message)) {
    return new BrowserUnavailableError(
      "The browser's sandbox is not available on this system, and Velltric never runs a browser without it. On Linux, allow unprivileged user namespaces for Chromium (for example through an AppArmor profile) and try again.",
      { cause: error },
    );
  }

  return error instanceof Error
    ? error
    : new Error("The browser could not be started.", { cause: error });
}

/** `host:port` of a URL as the browser asks the guard for it. */
function authorityOf(url: string): string {
  try {
    const parsed = new URL(url);
    const port =
      parsed.port === ""
        ? parsed.protocol === "https:"
          ? "443"
          : "80"
        : parsed.port;
    return `${parsed.hostname.toLowerCase()}:${port}`;
  } catch {
    return "";
  }
}
