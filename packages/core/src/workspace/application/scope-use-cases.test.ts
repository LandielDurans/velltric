import { describe, expect, it } from "vitest";

import { Project } from "../domain/project.js";
import { ProjectId } from "../domain/project-id.js";
import { ProjectName } from "../domain/project-name.js";
import type { UrlParts } from "../domain/reference-url.js";
import type { ScopeGrant } from "../domain/scope-grant.js";
import { ScopeGrantId } from "../domain/scope-grant-id.js";
import { WorkspaceValidationError } from "../domain/workspace-validation-error.js";
import { checkScope } from "./check-scope.js";
import { grantScope } from "./grant-scope.js";
import type { HostResolver } from "./host-resolver.js";
import { listScopeGrants } from "./list-scope-grants.js";
import { ProjectNotFoundError } from "./project-not-found-error.js";
import type { ProjectStore } from "./project-store.js";
import { revokeScopeGrant } from "./revoke-scope-grant.js";
import {
  ScopeGrantExistsError,
  ScopeGrantNotFoundError,
  ScopeGrantRefusedError,
} from "./scope-errors.js";
import type { ScopeGrantIdSource } from "./scope-grant-id-source.js";
import type { ScopeGrantStore } from "./scope-grant-store.js";
import type { UrlParser } from "./url-parser.js";

const projectA = "01890000-0000-7000-8000-00000000000a";
const projectB = "01890000-0000-7000-8000-00000000000b";
const missing = "01890000-0000-7000-8000-00000000000f";
const grantIds = ["1", "2", "3", "4", "5", "6"].map(
  (digit) => `01890000-0000-7000-8000-00000000000${digit}`,
);

/** Parses http(s)://host[:port]/path[?query][#fragment], enough for these tests. */
const parser: UrlParser = {
  parse(text: string): UrlParts | undefined {
    const match =
      /^([a-z]+):\/\/(?:([^@/:]*)(?::([^@/]*))?@)?(\[[^\]]+\]|[^/:?#]+)(?::(\d+))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(
        text,
      );
    if (match === null) return undefined;
    const scheme = (match[1] ?? "").toLowerCase();
    const port = match[5] ?? "";
    return {
      scheme,
      username: match[2] ?? "",
      password: match[3] ?? "",
      host: (match[4] ?? "").toLowerCase(),
      port:
        (scheme === "https" && port === "443") ||
        (scheme === "http" && port === "80")
          ? ""
          : port,
      path: match[6] ?? "/",
      hasQuery: match[7] !== undefined,
      hasFragment: match[8] !== undefined,
    };
  },
};

class Projects implements ProjectStore {
  add(): void {
    throw new Error("unused");
  }
  findById(id: ProjectId): Project | undefined {
    return [projectA, projectB].includes(id.value)
      ? Project.create({ id, name: ProjectName.from("P") })
      : undefined;
  }
  list(): readonly Project[] {
    return [];
  }
}

class Grants implements ScopeGrantStore {
  readonly grants: ScopeGrant[] = [];
  addGrant(grant: ScopeGrant): void {
    if (
      this.grants.some(
        (stored) =>
          stored.projectId.equals(grant.projectId) &&
          stored.origin.equals(grant.origin) &&
          stored.pathPrefix.equals(grant.pathPrefix),
      )
    ) {
      throw new ScopeGrantExistsError(grant.projectId);
    }
    this.grants.push(grant);
  }
  listGrants(projectId: ProjectId): readonly ScopeGrant[] {
    return this.grants
      .filter((grant) => grant.projectId.equals(projectId))
      .reverse();
  }
  removeGrant(projectId: ProjectId, grantId: ScopeGrantId): boolean {
    const index = this.grants.findIndex(
      (grant) => grant.projectId.equals(projectId) && grant.id.equals(grantId),
    );
    if (index === -1) return false;
    this.grants.splice(index, 1);
    return true;
  }
}

