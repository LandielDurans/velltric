import {
  checkScope,
  checkScopeConnection,
  type CheckScopePorts,
  matchScope,
  type ProjectId,
  ProjectNotFoundError,
  type ScopeDecision,
  ScopeOrigin,
} from "../../workspace/index.js";
import type { SessionId } from "../domain/session-id.js";
import type { Browser, BrowserSession, ScopeGate } from "./browser.js";
import {
  NavigationBlockedError,
  NavigationFailedError,
  SessionLimitReachedError,
  SessionNotFoundError,
} from "./capture-errors.js";
import type { Clock } from "./clock.js";
import type { SessionIdSource } from "./session-id-source.js";

/** At most this many sessions are open at once. */
export const sessionLimit = 4;

/** A session unused for this long, in milliseconds, is closed. */
export const sessionIdleTimeout = 15 * 60 * 1000;

export interface SessionManagerPorts extends CheckScopePorts {
  readonly browser: Browser;
  readonly sessionIdSource: SessionIdSource;
  readonly clock: Clock;
}

/** An open session as callers see it. */
export interface SessionView {
  readonly id: SessionId;
  readonly projectId: ProjectId;
}

/** Result of a navigation that stayed within the scope. */
export interface NavigationResult {
  /** The final URL, without query string or fragment. */
  readonly url: string;
  /** HTTP status of the main document, or `null` without a response. */
  readonly status: number | null;
  readonly redirected: boolean;
  /** Requests the browser made and the scope refused. */
  readonly blockedRequests: number;
}

interface Entry extends SessionView {
  readonly browserSession: BrowserSession;
  lastUsed: number;
  busy: number;
  closed: boolean;
  /** Every browser call on the session runs after the previous one. */
  queue: Promise<unknown>;
}

const denied: ScopeDecision = { allowed: false, reason: "no_matching_grant" };

/**
 * The open browser sessions. They live in memory only: nothing is persisted,
 * and `closeAll` ends them when the daemon stops.
 *
 * - A session belongs to one project and enforces that project's current
 *   grants on every connection and request. A revoked grant takes effect on
 *   the next connection, and `revalidate` applies it to those already open.
 * - Calls on one session run one at a time.
 * - At most `sessionLimit` sessions are open; `expireIdle` closes those unused
 *   for `sessionIdleTimeout`.
 * - A navigation is checked with `checkScope` before the browser is touched,
 *   and every redirect hop is checked again afterwards; a page reached through
 *   a hop outside the scope is cleared.
 */
export class SessionManager {
  readonly #ports: SessionManagerPorts;
  readonly #sessions = new Map<string, Entry>();
  #opening = 0;
  #closing = 0;

  constructor(ports: SessionManagerPorts) {
    this.#ports = ports;
  }

