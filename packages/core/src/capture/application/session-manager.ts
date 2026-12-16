import {
  checkScope,
  checkScopeConnection,
  type CheckScopePorts,
  matchScope,
  type ProjectId,
  ProjectNotFoundError,
  type ReferenceStore,
  type ScopeDecision,
  ScopeOrigin,
} from "../../workspace/index.js";
import {
  type Blueprint,
  blueprintLimits,
  parseBlueprint,
} from "../domain/blueprint.js";
import {
  type BlueprintSource,
  deriveBlueprint,
} from "../domain/derive-blueprint.js";
import {
  documentSize,
  encodeUtf8,
  sanitizeCss,
  reportedOrigins,
  sanitizeDocument,
  sanitizeUrl,
} from "../domain/sanitize.js";
import { isSectionSelector, recordedSection } from "../domain/section.js";
import type { SessionId } from "../domain/session-id.js";
import {
  type CaptureLimitation,
  desktopViewport,
  type Evidence,
  type EvidenceKind,
  evidenceMediaTypes,
  evidenceSizeLimits,
  isNarrowerThanDesktop,
  type Snapshot,
  type Viewport,
} from "../domain/snapshot.js";
import type { ArtifactStore } from "./artifact-store.js";
import type {
  Browser,
  BrowserSession,
  RawCapture,
  ScopeGate,
} from "./browser.js";
import type { CaptureIdSource } from "./capture-id-source.js";
import {
  BrowserUnavailableError,
  CaptureNotInScopeError,
  InvalidSectionError,
  NavigationBlockedError,
  NavigationFailedError,
  SessionLimitReachedError,
  SectionNotFoundError,
  SessionNotFoundError,
} from "./capture-errors.js";
import type { Clock } from "./clock.js";
import type { SessionIdSource } from "./session-id-source.js";
import type { SnapshotStore } from "./snapshot-store.js";

/** Raw content above this many times its evidence limit is not sanitized. */
const rawSizeFactor = 4;

/**
 * The UTF-8 bytes of a text, or `undefined` when they would exceed `limit`:
 * a text longer than the limit in UTF-16 units is longer in UTF-8 too, so it
 * is never encoded.
 */
function encodedWithin(
  text: string | undefined,
  limit: number,
): Uint8Array | undefined {
  return text === undefined || text.length > limit
    ? undefined
    : encodeUtf8(text);
}

/** At most this many sessions are open at once. */
export const sessionLimit = 4;

/** A session unused for this long, in milliseconds, is closed. */
export const sessionIdleTimeout = 15 * 60 * 1000;

export interface SessionManagerPorts extends CheckScopePorts {
  readonly browser: Browser;
  readonly sessionIdSource: SessionIdSource;
  readonly clock: Clock;
  readonly artifactStore: ArtifactStore;
  readonly snapshotStore: SnapshotStore;
  readonly captureIdSource: CaptureIdSource;
  readonly referenceStore: ReferenceStore;
  /** Who derives blueprints, as their provenance names it. */
  readonly producer: { readonly name: string; readonly version: string };
}

/**
 * A stored capture: the snapshot, the evidence that was kept and the
 * blueprint derived from them, or `undefined` when the snapshot records
 * `blueprint_not_derived`.
 */
export interface CaptureResult {
  readonly snapshot: Snapshot;
  readonly evidence: readonly Evidence[];
  readonly blueprint: Blueprint | undefined;
}

/** What a scan observed at one viewport. */
export type ViewportScan =
  | {
      readonly viewport: Viewport;
      readonly navigation: NavigationResult;
      /** `undefined` when the caller chose not to capture. */
      readonly capture: CaptureResult | undefined;
    }
  | {
      readonly viewport: Viewport;
      /** Why the viewport failed, as `navigate` or `capture` raised it. */
      readonly error: unknown;
    };

