import { describe, expect, it } from "vitest";

import {
  type HostResolver,
  Project,
  ProjectId,
  ProjectName,
  ProjectNotFoundError,
  type ProjectStore,
  Reference,
  ReferenceId,
  type ReferenceStore,
  ReferenceUrl,
  ScopeGrant,
  ScopeGrantId,
  type ScopeGrantStore,
  ScopeOrigin,
  ScopePathPrefix,
  type UrlParser,
  type UrlParts,
} from "../../workspace/index.js";
import type { Blueprint } from "../domain/blueprint.js";
import { BlueprintId } from "../domain/blueprint-id.js";
import type { StyledElement } from "../domain/derive-blueprint.js";
import { EvidenceId } from "../domain/evidence-id.js";
import { type DomNode, evidencePolicy } from "../domain/sanitize.js";
import { SessionId } from "../domain/session-id.js";
import {
  type Evidence,
  namedViewports,
  type Snapshot,
  type Viewport,
  viewportLabel,
  type ViewportName,
} from "../domain/snapshot.js";
import { SnapshotId } from "../domain/snapshot-id.js";
import type { ArtifactStore } from "./artifact-store.js";
import type {
  Browser,
  BrowserSession,
  NavigationOutcome,
  RawCapture,
  ScopeGate,
} from "./browser.js";
import {
  BlueprintNotFoundError,
  BrowserUnavailableError,
  CaptureNotInScopeError,
  InvalidSectionError,
  NavigationBlockedError,
  NavigationFailedError,
  SessionLimitReachedError,
  SectionNotFoundError,
  SessionNotFoundError,
  SnapshotNotFoundError,
  UnsupportedViewportError,
} from "./capture-errors.js";
import {
  deleteSnapshot,
  getBlueprint,
  getProjectBlueprint,
} from "./evidence-queries.js";
import {
  type ScanSteps,
  SessionManager,
  type SessionManagerPorts,
  sessionIdleTimeout,
  sessionLimit,
} from "./session-manager.js";

const projectA = "01890000-0000-7000-8000-00000000000a";
const projectB = "01890000-0000-7000-8000-00000000000b";
const missing = "01890000-0000-7000-8000-00000000000f";

/** Parses http(s)://host[:port]/path[?query][#fragment], enough for these tests. */
const parser: UrlParser = {
  parse(text: string): UrlParts | undefined {
    const match =
      /^([a-z]+):\/\/(\[[^\]]+\]|[^/:?#]+)(?::(\d+))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(
        text,
      );
    if (match === null) return undefined;
    const scheme = (match[1] ?? "").toLowerCase();
    const port = match[3] ?? "";
    return {
      scheme,
      username: "",
      password: "",
      host: (match[2] ?? "").toLowerCase(),
      port:
        (scheme === "https" && port === "443") ||
        (scheme === "http" && port === "80")
          ? ""
          : port,
      path: match[4] ?? "/",
      hasQuery: match[5] !== undefined,
      hasFragment: match[6] !== undefined,
    };
  },
};

const projects: ProjectStore = {
  add() {
    throw new Error("unused");
  },
  findById: (id) =>
    [projectA, projectB].includes(id.value)
      ? Project.create({ id, name: ProjectName.from("P") })
      : undefined,
  list: () => [],
};

class Grants implements ScopeGrantStore {
  grants: ScopeGrant[] = [];
  #next = 1;

  add(
    project: string,
    origin: string,
    pathPrefix = "/",
    privateNetwork = false,
  ) {
    const grant = ScopeGrant.create({
      id: ScopeGrantId.from(
        `01890000-0000-7000-8000-${String(this.#next).padStart(12, "0")}`,
      ),
      projectId: ProjectId.from(project),
      origin: ScopeOrigin.from(origin, parser.parse(origin)),
      pathPrefix: ScopePathPrefix.from(pathPrefix),
      allowPrivateNetwork: privateNetwork,
    });
    this.#next += 1;
    this.grants.push(grant);
    return grant;
  }
  addGrant(): void {
    throw new Error("unused");
  }
  listGrants(projectId: ProjectId) {
    return this.grants.filter((grant) => grant.projectId.equals(projectId));
  }
  removeGrant(_projectId: ProjectId, grantId: ScopeGrantId): boolean {
    const before = this.grants.length;
    this.grants = this.grants.filter((grant) => !grant.id.equals(grantId));
    return this.grants.length < before;
  }
}

/** A scripted browser that records what the manager asks of it. */
/** The layout of a block box at the page's top left, inside no other. */
const blockLayout = {
  box: { x: 0, y: 0, width: 1280, height: 800 },
  parent: -1,
  display: "block",
  position: "static",
  flexDirection: "row",
  flexWrap: "nowrap",
  gridTemplateColumns: "none",
  gridTemplateRows: "none",
  rowGap: "normal",
  columnGap: "normal",
  justifyContent: "normal",
  alignItems: "normal",
  marginTop: "0px",
  marginRight: "0px",
  marginBottom: "0px",
  marginLeft: "0px",
  paddingTop: "0px",
  paddingRight: "0px",
  paddingBottom: "0px",
  paddingLeft: "0px",
  letterSpacing: "normal",
  borderTopWidth: "0px",
  borderRightWidth: "0px",
  borderBottomWidth: "0px",
  borderLeftWidth: "0px",
  borderTopLeftRadius: "0px",
  borderTopRightRadius: "0px",
  borderBottomRightRadius: "0px",
  borderBottomLeftRadius: "0px",
  boxShadow: "none",
  backgroundImage: "none",
  opacity: "1",
  visibility: "visible",
  colorScheme: "normal",
  transitionProperty: "all",
  transitionDuration: "0s",
  transitionTimingFunction: "ease",
  transitionDelay: "0s",
  animationName: "none",
  animationDuration: "0s",
  animationTimingFunction: "ease",
  animationDelay: "0s",
  animationIterationCount: "1",
  animationDirection: "normal",
  animationFillMode: "none",
  animationPlayState: "running",
  classes: "",
  ownText: false,
};

class FakeBrowser implements Browser {
  readonly gates: ScopeGate[] = [];
  readonly calls: string[] = [];
  outcome: (url: string) => NavigationOutcome = (url) => ({
    kind: "loaded",
    url,
    status: 200,
    redirects: [],
    blockedRequests: 0,
    blockedOrigins: [],
  });
  /** When set, navigations wait for it before answering. */
  hold: Promise<void> | undefined;
  failOpen = false;
  /** What a capture collects; the URL defaults to the page last loaded. */
  /** The size the tab renders at, as `resize` last set it. */
  size = { width: 1280, height: 800 };
  raw: (url: string) => RawCapture = (url) => ({
    url,
    viewport: { ...this.size },
    pageSize: { ...this.size },
    document: {
      kind: "document",
      children: [
        {
          kind: "element",
          name: "P",
          attributes: [["onclick", "x()"]],
          children: [{ kind: "text", value: "Mail ana@example.com" }],
        },
      ],
    },
    styleSheets: [
      { sourceUrl: "https://app.example/s.css?v=1", text: "a{color:red}/*x*/" },
    ],
    styles: [
      {
        name: "BODY",
        color: "rgb(0, 0, 0)",
        backgroundColor: "rgba(0, 0, 0, 0)",
        borderColor: "rgb(0, 0, 0)",
        fontFamily: "Inter, sans-serif",
        fontSize: "16px",
        fontWeight: "400",
        lineHeight: "normal",
        ...blockLayout,
      },
    ],
    states: {
      targets: 0,
      focusable: 0,
      truncated: false,
      hover: { changed: [], revealed: [] },
      focus: { changed: [], revealed: [] },
    },
    running: { animations: [], truncated: false },
    network: { requests: [], truncated: false },
    accessibility: [],
    screenshot: Uint8Array.from([137, 80, 78, 71]),
    limitations: [],
  });
  lastUrl = "about:blank";

  open({ gate }: { gate: ScopeGate }): Promise<BrowserSession> {
    if (this.failOpen) {
      return Promise.reject(new Error("launch failed"));
    }
    const index = this.gates.length;
    this.gates.push(gate);
    this.calls.push(`open ${String(index)}`);
    return Promise.resolve({
      url: () => this.lastUrl,
      capture: (section) => {
        this.calls.push(
          section === undefined
            ? `capture ${String(index)}`
            : `capture ${String(index)} ${section}`,
        );
        return Promise.resolve(this.raw(this.lastUrl));
      },
      navigate: async (url) => {
        this.lastUrl = url;
        this.calls.push(`navigate ${String(index)} start`);
        await this.hold;
        this.calls.push(`navigate ${String(index)} end`);
        return this.outcome(url);
      },
      clear: () => {
        this.calls.push(`clear ${String(index)}`);
        return Promise.resolve();
      },
      resize: (viewport) => {
        this.size = { ...viewport };
        this.calls.push(`resize ${String(index)} ${String(viewport.width)}`);
        return Promise.resolve();
      },
      revalidate: () => {
        this.calls.push(`revalidate ${String(index)}`);
        return index === 0
          ? Promise.reject(new Error("browser gone"))
          : Promise.resolve();
      },
      close: () => {
        this.calls.push(`close ${String(index)}`);
        return Promise.resolve();
      },
    });
  }
}