function setup(dns: Record<string, readonly string[]> = {}) {
  const resolved: string[] = [];
  const hostResolver: HostResolver = {
    resolve(host) {
      resolved.push(host);
      return Promise.resolve(dns[host] ?? []);
    },
  };
  const remaining = [...grantIds];
  const scopeGrantIdSource: ScopeGrantIdSource = {
    nextScopeGrantId() {
      const next = remaining.shift();
      if (next === undefined) throw new Error("No identifier left.");
      return ScopeGrantId.from(next);
    },
  };
  const store = new Grants();
  const ports = {
    projectStore: new Projects(),
    scopeGrantStore: store,
    scopeGrantIdSource,
    urlParser: parser,
    hostResolver,
  };
  const grant = (
    origin: string,
    options: {
      pathPrefix?: string;
      allowPrivateNetwork?: boolean;
      project?: string;
    } = {},
  ) =>
    grantScope(ports, {
      projectId: ProjectId.from(options.project ?? projectA),
      origin,
      ...(options.pathPrefix === undefined
        ? {}
        : { pathPrefix: options.pathPrefix }),
      allowPrivateNetwork: options.allowPrivateNetwork ?? false,
    });
  const check = (url: string, project = projectA) =>
    checkScope(ports, { projectId: ProjectId.from(project), url });
  return { ports, store, grant, check, resolved };
}

const publicDns = { "app.example.com": ["93.184.216.34"] };

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected a rejection.");
}

describe("grantScope", () => {
  it("grants a public origin after resolving it", async () => {
    const { grant, store, resolved } = setup(publicDns);

    const created = await grant("https://App.Example.com:443/");

    expect(created.origin.value).toBe("https://app.example.com");
    expect(created.pathPrefix.value).toBe("/");
    expect(created.allowPrivateNetwork).toBe(false);
    expect(store.grants).toHaveLength(1);
    expect(resolved).toStrictEqual(["app.example.com"]);
  });

  it.each([
    [
      "an always-denied literal",
      "http://169.254.169.254/",
      {},
      "always_denied_destination",
    ],
    [
      "an always-denied literal, even with the private flag",
      "http://[fe80::1]/",
      { allowPrivateNetwork: true },
      "always_denied_destination",
    ],
    [
      "a private literal without the flag",
      "http://127.0.0.1:3000/",
      {},
      "private_network_not_allowed",
    ],
    [
      "localhost without the flag",
      "http://localhost:3000/",
      {},
      "private_network_not_allowed",
    ],
    [
      "a name that resolves privately without the flag",
      "https://intranet.example/",
      {},
      "private_network_not_allowed",
    ],
    [
      "a name that resolves to metadata",
      "https://rebind.example/",
      { allowPrivateNetwork: true },
      "always_denied_destination",
    ],
    [
      "a name that resolves to nothing",
      "https://nowhere.example/",
      {},
      "unresolvable_host",
    ],
    [
      "a name whose resolver answers something that is not an address",
      "https://garbage.example/",
      { allowPrivateNetwork: true },
      "always_denied_destination",
    ],
  ] as const)("refuses %s", async (_description, origin, options, reason) => {
    const { grant, store } = setup({
      "intranet.example": ["93.184.216.34", "10.0.0.5"],
      "rebind.example": ["127.0.0.1", "169.254.169.254"],
      "garbage.example": ["93.184.216.34", "not-an-address"],
    });

    const error = await rejection(grant(origin, options));

    expect(error).toBeInstanceOf(ScopeGrantRefusedError);
    expect(error).toHaveProperty("reason", reason);
    expect(store.grants).toHaveLength(0);
  });

  it("grants private destinations with the flag", async () => {
    const { grant } = setup({ "intranet.example": ["10.0.0.5"] });

    await grant("http://127.0.0.1:3000/", { allowPrivateNetwork: true });
    await grant("http://localhost:5173/", { allowPrivateNetwork: true });
    const named = await grant("https://intranet.example/", {
      allowPrivateNetwork: true,
    });

    expect(named.allowPrivateNetwork).toBe(true);
  });

  it("validates the origin and prefix before anything else", async () => {
    const { grant, resolved } = setup(publicDns);

    expect(
      await rejection(grant("https://app.example.com/path")),
    ).toBeInstanceOf(WorkspaceValidationError);
    expect(
      await rejection(
        grant("https://app.example.com/", { pathPrefix: "/a/../b" }),
      ),
    ).toHaveProperty("code", "invalid_scope_path_prefix");
    expect(resolved).toStrictEqual([]);
  });

  it("refuses a missing project without resolving anything", async () => {
    const { grant, resolved } = setup(publicDns);

    expect(
      await rejection(grant("https://app.example.com/", { project: missing })),
    ).toBeInstanceOf(ProjectNotFoundError);
    expect(resolved).toStrictEqual([]);
  });

  it("refuses an identical grant", async () => {
    const { grant } = setup(publicDns);
    await grant("https://app.example.com/", { pathPrefix: "/app" });

    expect(
      await rejection(
        grant("https://app.example.com/", { pathPrefix: "/app/" }),
      ),
    ).toBeInstanceOf(ScopeGrantExistsError);
    await grant("https://app.example.com/", { pathPrefix: "/other" });
  });
});