/** What the caller of a scan decides between its steps. */
export interface ScanSteps {
  /** Before a viewport; false stops the scan, and no other viewport runs. */
  beforeViewport(viewport: Viewport): boolean;
  /** After its navigation; false leaves the viewport without a capture. */
  afterNavigation(viewport: Viewport, navigation: NavigationResult): boolean;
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
  /**
   * The distinct origins of the refused requests that went through the
   * request check, at most `blockedOriginLimit`; never a path or query.
   */
  readonly blockedOrigins: readonly string[];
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
  /** Sessions starting or stopping, by project: not listed, still active. */
  readonly #transitioning = new Map<string, number>();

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
    this.#shift(projectId, 1);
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
      this.#shift(projectId, -1);
    }
  }

  /**
   * Whether the project has a session open, starting, or stopping after the
   * calls it had accepted. Never throws.
   */
  isInUse(projectId: ProjectId): boolean {
    return (
      (this.#transitioning.get(projectId.value) ?? 0) > 0 ||
      [...this.#sessions.values()].some((entry) =>
        entry.projectId.equals(projectId),
      )
    );
  }

  #shift(projectId: ProjectId, by: number): void {
    const count = (this.#transitioning.get(projectId.value) ?? 0) + by;
    if (count > 0) {
      this.#transitioning.set(projectId.value, count);
    } else {
      this.#transitioning.delete(projectId.value);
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

    return this.#serialized(entry, () => this.#navigateIn(entry, url));
  }

  /**
   * Observes `url` at each viewport, in order, in one turn of the session's
   * call queue, so that no other call on the session runs between the
   * steps. For each viewport the page is cleared, resized, navigated to
   * (and checked against the scope) and captured, as `steps` decide; the
   * page is cleared first so that no page left by the one before can block
   * the resize, and the URL is loaded again even with a fragment. A
   * viewport whose navigation or capture fails is reported with its error,
   * and the next one runs; a session that closed or is gone, or a browser
   * that is unavailable, is reported for the viewport it happened at and
   * stops the scan. Afterwards the page is cleared and the session renders
   * at `desktop` again. With `section`, every capture is restricted to it
   * (see `capture`).
   */
  async scan(
    sessionId: SessionId,
    url: string,
    viewports: readonly Viewport[],
    steps: ScanSteps,
    section?: string,
  ): Promise<readonly ViewportScan[]> {
    const entry = this.#entry(sessionId);
    if (section !== undefined && !isSectionSelector(section)) {
      throw new InvalidSectionError();
    }

    return this.#serialized(entry, async () => {
      const scanned: ViewportScan[] = [];
      try {
        for (const viewport of viewports) {
          if (!steps.beforeViewport(viewport)) {
            break;
          }
          if (entry.closed) {
            scanned.push({
              viewport,
              error: new SessionNotFoundError(sessionId),
            });
            break;
          }
          try {
            await entry.browserSession.clear();
            await entry.browserSession.resize(viewport);
            const navigation = await this.#navigateIn(entry, url);
            const capture = steps.afterNavigation(viewport, navigation)
              ? await this.#captureIn(entry, section)
              : undefined;
            scanned.push({ viewport, navigation, capture });
          } catch (error) {
            scanned.push({ viewport, error });
            if (
              error instanceof SessionNotFoundError ||
              error instanceof BrowserUnavailableError
            ) {
              break;
            }
          }
        }
      } finally {
        // Synchronous navigations and captures keep rendering at desktop;
        // both steps are bounded in time and never fail the scan.
        await entry.browserSession.clear().catch(() => undefined);
        await entry.browserSession
          .resize(desktopViewport)
          .catch(() => undefined);
      }
      return scanned;
    });
  }

  async #navigateIn(entry: Entry, url: string): Promise<NavigationResult> {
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
      blockedOrigins: reportedOrigins(outcome.blockedOrigins),
    };
  }

  /**
   * Captures the page loaded in the session as a snapshot with sanitized
   * evidence: the screenshot, the main document as HTML and its style sheets
   * as CSS. The page must still be covered by the scope, or
   * `CaptureNotInScopeError` is raised and nothing is stored. Evidence above
   * its size limit is not stored and makes the snapshot partial. A reference
   * blueprint is derived from the same capture; when it cannot be, the
   * snapshot is stored without one and records `blueprint_not_derived`.
   * Content is published before the snapshot that refers to it.
   *
   * With `section`, a CSS selector (see `isSectionSelector`), the capture is
   * restricted to the first element of the main document it matches: the
   * screenshot shows its box, the HTML evidence is its subtree, and the
   * blueprint observes it alone, apart from the page's URL, title,
   * language and style sheets. `InvalidSectionError` when the selector is
   * refused, here or by the browser, and `SectionNotFoundError` when no
   * rendered element matches; nothing is stored then.
   */
  async capture(
    sessionId: SessionId,
    section?: string,
  ): Promise<CaptureResult> {
    const entry = this.#entry(sessionId);
    if (section !== undefined && !isSectionSelector(section)) {
      throw new InvalidSectionError();
    }

    return this.#serialized(entry, () => this.#captureIn(entry, section));
  }

  async #captureIn(entry: Entry, section?: string): Promise<CaptureResult> {
    const inScope = (url: string) =>
      matchScope(this.#ports, { projectId: entry.projectId, url }).matched;

    // Checked before collecting, so nothing is read from a page outside the
    // scope, and again after, in case the page moved meanwhile.
    if (!inScope(entry.browserSession.url())) {
      throw new CaptureNotInScopeError();
    }
    const raw = await entry.browserSession.capture(section);
    if (!inScope(raw.url)) {
      throw new CaptureNotInScopeError();
    }
    if (section !== undefined && raw.section === undefined) {
      throw new SectionNotFoundError();
    }
    // A section's evidence is its element and descendants only.
    const observed =
      raw.section === undefined || section === undefined
        ? raw.document
        : { kind: "document" as const, children: [raw.section.element] };
    const recorded = section === undefined ? null : recordedSection(section);

    const limitations = new Set<CaptureLimitation>(raw.limitations);
    // Only the size of a narrower viewport is emulated, not the device.
    if (isNarrowerThanDesktop(raw.viewport)) {
      limitations.add("device_not_emulated");
    }
    // Raw content far beyond its limit is not even sanitized: a page must
    // not be able to exhaust the daemon's memory or time.
    const document =
      documentSize(observed) > rawSizeFactor * evidenceSizeLimits.dom
        ? undefined
        : sanitizeDocument(observed);
    if (document?.hasFrames === true) {
      limitations.add("frames_not_captured");
    }
    if (document?.hasCanvas === true) {
      limitations.add("canvas_not_captured");
    }
    const rawCss = raw.styleSheets.reduce(
      (total, sheet) => total + sheet.text.length,
      0,
    );
    const sheets =
      rawCss > rawSizeFactor * evidenceSizeLimits.css
        ? undefined
        : raw.styleSheets.map((sheet) => ({
            source: sanitizeUrl(sheet.sourceUrl).replace(/\*\//g, "* /"),
            text: sanitizeCss(sheet.text),
            media: sheet.media,
          }));
    const css = sheets
      ?.map((sheet) => `/* source: ${sheet.source} */\n${sheet.text}\n`)
      .join("\n");

    const contents: [EvidenceKind, Uint8Array | undefined][] = [
      ["screenshot", raw.screenshot],
      ["dom", encodedWithin(document?.html, evidenceSizeLimits.dom)],
      ["css", encodedWithin(css, evidenceSizeLimits.css)],
    ];
    const snapshotId = this.#ports.captureIdSource.nextSnapshotId();
    const evidence: Evidence[] = [];
    let complete = true;

    for (const [kind, bytes] of contents) {
      if (bytes === undefined || bytes.length > evidenceSizeLimits[kind]) {
        limitations.add(`${kind}_too_large`);
        complete = false;
        continue;
      }

      const stored = await this.#ports.artifactStore.publish(bytes);
      evidence.push({
        id: this.#ports.captureIdSource.nextEvidenceId(),
        snapshotId,
        projectId: entry.projectId,
        kind,
        mediaType: evidenceMediaTypes[kind],
        byteSize: stored.byteSize,
        sha256: stored.sha256,
      });
    }

    const url = this.#withoutQuery(raw.url);
    const capturedAt = new Date(this.#ports.clock.now()).toISOString();
    // Derived only from a document that was small enough to sanitize: for a
    // section, the page's too, as its title and language are read from it.
    const blueprint =
      document === undefined ||
      (observed !== raw.document &&
        documentSize(raw.document) > rawSizeFactor * evidenceSizeLimits.dom)
        ? undefined
        : this.#derive({
            projectId: entry.projectId,
            url,
            capturedAt,
            raw,
            section:
              raw.section === undefined || recorded === null
                ? undefined
                : {
                    element: raw.section.element,
                    selector: recorded,
                    matches: raw.section.matches,
                    box: raw.section.box,
                    ancestors: raw.section.ancestors,
                  },
            css: sheets?.map(({ text, media }) =>
              media === undefined ? { text } : { text, media },
            ),
            limitations: [...limitations].toSorted(),
            snapshotId: snapshotId.value,
            evidence,
          });
    if (blueprint === undefined) {
      limitations.add("blueprint_not_derived");
    }

    const snapshot: Snapshot = {
      id: snapshotId,
      projectId: entry.projectId,
      url,
      viewport: raw.viewport,
      section: recorded,
      capturedAt,
      complete,
      limitations: [...limitations].toSorted(),
    };
    this.#ports.snapshotStore.addSnapshot(snapshot, evidence, blueprint);

    return { snapshot, evidence, blueprint };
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
    this.#shift(entry.projectId, 1);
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
      this.#shift(entry.projectId, -1);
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

  /**
   * The blueprint of a capture, or `undefined` when deriving it fails or
   * yields one that is invalid or larger than `blueprintLimits.contentBytes`.
   */
  #derive(input: {
    readonly projectId: ProjectId;
    readonly url: string;
    readonly capturedAt: string;
    readonly raw: RawCapture;
    readonly section: BlueprintSource["section"];
    /** The sanitized style sheets, or `undefined` when too large. */
    readonly css: BlueprintSource["css"];
    readonly limitations: readonly CaptureLimitation[];
    readonly snapshotId: string;
    readonly evidence: readonly Evidence[];
  }): Blueprint | undefined {
    try {
      const blueprint = parseBlueprint(
        deriveBlueprint(
          {
            id: this.#ports.captureIdSource.nextBlueprintId().value,
            projectId: input.projectId.value,
            referenceId: this.#referenceOf(input.projectId, input.url),
            url: input.url,
            viewport: input.raw.viewport,
            pageSize: input.raw.pageSize,
            capturedAt: input.capturedAt,
            document: input.raw.document,
            styles: input.raw.styles,
            css: input.css,
            accessibility: input.raw.accessibility,
            states: input.raw.states,
            running: input.raw.running,
            network: input.raw.network,
            ...(input.section === undefined ? {} : { section: input.section }),
            limitations: input.limitations,
            snapshotId: input.snapshotId,
            evidence: input.evidence.map((entry) => ({
              id: entry.id.value,
              kind: entry.kind,
              sha256: entry.sha256,
            })),
            producer: this.#ports.producer,
            derivedAt: new Date(this.#ports.clock.now()).toISOString(),
          },
          this.#ports.urlParser,
        ),
      );
      return encodeUtf8(JSON.stringify(blueprint)).length <=
        blueprintLimits.contentBytes
        ? blueprint
        : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * The project's reference the page belongs to: the one on the page's origin
   * whose path is the longest prefix of the page's path, at a segment
   * boundary; `null` when none is.
   */
  #referenceOf(projectId: ProjectId, url: string): string | null {
    const page = this.#ports.urlParser.parse(url);
    const pageOrigin = page === undefined ? undefined : ScopeOrigin.ofUrl(page);
    if (page === undefined || pageOrigin === undefined) {
      return null;
    }

    let best: { readonly id: string; readonly length: number } | undefined;
    for (const reference of this.#ports.referenceStore.listReferences(
      projectId,
    )) {
      const parts = this.#ports.urlParser.parse(reference.url.value);
      const origin = parts === undefined ? undefined : ScopeOrigin.ofUrl(parts);
      if (parts === undefined || origin?.value !== pageOrigin.value) {
        continue;
      }
      const prefix = parts.path;
      const covers =
        page.path === prefix ||
        page.path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);
      if (covers && (best === undefined || prefix.length > best.length)) {
        best = { id: reference.id.value, length: prefix.length };
      }
    }

    return best?.id ?? null;
  }

  #withoutQuery(url: string): string {
    const parts = this.#ports.urlParser.parse(url);
    const origin = parts === undefined ? undefined : ScopeOrigin.ofUrl(parts);

    return parts === undefined || origin === undefined
      ? ""
      : `${origin.value}${parts.path}`;
  }
}