  async open(projectId: ProjectId): Promise<SessionView> {
    this.#requireProject(projectId);

    // Sessions still starting or still stopping hold a browser too.
    if (this.#sessions.size + this.#opening + this.#closing >= sessionLimit) {
      throw new SessionLimitReachedError(sessionLimit);
    }

    this.#opening += 1;
    try {
      const id = this.#ports.sessionIdSource.nextSessionId();
      const browserSession = await this.#ports.browser.open({
        gate: this.#gate(projectId),
      });
      const entry: Entry = {
        id,
        projectId,
        browserSession,
        lastUsed: this.#ports.clock.now(),
        busy: 0,
        closed: false,
        queue: Promise.resolve(),
      };
      this.#sessions.set(id.value, entry);
      return { id, projectId };
    } finally {
      this.#opening -= 1;
    }
  }

  /** The open sessions of a project, in no specified order. */
  list(projectId: ProjectId): readonly SessionView[] {
    this.#requireProject(projectId);

    return [...this.#sessions.values()]
      .filter((entry) => entry.projectId.equals(projectId))
      .map(({ id, projectId: owner }) => ({ id, projectId: owner }));
  }

  async close(sessionId: SessionId): Promise<void> {
    await this.#close(this.#entry(sessionId));
  }

  /**
   * Loads `url` in the session. Fails with `NavigationBlockedError` when the
   * URL or a redirect hop is outside the scope, `NavigationFailedError` on a
   * network failure or timeout, and `SessionNotFoundError` when the session
   * is not open. Calls accepted before `close` finish before the browser
   * stops.
   */
  async navigate(sessionId: SessionId, url: string): Promise<NavigationResult> {
    const entry = this.#entry(sessionId);

    return this.#serialized(entry, async () => {
      const decision = await checkScope(this.#ports, {
        projectId: entry.projectId,
        url,
      });

      if (!decision.allowed) {
        throw new NavigationBlockedError(decision.reason);
      }

      const outcome = await entry.browserSession.navigate(url);

      if (outcome.kind === "failed") {
        throw new NavigationFailedError();
      }

      if (outcome.kind === "blocked") {
        throw new NavigationBlockedError(outcome.reason ?? "no_matching_grant");
      }

      // The gate sees only the origin of an HTTPS redirect, so every hop is
      // checked here as well; a page reached outside the scope is cleared.
      for (const hop of [...outcome.redirects, outcome.url]) {
        const match = matchScope(this.#ports, {
          projectId: entry.projectId,
          url: hop,
        });

        if (!match.matched) {
          await entry.browserSession.clear();
          throw new NavigationBlockedError(match.reason);
        }
      }

      return {
        url: this.#withoutQuery(outcome.url),
        status: outcome.status,
        redirected: outcome.redirects.length > 0,
        blockedRequests: outcome.blockedRequests,
      };
    });
  }

  /**
   * Makes the open sessions of a project apply its current scope to the
   * connections they already hold: those it no longer allows are closed. Call
   * it after a grant is revoked. Failures of one browser do not stop the
   * others.
   */
  async revalidate(projectId: ProjectId): Promise<void> {
    const sessions = [...this.#sessions.values()].filter((entry) =>
      entry.projectId.equals(projectId),
    );

    await Promise.allSettled(
      sessions.map((entry) => entry.browserSession.revalidate()),
    );
  }

  /** Closes the sessions unused for `sessionIdleTimeout` and not busy. */
  async expireIdle(): Promise<void> {
    const now = this.#ports.clock.now();
    const idle = [...this.#sessions.values()].filter(
      (entry) => entry.busy === 0 && now - entry.lastUsed >= sessionIdleTimeout,
    );

    await Promise.all(idle.map((entry) => this.#close(entry)));
  }

  /** Closes every session; used when the daemon stops. */
  async closeAll(): Promise<void> {
    await Promise.all(
      [...this.#sessions.values()].map((entry) => this.#close(entry)),
    );
  }

  #requireProject(projectId: ProjectId): void {
    if (this.#ports.projectStore.findById(projectId) === undefined) {
      throw new ProjectNotFoundError(projectId);
    }
  }

  #entry(sessionId: SessionId): Entry {
    const entry = this.#sessions.get(sessionId.value);

    if (entry === undefined) {
      throw new SessionNotFoundError(sessionId);
    }

    return entry;
  }

  async #close(entry: Entry): Promise<void> {
    if (entry.closed) {
      return;
    }

    entry.closed = true;
    this.#sessions.delete(entry.id.value);
    this.#closing += 1;
    // The browser stops after the calls already accepted.
    const stopped = entry.queue.then(
      () => entry.browserSession.close(),
      () => entry.browserSession.close(),
    );
    entry.queue = stopped;
    try {
      await stopped;
    } finally {
      this.#closing -= 1;
    }
  }

  #serialized<T>(entry: Entry, action: () => Promise<T>): Promise<T> {
    entry.busy += 1;
    entry.lastUsed = this.#ports.clock.now();

    const result = entry.queue.then(action, action);
    entry.queue = result.then(
      () => undefined,
      () => undefined,
    );

    return result.finally(() => {
      entry.busy -= 1;
      entry.lastUsed = this.#ports.clock.now();
    });
  }

  #gate(projectId: ProjectId): ScopeGate {
    const ports = this.#ports;
    const safely = async (
      decide: () => Promise<ScopeDecision>,
    ): Promise<ScopeDecision> => {
      try {
        return await decide();
      } catch {
        return denied;
      }
    };

    return {
      checkUrl: (url) => safely(() => checkScope(ports, { projectId, url })),
      checkConnection: (host, port) =>
        safely(() => checkScopeConnection(ports, { projectId, host, port })),
      covers: (url) => {
        try {
          return matchScope(ports, { projectId, url }).matched;
        } catch {
          return false;
        }
      },
    };
  }

  #withoutQuery(url: string): string {
    const parts = this.#ports.urlParser.parse(url);
    const origin = parts === undefined ? undefined : ScopeOrigin.ofUrl(parts);

    return parts === undefined || origin === undefined
      ? ""
      : `${origin.value}${parts.path}`;
  }
}