describe("checkScope", () => {
  it("allows a covered URL and returns the checked addresses", async () => {
    const { grant, check } = setup(publicDns);
    await grant("https://app.example.com/");

    expect(
      await check("https://app.example.com/a/b?query=ignored#fragment"),
    ).toStrictEqual({
      allowed: true,
      reason: "granted",
      addresses: ["93.184.216.34"],
    });
  });

  it.each([
    ["another scheme", "http://app.example.com/"],
    ["another port", "https://app.example.com:8443/"],
    ["a subdomain", "https://www.app.example.com/"],
    ["a parent domain", "https://example.com/"],
    ["a lookalike", "https://app.example.com.evil.example/"],
  ])("denies %s as no_matching_grant", async (_description, url) => {
    const { grant, check } = setup({
      ...publicDns,
      "www.app.example.com": ["93.184.216.34"],
    });
    await grant("https://app.example.com/");

    expect(await check(url)).toStrictEqual({
      allowed: false,
      reason: "no_matching_grant",
    });
  });

  it("matches path prefixes on segment boundaries", async () => {
    const { grant, check } = setup(publicDns);
    await grant("https://app.example.com/", { pathPrefix: "/app" });

    expect((await check("https://app.example.com/app")).allowed).toBe(true);
    expect((await check("https://app.example.com/app/x")).allowed).toBe(true);
    expect(await check("https://app.example.com/apples")).toStrictEqual({
      allowed: false,
      reason: "no_matching_grant",
    });
    expect(await check("https://app.example.com/")).toStrictEqual({
      allowed: false,
      reason: "no_matching_grant",
    });
  });

  it.each([
    ["text that is not a URL", "not a url", "invalid_url"],
    ["credentials", "https://user:pw@app.example.com/", "invalid_url"],
    ["another scheme", "ftp://app.example.com/", "invalid_url"],
    ["a trailing dot", "https://app.example.com./", "trailing_dot_host"],
    [
      "a metadata literal",
      "http://169.254.169.254/latest/meta-data",
      "always_denied_destination",
    ],
    [
      "an IPv4-mapped metadata literal",
      "http://[::ffff:a9fe:a9fe]/",
      "always_denied_destination",
    ],
  ])("denies %s as %s", async (_description, url, reason) => {
    const { grant, check } = setup(publicDns);
    await grant("https://app.example.com/");

    expect(await check(url)).toStrictEqual({ allowed: false, reason });
  });

  it("denies a granted name that now resolves to a private address (rebinding)", async () => {
    const dns: Record<string, string[]> = {
      "app.example.com": ["93.184.216.34"],
    };
    const { grant, check } = setup(dns);
    await grant("https://app.example.com/");

    dns["app.example.com"] = ["127.0.0.1"];

    expect(await check("https://app.example.com/")).toStrictEqual({
      allowed: false,
      reason: "private_destination_not_granted",
    });
  });

  it("denies when any resolved address is always denied, even with the private flag", async () => {
    const dns: Record<string, string[]> = { "app.example.com": ["10.0.0.1"] };
    const { grant, check } = setup(dns);
    await grant("https://app.example.com/", { allowPrivateNetwork: true });

    dns["app.example.com"] = ["10.0.0.1", "169.254.169.254"];

    expect(await check("https://app.example.com/")).toStrictEqual({
      allowed: false,
      reason: "always_denied_destination",
    });
  });

  it("denies a granted name that no longer resolves", async () => {
    const dns: Record<string, string[]> = { ...publicDns };
    const { grant, check } = setup(dns);
    await grant("https://app.example.com/");

    dns["app.example.com"] = [];

    expect(await check("https://app.example.com/")).toStrictEqual({
      allowed: false,
      reason: "unresolvable_host",
    });
  });

  it("allows a private literal only on the granted origin", async () => {
    const { grant, check } = setup();
    await grant("http://127.0.0.1:3000/", { allowPrivateNetwork: true });

    expect((await check("http://127.0.0.1:3000/x")).allowed).toBe(true);
    expect(await check("http://127.0.0.1:4000/")).toStrictEqual({
      allowed: false,
      reason: "no_matching_grant",
    });
  });

  it.each([
    ["http://127.0.0.1:3000/", ["127.0.0.1"]],
    ["http://[::1]:3000/", ["::1"]],
    ["http://localhost:3000/", ["127.0.0.1", "::1"]],
    ["http://app.localhost:3000/", ["127.0.0.1", "::1"]],
  ])(
    "returns the addresses %s stands for, without resolving it",
    async (origin, addresses) => {
      const { grant, check, resolved } = setup();
      await grant(origin, { allowPrivateNetwork: true });

      expect(await check(origin)).toStrictEqual({
        allowed: true,
        reason: "granted",
        addresses,
      });
      expect(resolved).toStrictEqual([]);
    },
  );

  it("allows a private destination when any covering grant allows it, whatever their order", async () => {
    for (const order of [
      ["/", "/app"],
      ["/app", "/"],
    ] as const) {
      const dns: Record<string, string[]> = {
        "app.example.com": ["93.184.216.34"],
      };
      const { grant, check } = setup(dns);
      for (const pathPrefix of order) {
        await grant("https://app.example.com/", {
          pathPrefix,
          allowPrivateNetwork: pathPrefix === "/app",
        });
      }
      dns["app.example.com"] = ["10.0.0.5"];

      expect((await check("https://app.example.com/app/x")).allowed).toBe(true);
      expect(await check("https://app.example.com/other")).toStrictEqual({
        allowed: false,
        reason: "private_destination_not_granted",
      });
    }
  });

  it("does not resolve names that no grant covers", async () => {
    const { check, resolved } = setup(publicDns);

    await check("https://app.example.com/");

    expect(resolved).toStrictEqual([]);
  });

  it("uses only the grants of the requested project", async () => {
    const { grant, check } = setup(publicDns);
    await grant("https://app.example.com/", { project: projectB });

    expect(await check("https://app.example.com/")).toStrictEqual({
      allowed: false,
      reason: "no_matching_grant",
    });
    expect((await check("https://app.example.com/", projectB)).allowed).toBe(
      true,
    );
  });

  it("fails for a missing project", async () => {
    const { check } = setup();

    expect(
      await rejection(check("https://app.example.com/", missing)),
    ).toBeInstanceOf(ProjectNotFoundError);
  });
});