/** Artifacts in memory, keyed by a digest made from the bytes. */
class Artifacts implements ArtifactStore {
  readonly stored = new Map<string, Uint8Array>();
  readonly events: string[];

  constructor(events: string[]) {
    this.events = events;
  }

  publish(bytes: Uint8Array): Promise<{ sha256: string; byteSize: number }> {
    const sha256 = [...bytes.slice(0, 32)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("")
      .padEnd(64, "0");
    this.stored.set(sha256, bytes);
    this.events.push(`publish ${String(bytes.length)}`);
    return Promise.resolve({ sha256, byteSize: bytes.length });
  }

  read(sha256: string): Promise<Uint8Array> {
    const bytes = this.stored.get(sha256);
    return bytes === undefined
      ? Promise.reject(new Error("missing"))
      : Promise.resolve(bytes);
  }

  release(
    sha256s: readonly string[],
    isReferenced: (sha256: string) => boolean,
  ): Promise<void> {
    for (const sha256 of sha256s) {
      if (!isReferenced(sha256)) {
        this.stored.delete(sha256);
        this.events.push(`release ${sha256.slice(0, 8)}`);
      }
    }
    return Promise.resolve();
  }

  sweep(): Promise<number> {
    return Promise.resolve(0);
  }

  usage(): Promise<{ files: number; bytes: number }> {
    return Promise.resolve({ files: this.stored.size, bytes: 0 });
  }
}

class Snapshots {
  readonly snapshots: Snapshot[] = [];
  readonly evidence: Evidence[] = [];
  readonly blueprints: Blueprint[] = [];
  readonly events: string[];

  constructor(events: string[]) {
    this.events = events;
  }