describe("revokeScopeGrant and listScopeGrants", () => {
  it("revokes a grant, after which the URL is denied", async () => {
    const { grant, check, ports } = setup(publicDns);
    const created = await grant("https://app.example.com/");

    revokeScopeGrant(ports, {
      projectId: ProjectId.from(projectA),
      grantId: created.id,
    });

    expect(await check("https://app.example.com/")).toStrictEqual({
      allowed: false,
      reason: "no_matching_grant",
    });
    expect(listScopeGrants(ports, ProjectId.from(projectA))).toStrictEqual([]);
  });

  it("refuses to revoke a grant of another project or an unknown grant", async () => {
    const { grant, ports } = setup(publicDns);
    const created = await grant("https://app.example.com/");

    expect(() => {
      revokeScopeGrant(ports, {
        projectId: ProjectId.from(projectB),
        grantId: created.id,
      });
    }).toThrow(ScopeGrantNotFoundError);
    expect(listScopeGrants(ports, ProjectId.from(projectA))).toHaveLength(1);
    expect(() => {
      revokeScopeGrant(ports, {
        projectId: ProjectId.from(missing),
        grantId: created.id,
      });
    }).toThrow(ProjectNotFoundError);
  });

  it("lists only the grants of the requested project", async () => {
    const { grant, ports } = setup(publicDns);
    await grant("https://app.example.com/");
    await grant("https://app.example.com/", {
      project: projectB,
      pathPrefix: "/b",
    });

    expect(
      listScopeGrants(ports, ProjectId.from(projectA)).map(
        (g) => g.pathPrefix.value,
      ),
    ).toStrictEqual(["/"]);
    expect(() => listScopeGrants(ports, ProjectId.from(missing))).toThrow(
      ProjectNotFoundError,
    );
  });
});