  addSnapshot(
    snapshot: Snapshot,
    evidence: readonly Evidence[],
    blueprint?: Blueprint,
  ): void {
    this.events.push(`add ${String(evidence.length)}`);
    this.snapshots.push(snapshot);
    this.evidence.push(...evidence);
    if (blueprint !== undefined) {
      this.blueprints.push(blueprint);
    }
  }
  deleteSnapshot(id: SnapshotId): readonly string[] | undefined {
    const index = this.snapshots.findIndex((snapshot) =>
      snapshot.id.equals(id),
    );
    if (index === -1) {
      return undefined;
    }
    this.snapshots.splice(index, 1);
    const removed = this.evidence.filter((item) => item.snapshotId.equals(id));
    this.evidence.splice(
      0,
      this.evidence.length,
      ...this.evidence.filter((item) => !item.snapshotId.equals(id)),
    );
    this.blueprints.splice(
      0,
      this.blueprints.length,
      ...this.blueprints.filter(
        (blueprint) => blueprint.provenance.snapshotId !== id.value,
      ),
    );
    return removed.map((item) => item.sha256);
  }
  referencedDigests(among?: readonly string[]): ReadonlySet<string> {
    const referenced = new Set(this.evidence.map((item) => item.sha256));
    return among === undefined
      ? referenced
      : new Set(among.filter((sha256) => referenced.has(sha256)));
  }
  countSnapshots(): number {
    return this.snapshots.length;
  }
  findBlueprint(id: BlueprintId): Blueprint | undefined {
    return this.blueprints.find((blueprint) => blueprint.id === id.value);
  }
  findBlueprintOfSnapshot(snapshotId: SnapshotId): Blueprint | undefined {
    return this.blueprints.find(
      (blueprint) => blueprint.provenance.snapshotId === snapshotId.value,
    );
  }
  findLatestBlueprint(
    projectId: ProjectId,
    viewport?: { width: number; height: number },
  ): Blueprint | undefined {
    return this.blueprints
      .filter(
        (blueprint) =>
          blueprint.projectId === projectId.value &&
          (viewport === undefined ||
            (blueprint.target.viewport.width === viewport.width &&
              blueprint.target.viewport.height === viewport.height)),
      )
      .at(-1);
  }
  listSnapshots(projectId: ProjectId, limit: number): readonly Snapshot[] {
    return this.snapshots
      .filter((snapshot) => snapshot.projectId.equals(projectId))
      .reverse()
      .slice(0, limit);
  }
  findSnapshot(id: SnapshotId): Snapshot | undefined {
    return this.snapshots.find((snapshot) => snapshot.id.equals(id));
  }
  listEvidence(snapshotId: SnapshotId): readonly Evidence[] {
    return this.evidence.filter((item) => item.snapshotId.equals(snapshotId));
  }
  findEvidence(id: EvidenceId): Evidence | undefined {
    return this.evidence.find((item) => item.id.equals(id));
  }
}

/** References registered for project A: the site root and its docs. */
const references: ReferenceStore = {
  addReference: () => undefined,
  listReferences: (projectId) =>
    projectId.value === projectA
      ? [
          ["01890000-0000-7000-b000-000000000001", "https://app.example/"],
          ["01890000-0000-7000-b000-000000000002", "https://app.example/docs"],
        ].map(([id = "", url = ""]) =>
          Reference.create({
            id: ReferenceId.from(id),
            projectId,
            role: "primary",
            url: ReferenceUrl.from(url, parser.parse(url)),
          }),
        )
      : [],
};

function setup(dns: Record<string, string[]> = {}) {
  const grants = new Grants();
  const events: string[] = [];
  const artifactStore = new Artifacts(events);
  const snapshotStore = new Snapshots(events);
  let nextCaptureId = 1;
  const captureId = () =>
    `01890000-0000-7000-a000-${String(nextCaptureId++).padStart(12, "0")}`;
  const browser = new FakeBrowser();
  let now = 1_000_000;
  let nextId = 1;
  const resolver: HostResolver = {
    resolve: (host) => Promise.resolve(dns[host] ?? []),
  };
  const ports: SessionManagerPorts = {
    projectStore: projects,
    scopeGrantStore: grants,
    urlParser: parser,
    hostResolver: resolver,
    browser,
    clock: { now: () => now },
    artifactStore,
    snapshotStore,
    captureIdSource: {
      nextSnapshotId: () => SnapshotId.from(captureId()),
      nextEvidenceId: () => EvidenceId.from(captureId()),
      nextBlueprintId: () => BlueprintId.from(captureId()),
    },
    referenceStore: references,
    producer: { name: "velltric", version: "0.0.0-test" },
    sessionIdSource: {
      nextSessionId: () => {
        const id = SessionId.from(
          `01890000-0000-7000-9000-${String(nextId).padStart(12, "0")}`,
        );
        nextId += 1;
        return id;
      },
    },
  };
  const manager = new SessionManager(ports);
  return {
    manager,
    ports,
    grants,
    browser,
    events,
    artifactStore,
    snapshotStore,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected a rejection.");
}

const a = ProjectId.from(projectA);
const b = ProjectId.from(projectB);
const publicDns = { "app.example": ["93.184.216.34"] };

describe("SessionManager sessions", () => {
  it("opens sessions per project and lists only that project's", async () => {
    const { manager } = setup();

    const first = await manager.open(a);
    await manager.open(b);

    expect(first.projectId.equals(a)).toBe(true);
    expect(manager.list(a).map((session) => session.id.value)).toStrictEqual([
      first.id.value,
    ]);
    expect(manager.list(b)).toHaveLength(1);
  });

  it("refuses a missing project without starting a browser", async () => {
    const { manager, browser } = setup();

    expect(
      await rejection(manager.open(ProjectId.from(missing))),
    ).toBeInstanceOf(ProjectNotFoundError);
    expect(() => manager.list(ProjectId.from(missing))).toThrow(
      ProjectNotFoundError,
    );
    expect(browser.calls).toStrictEqual([]);
  });

  it(`opens at most ${String(sessionLimit)} sessions, counting those still starting`, async () => {
    const { manager } = setup();

    const opening = Array.from({ length: sessionLimit }, () => manager.open(a));
    const extra = await rejection(manager.open(b));
    await Promise.all(opening);

    expect(extra).toBeInstanceOf(SessionLimitReachedError);
    expect(await rejection(manager.open(a))).toBeInstanceOf(
      SessionLimitReachedError,
    );

    await manager.close(manager.list(a)[0]?.id ?? SessionId.from(missing));
    await manager.open(a);
  });

  it("counts a session that is still stopping against the limit", async () => {
    const { manager, grants, browser } = setup(publicDns);
    grants.add(projectA, "https://app.example");
    const sessions = [];
    for (let index = 0; index < sessionLimit; index += 1) {
      sessions.push(await manager.open(a));
    }
    let release = (): void => undefined;
    browser.hold = new Promise((resolve) => {
      release = resolve;
    });
    const first = sessions[0];
    if (first === undefined) throw new Error("no session");
    const navigation = manager.navigate(first.id, "https://app.example/");
    const closing = manager.close(first.id);

    expect(await rejection(manager.open(a))).toBeInstanceOf(
      SessionLimitReachedError,
    );

    release();
    await navigation;
    await closing;
    await manager.open(a);
  });

  it("frees the slot when a browser fails to start", async () => {
    const { manager, browser } = setup();
    browser.failOpen = true;

    await rejection(manager.open(a));
    browser.failOpen = false;

    for (let index = 0; index < sessionLimit; index += 1) {
      await manager.open(a);
    }
  });

  it("closes a session, which then no longer exists", async () => {
    const { manager, browser } = setup();
    const session = await manager.open(a);

    await manager.close(session.id);

    expect(browser.calls).toContain("close 0");
    expect(manager.list(a)).toStrictEqual([]);
    expect(await rejection(manager.close(session.id))).toBeInstanceOf(
      SessionNotFoundError,
    );
    expect(
      await rejection(manager.navigate(session.id, "https://app.example/")),
    ).toBeInstanceOf(SessionNotFoundError);
  });

  it("closes idle sessions only after the timeout, and not while busy", async () => {
    const { manager, grants, browser, advance } = setup(publicDns);
    grants.add(projectA, "https://app.example");
    const idle = await manager.open(a);
    const busy = await manager.open(a);
    let release = (): void => undefined;
    browser.hold = new Promise((resolve) => {
      release = resolve;
    });
    const navigation = manager.navigate(busy.id, "https://app.example/");

    advance(sessionIdleTimeout - 1);
    await manager.expireIdle();
    expect(manager.list(a)).toHaveLength(2);

    advance(1);
    await manager.expireIdle();
    expect(manager.list(a).map((session) => session.id.value)).toStrictEqual([
      busy.id.value,
    ]);
    expect(browser.calls).toContain("close 0");

    release();
    await navigation;
    advance(sessionIdleTimeout - 1);
    await manager.expireIdle();
    expect(manager.list(a)).toHaveLength(1);
    advance(1);
    await manager.expireIdle();
    expect(manager.list(a)).toHaveLength(0);
    expect(idle.id.equals(busy.id)).toBe(false);
  });

  it("revalidates the open sessions of one project only, even if one fails", async () => {
    const { manager, browser } = setup();
    await manager.open(a);
    await manager.open(b);
    await manager.open(a);

    await manager.revalidate(a);

    expect(
      browser.calls.filter((call) => call.startsWith("revalidate")),
    ).toStrictEqual(["revalidate 0", "revalidate 2"]);
  });

  it("revalidates without waiting for a navigation in progress", async () => {
    const { manager, grants, browser } = setup(publicDns);
    grants.add(projectA, "https://app.example");
    const session = await manager.open(a);
    let release = (): void => undefined;
    browser.hold = new Promise((resolve) => {
      release = resolve;
    });
    const navigation = manager.navigate(session.id, "https://app.example/");

    await manager.revalidate(a);
    expect(browser.calls).toContain("revalidate 0");
    expect(browser.calls).not.toContain("navigate 0 end");

    release();
    await navigation;
  });

  it("closes every session at once", async () => {
    const { manager, browser } = setup();
    await manager.open(a);
    await manager.open(b);

    await manager.closeAll();

    expect(manager.list(a)).toStrictEqual([]);
    expect(manager.list(b)).toStrictEqual([]);
    expect(
      browser.calls.filter((call) => call.startsWith("close")),
    ).toHaveLength(2);
  });
});

describe("SessionManager navigation", () => {
  it("navigates within the scope and reports the URL without query", async () => {
    const { manager, grants, browser } = setup(publicDns);
    grants.add(projectA, "https://app.example", "/app");
    const session = await manager.open(a);
    browser.outcome = () => ({
      kind: "loaded",
      url: "https://app.example/app/home?token=secret#frag",
      status: 200,
      redirects: ["https://app.example/app/start?x=1"],
      blockedRequests: 3,
      blockedOrigins: [
        "https://fonts.example",
        "https://cdn.example:8443",
        "null",
        "https://other.example/path?token=secret",
      ],
    });

    expect(
      await manager.navigate(session.id, "https://app.example/app/start?x=1"),
    ).toStrictEqual({
      url: "https://app.example/app/home",
      status: 200,
      redirected: true,
      blockedRequests: 3,
      blockedOrigins: ["https://fonts.example", "https://cdn.example:8443"],
    });
  });

  it.each([
    ["an ungranted origin", "https://other.example/", "no_matching_grant"],
    [
      "a path outside the prefix",
      "https://app.example/admin",
      "no_matching_grant",
    ],
    [
      "a metadata literal",
      "http://169.254.169.254/",
      "always_denied_destination",
    ],
    ["text that is not a URL", "nope", "invalid_url"],
  ])(
    "blocks %s before the browser is touched",
    async (_description, url, reason) => {
      const { manager, grants, browser } = setup(publicDns);
      grants.add(projectA, "https://app.example", "/app");
      const session = await manager.open(a);

      const error = await rejection(manager.navigate(session.id, url));

      expect(error).toBeInstanceOf(NavigationBlockedError);
      expect(error).toHaveProperty("reason", reason);
      expect(String(error)).not.toContain(url);
      expect(browser.calls.some((call) => call.startsWith("navigate"))).toBe(
        false,
      );
    },
  );

  it("blocks a granted name that now resolves privately, before the browser", async () => {
    const dns: Record<string, string[]> = { ...publicDns };
    const { manager, grants, browser } = setup(dns);
    grants.add(projectA, "https://app.example");
    const session = await manager.open(a);
    dns["app.example"] = ["10.0.0.1"];

    const error = await rejection(
      manager.navigate(session.id, "https://app.example/"),
    );

    expect(error).toHaveProperty("reason", "private_destination_not_granted");
    expect(browser.calls.some((call) => call.startsWith("navigate"))).toBe(
      false,
    );
  });

  it.each([
    [
      "a redirect hop",
      ["https://app.example/app/x", "https://app.example/admin"],
      "https://app.example/app/y",
    ],
    [
      "the final URL",
      ["https://app.example/app/x"],
      "https://app.example/admin",
    ],
    [
      "a hop to another origin",
      ["https://other.example/"],
      "https://app.example/app",
    ],
  ])(
    "clears the page when %s left the scope",
    async (_description, redirects, finalUrl) => {
      const { manager, grants, browser } = setup(publicDns);
      grants.add(projectA, "https://app.example", "/app");
      const session = await manager.open(a);
      browser.outcome = () => ({
        kind: "loaded",
        url: finalUrl,
        status: 200,
        redirects,
        blockedRequests: 0,
        blockedOrigins: [],
      });

      const error = await rejection(
        manager.navigate(session.id, "https://app.example/app/x"),
      );

      expect(error).toBeInstanceOf(NavigationBlockedError);
      expect(error).toHaveProperty("reason", "no_matching_grant");
      expect(browser.calls).toContain("clear 0");
    },
  );

  it("reports a refusal by the browser's gate and a network failure", async () => {
    const { manager, grants, browser } = setup(publicDns);
    grants.add(projectA, "https://app.example");
    const session = await manager.open(a);

    browser.outcome = () => ({
      kind: "blocked",
      reason: "always_denied_destination",
      blockedRequests: 1,
    });
    const blocked = await rejection(
      manager.navigate(session.id, "https://app.example/"),
    );
    browser.outcome = () => ({
      kind: "blocked",
      reason: undefined,
      blockedRequests: 1,
    });
    const unknown = await rejection(
      manager.navigate(session.id, "https://app.example/"),
    );
    browser.outcome = () => ({ kind: "failed", blockedRequests: 0 });
    const failed = await rejection(
      manager.navigate(session.id, "https://app.example/"),
    );

    expect(blocked).toHaveProperty("reason", "always_denied_destination");
    expect(unknown).toHaveProperty("reason", "no_matching_grant");
    expect(failed).toBeInstanceOf(NavigationFailedError);
  });

  it("runs the calls of one session one at a time, and closes after them", async () => {
    const { manager, grants, browser } = setup(publicDns);
    grants.add(projectA, "https://app.example");
    const session = await manager.open(a);
    let release = (): void => undefined;
    browser.hold = new Promise((resolve) => {
      release = resolve;
    });

    const first = manager.navigate(session.id, "https://app.example/1");
    const second = manager.navigate(session.id, "https://app.example/2");
    const closing = manager.close(session.id);
    const late = await rejection(
      manager.navigate(session.id, "https://app.example/3"),
    );
    for (let tick = 0; tick < 20; tick += 1) {
      await Promise.resolve();
    }
    expect(browser.calls).toStrictEqual(["open 0", "navigate 0 start"]);
    release();
    await Promise.all([first, second, closing]);

    expect(late).toBeInstanceOf(SessionNotFoundError);
    expect(browser.calls).toStrictEqual([
      "open 0",
      "navigate 0 start",
      "navigate 0 end",
      "navigate 0 start",
      "navigate 0 end",
      "close 0",
    ]);
  });

  it("keeps a session's navigation within its own project's grants", async () => {
    const { manager, grants } = setup(publicDns);
    grants.add(projectB, "https://app.example");
    const session = await manager.open(a);

    expect(
      await rejection(manager.navigate(session.id, "https://app.example/")),
    ).toHaveProperty("reason", "no_matching_grant");
  });
});

describe("the gate given to the browser", () => {
  it("decides URLs and connections with the project's current grants", async () => {
    const { manager, grants, browser } = setup(publicDns);
    const grant = grants.add(projectA, "https://app.example", "/app");
    grants.add(projectB, "https://b.example");
    await manager.open(a);
    const gate = browser.gates[0];
    if (gate === undefined) throw new Error("no gate");

    expect(await gate.checkUrl("https://app.example/app/x")).toStrictEqual({
      allowed: true,
      reason: "granted",
      addresses: ["93.184.216.34"],
    });
    expect(await gate.checkUrl("https://app.example/admin")).toHaveProperty(
      "allowed",
      false,
    );
    expect(await gate.checkConnection("app.example", 443)).toHaveProperty(
      "allowed",
      true,
    );
    expect(await gate.checkConnection("app.example", 8443)).toHaveProperty(
      "allowed",
      false,
    );
    expect(await gate.checkConnection("b.example", 443)).toHaveProperty(
      "allowed",
      false,
    );
    expect(gate.covers("https://app.example/app/y")).toBe(true);
    expect(gate.covers("https://app.example/apples")).toBe(false);

    grants.removeGrant(a, grant.id);

    expect(await gate.checkConnection("app.example", 443)).toHaveProperty(
      "allowed",
      false,
    );
    expect(gate.covers("https://app.example/app/y")).toBe(false);
  });

  it("allows a tunnel to a granted http origin and refuses odd hosts and ports", async () => {
    const { manager, grants, browser } = setup();
    grants.add(projectA, "http://127.0.0.1:3000", "/", true);
    grants.add(projectA, "http://[::1]:3000", "/", true);
    await manager.open(a);
    const gate = browser.gates[0];
    if (gate === undefined) throw new Error("no gate");

    expect(await gate.checkConnection("127.0.0.1", 3000)).toStrictEqual({
      allowed: true,
      reason: "granted",
      addresses: ["127.0.0.1"],
    });
    expect(await gate.checkConnection("[::1]", 3000)).toHaveProperty(
      "allowed",
      true,
    );
    for (const [host, port] of [
      ["127.0.0.1", 0],
      ["127.0.0.1", 70000],
      ["127.0.0.1/x", 3000],
      ["user@127.0.0.1", 3000],
      ["", 3000],
      ["169.254.169.254", 80],
    ] as const) {
      expect(await gate.checkConnection(host, port)).toHaveProperty(
        "allowed",
        false,
      );
    }
  });
});

describe("SessionManager capture", () => {
  async function loaded(url = "https://app.example/app/home?token=x") {
    const context = setup(publicDns);
    context.grants.add(projectA, "https://app.example", "/app");
    const session = await context.manager.open(a);
    await context.manager.navigate(session.id, url);
    return { ...context, session };
  }

  it("stores a snapshot with sanitized evidence, publishing content before the snapshot", async () => {
    const { manager, session, events, artifactStore, snapshotStore } =
      await loaded();

    const { snapshot, evidence } = await manager.capture(session.id);

    expect(snapshot).toMatchObject({
      url: "https://app.example/app/home",
      viewport: { width: 1280, height: 800 },
      capturedAt: new Date(1_000_000).toISOString(),
      complete: true,
      limitations: [],
    });
    expect(snapshot.projectId.equals(a)).toBe(true);
    expect(evidence.map((item) => [item.kind, item.mediaType])).toStrictEqual([
      ["screenshot", "image/png"],
      ["dom", "text/html; charset=utf-8"],
      ["css", "text/css; charset=utf-8"],
    ]);
    expect(events).toStrictEqual([
      "publish 4",
      `publish ${String(evidence[1]?.byteSize)}`,
      `publish ${String(evidence[2]?.byteSize)}`,
      "add 3",
    ]);
    const decode = (item: Evidence | undefined) =>
      String.fromCharCode(
        ...(artifactStore.stored.get(item?.sha256 ?? "") ?? []),
      );
    expect(decode(evidence[1])).toBe(`${evidencePolicy}<p>Mail [redacted]</p>`);
    expect(decode(evidence[2])).toBe(
      "/* source: https://app.example/s.css */\na{color:red} \n",
    );
    expect(snapshotStore.snapshots).toHaveLength(1);
  });

  it.each([
    ["the page left the scope", "https://app.example/admin"],
    ["the page is not a URL", "about:blank"],
  ])("stores nothing when %s", async (_description, url) => {
    const { manager, session, browser, events } = await loaded();
    browser.raw = (current) => ({ ...new FakeBrowser().raw(current), url });

    expect(await rejection(manager.capture(session.id))).toBeInstanceOf(
      CaptureNotInScopeError,
    );
    expect(events).toStrictEqual([]);
  });

  it("collects nothing when the loaded page is outside the scope", async () => {
    const { manager, session, browser, events } = await loaded();
    browser.lastUrl = "https://app.example/admin";

    expect(await rejection(manager.capture(session.id))).toBeInstanceOf(
      CaptureNotInScopeError,
    );
    expect(
      browser.calls.filter((call) => call.startsWith("capture")),
    ).toStrictEqual([]);
    expect(events).toStrictEqual([]);
  });

  it("does not sanitize raw content far beyond its limit", async () => {
    const { manager, session, browser } = await loaded();
    const huge = "x".repeat(4 * 10 * 1024 * 1024 + 1);
    browser.raw = (url) => ({
      ...new FakeBrowser().raw(url),
      // Both would be small once sanitized: script bodies and CSS comments
      // are removed. The raw size alone refuses them.
      document: {
        kind: "document",
        children: [
          {
            kind: "element",
            name: "SCRIPT",
            attributes: [],
            children: [{ kind: "text", value: huge }],
          },
        ],
      },
      styleSheets: [{ sourceUrl: "/s.css", text: `/*${huge}*/` }],
    });

    const { snapshot, evidence, blueprint } = await manager.capture(session.id);

    // No blueprint either: it is derived only from a sanitized document.
    expect(snapshot.limitations).toStrictEqual([
      "blueprint_not_derived",
      "css_too_large",
      "dom_too_large",
    ]);
    expect(evidence.map((item) => item.kind)).toStrictEqual(["screenshot"]);
    expect(blueprint).toBeUndefined();
  });

  it("records what the evidence leaves out, sorted", async () => {
    const { manager, session, browser } = await loaded();
    const document: DomNode = {
      kind: "document",
      children: [
        { kind: "element", name: "IFRAME", attributes: [], children: [] },
        { kind: "element", name: "CANVAS", attributes: [], children: [] },
      ],
    };
    browser.raw = (url) => ({
      ...new FakeBrowser().raw(url),
      document,
      limitations: ["shadow_roots_not_captured", "screenshot_clipped"],
    });

    const { snapshot } = await manager.capture(session.id);

    expect(snapshot.limitations).toStrictEqual([
      "canvas_not_captured",
      "frames_not_captured",
      "screenshot_clipped",
      "shadow_roots_not_captured",
    ]);
    expect(snapshot.complete).toBe(true);
  });

  it("does not store evidence above its size limit and marks the snapshot partial", async () => {
    const { manager, session, browser } = await loaded();
    browser.raw = (url) => ({
      ...new FakeBrowser().raw(url),
      screenshot: new Uint8Array(20 * 1024 * 1024 + 1),
      styleSheets: [
        { sourceUrl: "/s.css", text: "p{} ".repeat(3 * 1024 * 1024) },
      ],
    });

    const { snapshot, evidence } = await manager.capture(session.id);

    expect(snapshot.complete).toBe(false);
    expect(snapshot.limitations).toStrictEqual([
      "css_too_large",
      "screenshot_too_large",
    ]);
    expect(evidence.map((item) => item.kind)).toStrictEqual(["dom"]);
  }, 30_000);

  it("stores evidence exactly at its size limit", async () => {
    const { manager, session, browser } = await loaded();
    browser.raw = (url) => ({
      ...new FakeBrowser().raw(url),
      screenshot: new Uint8Array(20 * 1024 * 1024),
    });

    const { snapshot, evidence } = await manager.capture(session.id);

    expect(snapshot.complete).toBe(true);
    expect(evidence.map((item) => item.kind)).toContain("screenshot");
  });

  it("runs in the session's queue and fails for a closed session", async () => {
    const { manager, session, browser } = await loaded();
    let release = (): void => undefined;
    browser.hold = new Promise((resolve) => {
      release = resolve;
    });
    const navigation = manager.navigate(
      session.id,
      "https://app.example/app/next",
    );
    const capture = manager.capture(session.id);
    await Promise.resolve();
    expect(
      browser.calls.filter((call) => call.startsWith("capture")),
    ).toStrictEqual([]);

    release();
    await navigation;
    expect((await capture).snapshot.url).toBe("https://app.example/app/next");

    await manager.close(session.id);
    expect(await rejection(manager.capture(session.id))).toBeInstanceOf(
      SessionNotFoundError,
    );
  });
});

describe("SessionManager section capture", () => {
  const card: DomNode = {
    kind: "element",
    name: "SECTION",
    attributes: [["class", "card"]],
    children: [
      {
        kind: "element",
        name: "H2",
        attributes: [],
        children: [{ kind: "text", value: "Inside ana@example.com" }],
      },
    ],
  };
  const page: DomNode = {
    kind: "document",
    children: [
      {
        kind: "element",
        name: "HTML",
        attributes: [["lang", "pt-BR"]],
        children: [
          {
            kind: "element",
            name: "HEAD",
            attributes: [],
            children: [
              {
                kind: "element",
                name: "TITLE",
                attributes: [],
                children: [{ kind: "text", value: "The page" }],
              },
            ],
          },
          {
            kind: "element",
            name: "BODY",
            attributes: [],
            children: [
              {
                kind: "element",
                name: "H1",
                attributes: [],
                children: [{ kind: "text", value: "Outside" }],
              },
              card,
            ],
          },
        ],
      },
    ],
  };

  async function loaded() {
    const context = setup(publicDns);
    context.grants.add(projectA, "https://app.example", "/app");
    const session = await context.manager.open(a);
    await context.manager.navigate(session.id, "https://app.example/app/home");
    context.browser.raw = (url) => ({
      ...new FakeBrowser().raw(url),
      document: page,
      section: {
        element: card,
        matches: 2,
        box: { x: 0, y: 900.4, width: 1280, height: 400 },
        ancestors: [],
      },
    });
    return { ...context, session };
  }

  it("observes only the section, and records its selector with its secrets redacted", async () => {
    const { manager, session, browser, artifactStore } = await loaded();
    const selector = '.card[data-mail="ana@example.com"]';

    const { snapshot, evidence, blueprint } = await manager.capture(
      session.id,
      selector,
    );

    // The browser resolves the selector as it was asked.
    expect(browser.calls.at(-1)).toBe(`capture 0 ${selector}`);
    expect(snapshot.section).toBe('.card[data-mail="[redacted]"]');
    const dom = String.fromCharCode(
      ...(artifactStore.stored.get(evidence[1]?.sha256 ?? "") ?? []),
    );
    expect(dom).toContain("Inside [redacted]");
    expect(dom).not.toContain("Outside");
    expect(dom).not.toContain("The page");
    expect(blueprint).toMatchObject({
      schemaVersion: 9,
      target: {
        title: "The page",
        language: "pt-BR",
        section: {
          selector: '.card[data-mail="[redacted]"]',
          matches: 2,
          box: { x: 0, y: 900, width: 1280, height: 400 },
        },
      },
      structure: { headings: [{ level: 2, text: "Inside [redacted]" }] },
    });
    expect(blueprint?.coverage.notCovered).toContain("outside_section");
  });

  it("records no section for the whole page", async () => {
    const { manager, session, browser } = await loaded();

    const { snapshot, blueprint } = await manager.capture(session.id);

    expect(browser.calls.at(-1)).toBe("capture 0");
    expect(snapshot.section).toBeNull();
    expect(
      blueprint?.schemaVersion === 9 ? blueprint.target.section : undefined,
    ).toBeNull();
    expect(blueprint?.structure.headings).toHaveLength(2);
  });

  it.each([
    ["empty", ""],
    ["blank", "  "],
    ["over 300 characters", "a".repeat(301)],
    ["with a line break", "main\n.card"],
  ])(
    "refuses a selector %s before collecting anything",
    async (_description, selector) => {
      const { manager, session, browser, events } = await loaded();

      expect(
        await rejection(manager.capture(session.id, selector)),
      ).toBeInstanceOf(InvalidSectionError);
      expect(
        await rejection(
          manager.scan(
            session.id,
            "https://app.example/app/home",
            [namedViewports.desktop],
            { beforeViewport: () => true, afterNavigation: () => true },
            selector,
          ),
        ),
      ).toBeInstanceOf(InvalidSectionError);
      expect(
        browser.calls.filter((call) => call.startsWith("capture")),
      ).toStrictEqual([]);
      expect(events).toStrictEqual([]);
    },
  );

  it("reads the section's contrast within what the browser found it in", async () => {
    const { manager, session, browser } = await loaded();
    const [body] = new FakeBrowser().raw("https://app.example/").styles;
    if (body === undefined) {
      throw new Error("The fake page has a body.");
    }
    const section = browser.raw("https://app.example/").section;
    const contrastWithin = async (
      ancestors: readonly StyledElement[] | undefined,
    ) => {
      browser.raw = (url) => ({
        ...new FakeBrowser().raw(url),
        document: page,
        // White text in a section with no background of its own.
        styles: [
          { ...body, name: "SECTION" },
          {
            ...body,
            name: "P",
            parent: 0,
            color: "rgb(255, 255, 255)",
            ownText: true,
          },
        ],
        ...(section === undefined
          ? {}
          : { section: { ...section, ancestors } }),
      });
      const { blueprint } = await manager.capture(session.id, ".card");
      return blueprint?.schemaVersion === 9
        ? blueprint.accessibility?.contrast
        : undefined;
    };

    expect(
      await contrastWithin([{ ...body, backgroundColor: "rgb(17, 17, 17)" }]),
    ).toMatchObject({ checked: 1, below: { normal: 0 } });
    expect(await contrastWithin(undefined)).toMatchObject({
      checked: 0,
      unknown: 1,
    });
  });

  it("derives no blueprint of a section of a page too large to sanitize", async () => {
    const { manager, session, browser } = await loaded();
    const huge = "x".repeat(4 * 10 * 1024 * 1024 + 1);
    const section = browser.raw("https://app.example/").section;
    browser.raw = (url) => ({
      ...new FakeBrowser().raw(url),
      document: {
        kind: "document",
        children: [
          {
            kind: "element",
            name: "SCRIPT",
            attributes: [],
            children: [{ kind: "text", value: huge }],
          },
          card,
        ],
      },
      ...(section === undefined ? {} : { section }),
    });

    const { snapshot, evidence, blueprint } = await manager.capture(
      session.id,
      ".card",
    );

    // The section's evidence is small; the page it is read in is not.
    expect(evidence.map((item) => item.kind)).toContain("dom");
    expect(snapshot.limitations).toContain("blueprint_not_derived");
    expect(blueprint).toBeUndefined();
  }, 30_000);

  it("stores nothing when the browser finds no section", async () => {
    const { manager, session, browser, events, snapshotStore } = await loaded();
    browser.raw = (url) => new FakeBrowser().raw(url);

    expect(
      await rejection(manager.capture(session.id, ".gone")),
    ).toBeInstanceOf(SectionNotFoundError);
    expect(events).toStrictEqual([]);
    expect(snapshotStore.snapshots).toHaveLength(0);
  });

  it("captures the section at each viewport of a scan, and fails only those where it is not found", async () => {
    const { manager, session, browser } = await loaded();
    const found = browser.raw;
    browser.raw = (url) =>
      browser.size.width === 768 ? new FakeBrowser().raw(url) : found(url);

    const scanned = await manager.scan(
      session.id,
      "https://app.example/app/home",
      [namedViewports.mobile, namedViewports.tablet, namedViewports.desktop],
      { beforeViewport: () => true, afterNavigation: () => true },
      ".card",
    );

    expect(
      browser.calls.filter((call) => call.startsWith("capture")),
    ).toStrictEqual(["capture 0 .card", "capture 0 .card", "capture 0 .card"]);
    expect(
      scanned.map((viewport) =>
        "error" in viewport
          ? viewport.error instanceof SectionNotFoundError
          : viewport.capture?.snapshot.section,
      ),
    ).toStrictEqual([".card", true, ".card"]);
  });
});

describe("SessionManager capture blueprints", () => {
  async function loaded(url: string) {
    const context = setup(publicDns);
    context.grants.add(projectA, "https://app.example", "/");
    const session = await context.manager.open(a);
    await context.manager.navigate(session.id, url);
    return { ...context, session };
  }

  it("derives a blueprint from the capture and stores it with the snapshot", async () => {
    const { manager, session, snapshotStore } = await loaded(
      "https://app.example/app/home?token=x",
    );

    const { snapshot, evidence, blueprint } = await manager.capture(session.id);

    expect(snapshot.limitations).toStrictEqual([]);
    expect(blueprint).toMatchObject({
      id: "01890000-0000-7000-a000-000000000005",
      projectId: projectA,
      referenceId: "01890000-0000-7000-b000-000000000001",
      target: {
        url: "https://app.example/app/home",
        capturedAt: snapshot.capturedAt,
      },
      provenance: {
        snapshotId: snapshot.id.value,
        evidence: evidence.map((item) => ({
          id: item.id.value,
          kind: item.kind,
          sha256: item.sha256,
        })),
        producer: { name: "velltric", version: "0.0.0-test" },
      },
    });
    expect(blueprint?.style.samples[0]).toMatchObject({
      element: "body",
      fontFamily: "Inter, sans-serif",
    });
    expect(snapshotStore.blueprints).toStrictEqual([blueprint]);
  });

  it.each([
    ["https://app.example/docs", "01890000-0000-7000-b000-000000000002"],
    ["https://app.example/docs/api", "01890000-0000-7000-b000-000000000002"],
    ["https://app.example/docsite", "01890000-0000-7000-b000-000000000001"],
  ])(
    "names the reference with the longest matching path for %s",
    async (url, reference) => {
      const { manager, session } = await loaded(url);

      const { blueprint } = await manager.capture(session.id);

      expect(blueprint?.referenceId).toBe(reference);
    },
  );

  it("names no reference for a project without one on the page's origin", async () => {
    const context = setup(publicDns);
    context.grants.add(projectB, "https://app.example", "/");
    const session = await context.manager.open(b);
    await context.manager.navigate(session.id, "https://app.example/");

    const { blueprint } = await context.manager.capture(session.id);

    expect(blueprint?.referenceId).toBeNull();
  });

  it("derives the layout from the page's size and its sanitized style sheets", async () => {
    const { manager, session, browser } = await loaded("https://app.example/");
    const raw = browser.raw;
    browser.raw = (url) => ({
      ...raw(url),
      pageSize: { width: 1500.2, height: 3000 },
      styleSheets: [
        {
          // The source is written in a comment, where no rule is read.
          sourceUrl: "https://app.example/@media(min-width:1px)?v=1",
          // It ends mid-statement; the next sheet starts afresh.
          text: "@media (min-width: 768px) { a { color: red } } /* @media (min-width: 2px) {} */ @import 'x.css'",
        },
        {
          sourceUrl: "https://app.example/b.css",
          text: "@media (max-width: 47.99em) { a { background: url(/x.png?token=y) } }",
        },
      ],
    });

    const { blueprint } = await manager.capture(session.id);

    const layout =
      blueprint?.schemaVersion === 9 ? blueprint.layout : undefined;
    expect(layout?.page).toStrictEqual({
      width: 1501,
      height: 3000,
      horizontalOverflow: true,
    });
    expect(layout?.breakpoints).toStrictEqual([
      { feature: "max-width", width: "47.99em", conditions: 1 },
      { feature: "min-width", width: "768px", conditions: 1 },
    ]);
    expect(layout?.regions).toStrictEqual([]);
  });

  it("derives the states from what the browser observed, and records when it observed none", async () => {
    const { manager, session, browser } = await loaded("https://app.example/");
    const raw = browser.raw;
    browser.raw = (url) => ({
      ...raw(url),
      states: {
        targets: 2,
        focusable: 1,
        truncated: false,
        hover: {
          changed: [],
          revealed: [{ x: 1, y: 2, width: 3, height: 4 }],
        },
        focus: { changed: [], revealed: [] },
      },
      running: { animations: [], truncated: false },
      network: { requests: [], truncated: false },
    });

    const { blueprint } = await manager.capture(session.id);

    expect(
      blueprint?.schemaVersion === 9 ? blueprint.states : undefined,
    ).toMatchObject({
      targets: 2,
      focusable: 1,
      hover: { revealed: { elements: 1 } },
    });

    browser.raw = (url) => ({ ...raw(url), states: undefined });
    const second = await manager.capture(session.id);

    expect(
      second.blueprint?.schemaVersion === 9 ? second.blueprint.states : 0,
    ).toBeNull();
    expect(second.blueprint?.limitations).toContain("states_not_captured");
  });

  it("derives the network from the requests the browser read, without their queries, and records when it read none", async () => {
    const { manager, session, browser } = await loaded("https://app.example/");
    const raw = browser.raw;
    const request = {
      type: "Script",
      outcome: "finished" as const,
      status: 200,
      protocol: "h2",
      mimeType: "text/javascript",
      bytes: 900,
      redirect: false,
    };
    browser.raw = (url) => ({
      ...raw(url),
      network: {
        requests: [
          { ...request, url: "https://app.example/app.js?session=private" },
          { ...request, url: "https://cdn.example/lib.js#private" },
        ],
        truncated: true,
      },
    });

    const { blueprint } = await manager.capture(session.id);

    const network =
      blueprint?.schemaVersion === 9 ? blueprint.network : undefined;
    expect(network?.requests).toBe(2);
    expect(network?.origins).toStrictEqual([
      {
        origin: "https://app.example",
        firstParty: true,
        requests: 1,
        bytes: 900,
      },
      {
        origin: "https://cdn.example",
        firstParty: false,
        requests: 1,
        bytes: 900,
      },
    ]);
    expect(network?.largest.map((resource) => resource.path)).toStrictEqual([
      "/app.js",
      "/lib.js",
    ]);
    expect(JSON.stringify(blueprint)).not.toContain("private");
    expect(blueprint?.limitations).toContain("network_truncated");

    browser.raw = (url) => ({ ...raw(url), network: undefined });
    const second = await manager.capture(session.id);

    expect(
      second.blueprint?.schemaVersion === 9 ? second.blueprint.network : 0,
    ).toBeNull();
    expect(second.blueprint?.limitations).toContain("network_not_captured");
    expect(second.blueprint?.limitations).not.toContain("network_truncated");
  });

  it("reads custom properties from the sheets that apply on screen, in their order, and keeps every sheet as evidence", async () => {
    const { manager, session, browser, artifactStore } = await loaded(
      "https://app.example/",
    );
    const raw = browser.raw;
    browser.raw = (url) => ({
      ...raw(url),
      styleSheets: [
        { sourceUrl: "/a.css", text: ":root { --brand: #111111 }" },
        {
          sourceUrl: "/print.css",
          text: ":root { --brand: #222222; --ink: black }",
          media: "print",
        },
        {
          sourceUrl: "/b.css",
          text: ":root { --brand: #333333 }",
          media: "screen",
        },
      ],
    });

    const { blueprint, evidence } = await manager.capture(session.id);

    expect(
      blueprint?.schemaVersion === 9
        ? blueprint.tokens.customProperties
        : undefined,
    ).toStrictEqual([{ name: "--brand", value: "#333333" }]);
    const css = evidence.find((item) => item.kind === "css");
    expect(
      String.fromCharCode(
        ...(artifactStore.stored.get(css?.sha256 ?? "") ?? []),
      ),
    ).toContain("--ink: black");
  });

  it("reads breakpoints from style sheets sanitized but too large to store, and none from those too large to sanitize", async () => {
    const { manager, session, browser } = await loaded("https://app.example/");
    const raw = browser.raw;
    browser.raw = (url) => ({
      ...raw(url),
      styleSheets: [
        {
          sourceUrl: "/s.css",
          text: `@media (min-width: 768px) {} ${"p{} ".repeat(3 * 1024 * 1024)}`,
        },
      ],
    });
    const stored = await manager.capture(session.id);

    browser.raw = (url) => ({
      ...raw(url),
      styleSheets: [
        {
          sourceUrl: "/s.css",
          text: `@media (min-width: 768px) {} /*${"x".repeat(4 * 10 * 1024 * 1024)}*/`,
        },
      ],
    });
    const unread = await manager.capture(session.id);

    expect(stored.snapshot.limitations).toStrictEqual(["css_too_large"]);
    expect(
      stored.blueprint?.schemaVersion === 9
        ? stored.blueprint.layout.breakpoints
        : undefined,
    ).toStrictEqual([{ feature: "min-width", width: "768px", conditions: 1 }]);
    expect(stored.blueprint?.limitations).toStrictEqual(["css_too_large"]);
    expect(unread.snapshot.limitations).toStrictEqual(["css_too_large"]);
    expect(
      unread.blueprint?.schemaVersion === 9
        ? unread.blueprint.layout.breakpoints
        : undefined,
    ).toStrictEqual([]);
    // Unread, the breakpoints and custom properties are unknown, not absent.
    expect(unread.blueprint?.limitations).toStrictEqual([
      "css_too_large",
      "layout_truncated",
      "tokens_truncated",
    ]);
  }, 30_000);

  it("stores the snapshot without a blueprint when deriving one fails", async () => {
    const { manager, session, browser, snapshotStore } = await loaded(
      "https://app.example/",
    );
    const raw = browser.raw;
    browser.raw = (url) => ({
      ...raw(url),
      styles: [{ name: "BODY" } as unknown as StyledElement],
    });

    const { snapshot, evidence, blueprint } = await manager.capture(session.id);

    expect(blueprint).toBeUndefined();
    expect(snapshot.limitations).toStrictEqual(["blueprint_not_derived"]);
    expect(evidence).toHaveLength(3);
    expect(snapshotStore.snapshots).toHaveLength(1);
    expect(snapshotStore.blueprints).toHaveLength(0);
  });

  it("stores no blueprint that fails its own validation", async () => {
    const context = setup(publicDns);
    context.grants.add(projectA, "https://app.example", "/");
    const manager = new SessionManager({
      ...context.ports,
      producer: { name: "velltric", version: "v".repeat(101) },
    });
    const session = await manager.open(a);
    await manager.navigate(session.id, "https://app.example/");

    const { snapshot, blueprint } = await manager.capture(session.id);

    expect(blueprint).toBeUndefined();
    expect(snapshot.limitations).toStrictEqual(["blueprint_not_derived"]);
  });

  it("stores no blueprint larger than its limit", async () => {
    const { manager, session, browser } = await loaded("https://app.example/");
    // Control characters are escaped in JSON as six bytes each.
    const control = String.fromCharCode(1);
    const children: DomNode[] = [
      ...Array.from({ length: 200 }, (_, index) => ({
        kind: "element" as const,
        name: "H2",
        attributes: [],
        children: [
          {
            kind: "text" as const,
            value: `${String(index)}${control.repeat(300)}`,
          },
        ],
      })),
      ...Array.from({ length: 100 }, (_, index) => ({
        kind: "element" as const,
        name: "A",
        attributes: [["href", `/${String(index)}${control.repeat(600)}x`]] as [
          string,
          string,
        ][],
        children: [],
      })),
    ];
    browser.raw = (url) => ({
      url,
      viewport: { width: 1280, height: 800 },
      pageSize: { width: 1280, height: 800 },
      document: { kind: "document", children },
      styleSheets: [],
      styles: [],
      states: {
        targets: 0,
        focusable: 0,
        truncated: false,
        hover: { changed: [], revealed: [] },
        focus: { changed: [], revealed: [] },
      },
      running: { animations: [], truncated: false },
      network: { requests: [], truncated: false },
      accessibility: [],
      screenshot: Uint8Array.from([137, 80, 78, 71]),
      limitations: [],
    });

    const { snapshot, blueprint } = await manager.capture(session.id);

    expect(blueprint).toBeUndefined();
    expect(snapshot.limitations).toStrictEqual(["blueprint_not_derived"]);
  });
});

describe("SessionManager isInUse", () => {
  it("counts sessions starting, open, and stopping after the calls they accepted", async () => {
    const { manager, browser, grants } = setup(publicDns);
    grants.add(projectA, "https://app.example", "/");
    let started: () => void = () => undefined;
    const originalOpen = browser.open.bind(browser);
    browser.open = async (input) => {
      await new Promise<void>((resolve) => {
        started = resolve;
      });
      return originalOpen(input);
    };

    expect(manager.isInUse(a)).toBe(false);
    const opening = manager.open(a);
    expect(manager.isInUse(a)).toBe(true);
    expect(manager.isInUse(b)).toBe(false);
    started();
    const session = await opening;
    expect(manager.isInUse(a)).toBe(true);

    let release: () => void = () => undefined;
    browser.hold = new Promise((resolve) => {
      release = resolve;
    });
    const navigating = manager.navigate(session.id, "https://app.example/");
    const closing = manager.close(session.id);
    // Closed for callers, but its accepted navigation still runs.
    expect(manager.list(a)).toStrictEqual([]);
    expect(manager.isInUse(a)).toBe(true);
    release();
    await navigating;
    await closing;
    expect(manager.isInUse(a)).toBe(false);
    expect(
      manager.isInUse(ProjectId.from("01890000-0000-7000-8000-00000000000f")),
    ).toBe(false);
  });
});

/** The named viewports' sizes. */
function sizes(...names: ViewportName[]): Viewport[] {
  return names.map((name) => namedViewports[name]);
}

describe("SessionManager scan", () => {
  async function loaded() {
    const context = setup(publicDns);
    context.grants.add(projectA, "https://app.example", "/");
    const session = await context.manager.open(a);
    return { ...context, session };
  }

  /** Steps that capture every viewport, recording what they saw. */
  function every(seen: string[] = []): ScanSteps {
    return {
      beforeViewport: (viewport) => {
        seen.push(`before ${viewportLabel(viewport)}`);
        return true;
      },
      afterNavigation: (viewport, navigation) => {
        seen.push(`after ${viewportLabel(viewport)} ${navigation.url}`);
        return true;
      },
    };
  }

  it("navigates and captures in one turn: a call made meanwhile runs after both", async () => {
    const { manager, session, browser } = await loaded();
    let release: () => void = () => undefined;
    browser.hold = new Promise((resolve) => {
      release = resolve;
    });
    const seen: string[] = [];

    const scanned = manager.scan(
      session.id,
      "https://app.example/one",
      sizes("desktop"),
      every(seen),
    );
    const other = manager.navigate(session.id, "https://app.example/two");
    release();
    const [desktop] = await scanned;
    await other;

    expect(seen).toStrictEqual([
      "before desktop",
      "after desktop https://app.example/one",
    ]);
    expect(desktop).toMatchObject({
      viewport: namedViewports.desktop,
      navigation: { url: "https://app.example/one" },
      capture: { snapshot: { url: "https://app.example/one" } },
    });
    expect(
      browser.calls.filter((call) => !call.startsWith("open")),
    ).toStrictEqual([
      "clear 0",
      "resize 0 1280",
      "navigate 0 start",
      "navigate 0 end",
      "capture 0",
      "clear 0",
      "resize 0 1280",
      "navigate 0 start",
      "navigate 0 end",
    ]);
  });

  it("observes each viewport at its size, then renders at desktop again", async () => {
    const { manager, session, browser } = await loaded();

    const scanned = await manager.scan(
      session.id,
      "https://app.example/one",
      sizes("mobile", "tablet", "desktop"),
      every(),
    );

    expect(
      browser.calls.filter((call) => call.startsWith("resize")),
    ).toStrictEqual([
      "resize 0 390",
      "resize 0 768",
      "resize 0 1280",
      "resize 0 1280",
    ]);
    expect(
      scanned.map((viewport) =>
        "capture" in viewport
          ? [
              viewportLabel(viewport.viewport),
              viewport.capture?.snapshot.viewport,
              viewport.capture?.snapshot.limitations.includes(
                "device_not_emulated",
              ),
              viewport.capture?.blueprint?.coverage.viewports,
            ]
          : [],
      ),
    ).toStrictEqual([
      [
        "mobile",
        { width: 390, height: 844 },
        true,
        [{ width: 390, height: 844 }],
      ],
      [
        "tablet",
        { width: 768, height: 1024 },
        true,
        [{ width: 768, height: 1024 }],
      ],
      [
        "desktop",
        { width: 1280, height: 800 },
        false,
        [{ width: 1280, height: 800 }],
      ],
    ]);
    expect(
      scanned.flatMap((viewport) =>
        "capture" in viewport
          ? (viewport.capture?.blueprint?.limitations ?? [])
          : [],
      ),
    ).toContain("device_not_emulated");
  });

  it("observes sizes without a name, the device not emulated only below desktop width", async () => {
    const { manager, session, browser } = await loaded();

    const scanned = await manager.scan(
      session.id,
      "https://app.example/one",
      [
        { width: 1279, height: 2160 },
        { width: 1280, height: 320 },
        { width: 3840, height: 2160 },
      ],
      every(),
    );

    expect(
      browser.calls.filter((call) => call.startsWith("resize")),
    ).toStrictEqual([
      "resize 0 1279",
      "resize 0 1280",
      "resize 0 3840",
      "resize 0 1280",
    ]);
    expect(
      scanned.map((viewport) =>
        "capture" in viewport
          ? [
              viewportLabel(viewport.viewport),
              viewport.capture?.snapshot.viewport,
              viewport.capture?.snapshot.limitations.includes(
                "device_not_emulated",
              ),
            ]
          : [],
      ),
    ).toStrictEqual([
      ["1279x2160", { width: 1279, height: 2160 }, true],
      ["1280x320", { width: 1280, height: 320 }, false],
      ["3840x2160", { width: 3840, height: 2160 }, false],
    ]);
  });

  it("reports a failed viewport and goes on with the next", async () => {
    const { manager, session, browser } = await loaded();
    browser.outcome = (url) =>
      browser.size.width === 390
        ? { kind: "failed", blockedRequests: 0 }
        : {
            kind: "loaded",
            url,
            status: 200,
            redirects: [],
            blockedRequests: 0,
            blockedOrigins: [],
          };

    const [mobile, desktop] = await manager.scan(
      session.id,
      "https://app.example/one",
      sizes("mobile", "desktop"),
      every(),
    );

    expect(mobile).toMatchObject({ viewport: namedViewports.mobile });
    expect(
      mobile !== undefined && "error" in mobile && mobile.error,
    ).toBeInstanceOf(NavigationFailedError);
    expect(desktop).toMatchObject({
      viewport: namedViewports.desktop,
      capture: { snapshot: { viewport: { width: 1280, height: 800 } } },
    });
  });

  it("stops before a viewport, or leaves it uncaptured, as the steps decide", async () => {
    const { manager, session, browser, snapshotStore } = await loaded();

    const declined = await manager.scan(
      session.id,
      "https://app.example/one",
      sizes("mobile", "desktop"),
      {
        beforeViewport: (viewport) => viewportLabel(viewport) === "mobile",
        afterNavigation: () => false,
      },
    );

    expect(declined).toStrictEqual([
      expect.objectContaining({
        viewport: namedViewports.mobile,
        capture: undefined,
      }),
    ]);
    expect(browser.calls).not.toContain("capture 0");
    expect(snapshotStore.snapshots).toHaveLength(0);
    expect(browser.calls.at(-1)).toBe("resize 0 1280");
  });

  it("stops at a viewport whose browser is gone, keeping the captures before it, and still resizes back", async () => {
    const { manager, session, browser } = await loaded();
    browser.outcome = (url) => {
      if (browser.size.width === 768) {
        throw new BrowserUnavailableError("gone");
      }
      return {
        kind: "loaded",
        url,
        status: 200,
        redirects: [],
        blockedRequests: 0,
        blockedOrigins: [],
      };
    };

    const scanned = await manager.scan(
      session.id,
      "https://app.example/one",
      sizes("mobile", "tablet", "desktop"),
      every(),
    );

    expect(
      scanned.map((viewport) => viewportLabel(viewport.viewport)),
    ).toStrictEqual(["mobile", "tablet"]);
    expect(scanned[0]).toMatchObject({ capture: { snapshot: {} } });
    expect(
      scanned[1] !== undefined && "error" in scanned[1] && scanned[1].error,
    ).toBeInstanceOf(BrowserUnavailableError);
    expect(
      browser.calls.filter(
        (call) => call.startsWith("resize") || call.startsWith("clear"),
      ),
    ).toStrictEqual([
      "clear 0",
      "resize 0 390",
      "clear 0",
      "resize 0 768",
      "clear 0",
      "resize 0 1280",
    ]);
  });

  it("stops before the next viewport once the session is closed", async () => {
    const { manager, session, browser } = await loaded();
    let closing: Promise<void> | undefined;

    const scanned = await manager.scan(
      session.id,
      "https://app.example/one",
      sizes("mobile", "desktop"),
      {
        beforeViewport: () => true,
        afterNavigation: () => {
          closing ??= manager.close(session.id);
          return true;
        },
      },
    );
    await closing;

    expect(
      scanned.map((viewport) => viewportLabel(viewport.viewport)),
    ).toStrictEqual(["mobile", "desktop"]);
    expect(
      scanned[1] !== undefined && "error" in scanned[1] && scanned[1].error,
    ).toBeInstanceOf(SessionNotFoundError);
    expect(browser.calls.filter((call) => call === "capture 0")).toHaveLength(
      1,
    );
    expect(browser.calls.at(-1)).toBe("close 0");
  });
});

describe("deleteSnapshot", () => {
  async function twoCaptures() {
    const context = setup(publicDns);
    context.grants.add(projectA, "https://app.example", "/");
    const session = await context.manager.open(a);
    await context.manager.navigate(session.id, "https://app.example/one");
    const first = await context.manager.capture(session.id);
    // The same page again: its content is shared with the first capture.
    const second = await context.manager.capture(session.id);
    return { ...context, first, second };
  }

  it("deletes a snapshot, its evidence and blueprint, keeping content another snapshot uses", async () => {
    const { first, second, snapshotStore, artifactStore, events } =
      await twoCaptures();
    const ports = { snapshotStore, artifactStore };

    await deleteSnapshot(ports, first.snapshot.id);

    expect(snapshotStore.findSnapshot(first.snapshot.id)).toBeUndefined();
    expect(snapshotStore.listEvidence(first.snapshot.id)).toStrictEqual([]);
    expect(
      snapshotStore.findBlueprintOfSnapshot(first.snapshot.id),
    ).toBeUndefined();
    // Every content is shared with the second capture: nothing is released.
    expect(events.filter((event) => event.startsWith("release"))).toStrictEqual(
      [],
    );
    expect(artifactStore.stored.size).toBe(second.evidence.length);

    await deleteSnapshot(ports, second.snapshot.id);

    expect(artifactStore.stored.size).toBe(0);
    expect(snapshotStore.countSnapshots()).toBe(0);
  });

  it("reports a snapshot that does not exist and releases nothing", async () => {
    const { snapshotStore, artifactStore, events } = await twoCaptures();

    await expect(
      deleteSnapshot(
        { snapshotStore, artifactStore },
        SnapshotId.from("01890000-0000-7000-a000-0000000000ff"),
      ),
    ).rejects.toThrow(SnapshotNotFoundError);
    expect(events.filter((event) => event.startsWith("release"))).toStrictEqual(
      [],
    );
  });
});

describe("blueprint queries", () => {
  async function captured() {
    const context = setup(publicDns);
    context.grants.add(projectA, "https://app.example", "/");
    context.grants.add(projectB, "https://app.example", "/");
    const session = await context.manager.open(a);
    await context.manager.navigate(session.id, "https://app.example/one");
    const first = await context.manager.capture(session.id);
    await context.manager.navigate(session.id, "https://app.example/two");
    const second = await context.manager.capture(session.id);
    const other = await context.manager.open(b);
    await context.manager.navigate(other.id, "https://app.example/");
    const foreign = await context.manager.capture(other.id);
    const ports = {
      projectStore: projects,
      snapshotStore: context.snapshotStore,
    };
    return { ports, first, second, foreign };
  }

  it("reads a project's newest blueprint, or that of one of its snapshots", async () => {
    const { ports, first, second } = await captured();

    expect(getProjectBlueprint(ports, a)).toBe(second.blueprint);
    expect(getProjectBlueprint(ports, a, first.snapshot.id)).toBe(
      first.blueprint,
    );
    expect(
      getBlueprint(ports, BlueprintId.from(first.blueprint?.id ?? "")),
    ).toBe(first.blueprint);
  });

  it("reads the newest blueprint at a viewport, and none of a snapshot at another", async () => {
    const context = setup(publicDns);
    context.grants.add(projectA, "https://app.example", "/");
    const session = await context.manager.open(a);
    const scanned = await context.manager.scan(
      session.id,
      "https://app.example/one",
      sizes("mobile", "desktop"),
      {
        beforeViewport: () => true,
        afterNavigation: () => true,
      },
    );
    const ports = {
      projectStore: projects,
      snapshotStore: context.snapshotStore,
    };
    const [mobile, desktop] = scanned.map((viewport) =>
      "capture" in viewport ? viewport.capture : undefined,
    );

    expect(getProjectBlueprint(ports, a, undefined, "mobile")).toBe(
      mobile?.blueprint,
    );
    expect(getProjectBlueprint(ports, a, undefined, "desktop")).toBe(
      desktop?.blueprint,
    );
    expect(getProjectBlueprint(ports, a)).toBe(desktop?.blueprint);
    expect(() => getProjectBlueprint(ports, a, undefined, "tablet")).toThrow(
      BlueprintNotFoundError,
    );
    expect(getProjectBlueprint(ports, a, mobile?.snapshot.id, "mobile")).toBe(
      mobile?.blueprint,
    );
    expect(() =>
      getProjectBlueprint(ports, a, mobile?.snapshot.id, "desktop"),
    ).toThrow(BlueprintNotFoundError);
    // The same width at another height is another viewport.
    expect(() =>
      getProjectBlueprint(ports, a, desktop?.snapshot.id, "1280x900"),
    ).toThrow(BlueprintNotFoundError);
    expect(
      getProjectBlueprint(ports, a, desktop?.snapshot.id, "1280x800"),
    ).toBe(desktop?.blueprint);
    for (const viewport of ["watch", "3841x800", "1280X800"]) {
      expect(() => getProjectBlueprint(ports, a, undefined, viewport)).toThrow(
        UnsupportedViewportError,
      );
    }
  });

  it("refuses a snapshot of another project and reports what is missing", async () => {
    const { ports, foreign } = await captured();
    const unknown = BlueprintId.from("01890000-0000-7000-a000-0000000000ff");

    expect(() => getProjectBlueprint(ports, a, foreign.snapshot.id)).toThrow(
      SnapshotNotFoundError,
    );
    expect(() =>
      getProjectBlueprint(
        ports,
        a,
        SnapshotId.from("01890000-0000-7000-a000-0000000000ff"),
      ),
    ).toThrow(SnapshotNotFoundError);
    expect(() => getBlueprint(ports, unknown)).toThrow(BlueprintNotFoundError);
    expect(() => getProjectBlueprint(ports, ProjectId.from(missing))).toThrow(
      ProjectNotFoundError,
    );
  });

  it("reports a project or snapshot without a blueprint", () => {
    const { snapshotStore } = setup();
    const ports = { projectStore: projects, snapshotStore };
    const snapshotId = SnapshotId.from("01890000-0000-7000-a000-000000000001");
    snapshotStore.addSnapshot(
      {
        id: snapshotId,
        projectId: a,
        url: "https://app.example/",
        viewport: { width: 1280, height: 800 },
        section: null,
        capturedAt: "2026-11-30T10:00:00.000Z",
        complete: true,
        limitations: ["blueprint_not_derived"],
      },
      [],
    );

    expect(() => getProjectBlueprint(ports, a)).toThrow(BlueprintNotFoundError);
    expect(() => getProjectBlueprint(ports, a, snapshotId)).toThrow(
      BlueprintNotFoundError,
    );
  });
});
