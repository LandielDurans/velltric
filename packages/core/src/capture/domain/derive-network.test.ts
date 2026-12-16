import { describe, expect, it } from "vitest";

import { blueprintLimits } from "./blueprint.js";
import {
  deriveNetwork,
  type NetworkRequest,
  type NetworkSource,
} from "./derive-network.js";

/** Locates `https://host/path?query#fragment`, enough for these tests. */
const locate: NetworkSource["locate"] = (url) => {
  const match = /^(https?:\/\/[^/?#]+)([^?#]*)/.exec(url);
  return match === null
    ? undefined
    : {
        origin: match[1] ?? "",
        path: match[2] === "" ? "/" : (match[2] ?? ""),
      };
};

const request = (
  url: string,
  fields: Partial<NetworkRequest> = {},
): NetworkRequest => ({
  url,
  type: "Script",
  outcome: "finished",
  status: 200,
  protocol: "h2",
  mimeType: "text/javascript",
  bytes: 100,
  redirect: false,
  ...fields,
});

const derive = (requests: readonly NetworkRequest[], truncated = false) =>
  deriveNetwork({
    capture: { requests, truncated },
    page: "https://app.example",
    locate,
  });

const network = (requests: readonly NetworkRequest[]) => {
  const derived = derive(requests).network;
  if (derived === null) {
    throw new Error("Expected a network.");
  }
  return derived;
};

describe("deriveNetwork", () => {
  it("derives nothing when the requests were not read", () => {
    expect(
      deriveNetwork({
        capture: undefined,
        page: "https://app.example",
        locate,
      }),
    ).toStrictEqual({ network: null, truncated: false });
  });

  it("counts every kind of resource by type, in any case, and others as other", () => {
    const { types } = network([
      request("https://app.example/", { type: "Document" }),
      request("https://app.example/a.css", { type: "stylesheet" }),
      request("https://app.example/a.png", { type: "IMAGE" }),
      request("https://app.example/a.woff", { type: "Font" }),
      request("https://app.example/a.mp4", { type: "Media" }),
      request("https://app.example/api", { type: "Fetch" }),
      request("https://app.example/xhr", { type: "XHR" }),
      request("https://app.example/ws", { type: "WebSocket" }),
      request("https://app.example/ping", { type: "Ping" }),
      request("https://app.example/manifest", { type: "Manifest" }),
      request("https://app.example/hasOwnProperty", { type: "constructor" }),
    ]);

    expect(
      Object.fromEntries(
        Object.entries(types).map(([type, count]) => [type, count.requests]),
      ),
    ).toStrictEqual({
      document: 1,
      stylesheet: 1,
      script: 0,
      image: 1,
      font: 1,
      media: 1,
      fetch: 1,
      xhr: 1,
      websocket: 1,
      other: 3,
    });
  });

  it("counts requests by status class, and how those without a response ended", () => {
    const { statuses } = network([
      request("https://app.example/1", { status: 200 }),
      request("https://app.example/2", { status: 299 }),
      request("https://app.example/3", { status: 300 }),
      request("https://app.example/4", { status: 399 }),
      request("https://app.example/5", { status: 400 }),
      request("https://app.example/6", { status: 499 }),
      request("https://app.example/7", { status: 500 }),
      request("https://app.example/8", { status: 599 }),
      request("https://app.example/9", { status: 199 }),
      request("https://app.example/10", { status: 600 }),
      request("https://app.example/11", { status: 200.5 }),
      request("https://app.example/12", { outcome: "failed", status: null }),
      request("https://app.example/13", { outcome: "failed", status: 200 }),
      request("https://app.example/14", { outcome: "refused", status: 403 }),
      request("https://app.example/15", { outcome: "pending", status: null }),
      request("https://app.example/16", { outcome: "pending", status: 200 }),
      request("https://app.example/17", { status: null }),
    ]);

    expect(statuses).toStrictEqual({
      "2xx": 3,
      "3xx": 2,
      "4xx": 2,
      "5xx": 2,
      other: 4,
      failed: 2,
      refused: 1,
      pending: 1,
    });
  });

  it("counts responses by protocol, never a refused request or one without a response", () => {
    const { protocols, requests } = network([
      request("https://app.example/1", { protocol: "http/1.0" }),
      request("https://app.example/2", { protocol: "HTTP/1.1" }),
      request("https://app.example/3", { protocol: "h2" }),
      request("https://app.example/4", { protocol: "h3" }),
      request("https://app.example/5", { protocol: "h3-29" }),
      request("https://app.example/6", { protocol: "data" }),
      request("https://app.example/7", { protocol: "" }),
      request("https://app.example/8", { protocol: "h2c" }),
      request("https://app.example/9", {
        outcome: "refused",
        status: 403,
        protocol: "http/1.1",
      }),
      request("https://app.example/10", {
        outcome: "pending",
        status: null,
        protocol: "h2",
      }),
    ]);

    expect(requests).toBe(10);
    expect(protocols).toStrictEqual({
      "http/1.1": 2,
      h2: 1,
      h3: 2,
      other: 3,
    });
  });

  it("counts redirect hops that answered a redirect, each a request of its own", () => {
    const derived = network([
      request("https://app.example/old", { status: 301, redirect: true }),
      request("https://app.example/odd", { status: 200, redirect: true }),
      request("https://app.example/moved", { status: 304 }),
      request("https://app.example/new"),
    ]);

    expect(derived.redirects).toBe(1);
    expect(derived.requests).toBe(4);
  });

  it("counts data: and blob: resources apart, without bytes, type or origin", () => {
    const derived = network([
      request("data:image/png;base64,AAAA", { type: "Image", bytes: 50 }),
      request("BLOB:https://app.example/1", { bytes: 50 }),
      request("https://app.example/a.js"),
    ]);

    expect(derived.inline).toBe(2);
    expect(derived.requests).toBe(1);
    expect(derived.bytes).toBe(100);
    expect(derived.types.image.requests).toBe(0);
    expect(derived.origins).toHaveLength(1);
  });

  it("counts whole bytes, unknown and negative ones as none, at most a tebibyte a request", () => {
    const derived = network([
      request("https://app.example/1", { bytes: 10.4 }),
      request("https://app.example/2", { bytes: 10.6 }),
      request("https://app.example/3", { bytes: Number.NaN }),
      request("https://app.example/4", { bytes: -5 }),
      request("https://app.example/5", { bytes: Number.POSITIVE_INFINITY }),
      request("https://app.example/6", { bytes: 1e300 }),
    ]);

    expect(derived.types.script.bytes).toBe(10 + 11 + 2 ** 40);
    expect(derived.bytes).toBe(derived.types.script.bytes);
    expect(derived.largest.map((resource) => resource.bytes)).toStrictEqual([
      2 ** 40,
      11,
      10,
    ]);
    const largest = derive(
      Array.from({ length: blueprintLimits.networkRequests }, (_, at) =>
        request(`https://app.example/${String(at)}`, { bytes: 1e300 }),
      ),
    ).network;
    expect(Number.isSafeInteger(largest?.bytes)).toBe(true);
    expect(largest?.bytes).toBe(blueprintLimits.networkRequests * 2 ** 40);
  });

  it("counts refused requests by type and status, never by origin", () => {
    const derived = network([
      request("https://tracker.example/p", {
        type: "Image",
        outcome: "refused",
        status: null,
        bytes: 0,
      }),
      request("https://app.example/a.js"),
    ]);

    expect(derived.types.image).toStrictEqual({
      requests: 1,
      refused: 1,
      bytes: 0,
    });
    expect(derived.types.script.refused).toBe(0);
    expect(derived.statuses.refused).toBe(1);
    expect(derived.origins.map((origin) => origin.origin)).toStrictEqual([
      "https://app.example",
    ]);
  });

  it("ranks origins by bytes, then requests, then first request", () => {
    const derived = network([
      request("https://d.example/1", { bytes: 10 }),
      request("https://c.example/1", { bytes: 10 }),
      request("https://b.example/1", { bytes: 5 }),
      request("https://b.example/2", { bytes: 5 }),
      request("https://a.example/1", { bytes: 300 }),
      request("https://app.example/", { bytes: 50 }),
      request("https://app.example/2", { bytes: 50 }),
    ]);

    expect(
      derived.origins.map((origin) => [
        origin.origin,
        origin.firstParty,
        origin.requests,
        origin.bytes,
      ]),
    ).toStrictEqual([
      ["https://a.example", false, 1, 300],
      ["https://app.example", true, 2, 100],
      ["https://b.example", false, 2, 10],
      ["https://d.example", false, 1, 10],
      ["https://c.example", false, 1, 10],
    ]);
  });

  it("writes origins as navigations report them, and none for a URL it cannot locate", () => {
    const derived = deriveNetwork({
      capture: {
        requests: [
          request("https://xn--bcher-kva.example/a"),
          request("https://other.example/b"),
          request("wss://app.example/socket"),
          request("https://a1b2c3d4e5f6g7h8i9j0.cdn.example/c"),
          request("https://k1l2m3n4o5p6q7r8s9t0.cdn.example/d"),
        ],
        truncated: false,
      },
      page: "",
      locate: (url) =>
        url.startsWith("https://xn--")
          ? { origin: "https://xn--bcher-kva.example", path: "/a" }
          : url.startsWith("https://other")
            ? { origin: "not an origin", path: "/b" }
            : url.startsWith("wss:")
              ? undefined
              : locate(url),
    }).network;

    expect(derived?.requests).toBe(5);
    // Hosts with labels that look like tokens are reported as one.
    expect(
      derived?.origins.map((origin) => [origin.origin, origin.requests]),
    ).toStrictEqual([
      ["https://[redacted].cdn.example", 2],
      ["https://xn--bcher-kva.example", 1],
    ]);
    expect(derived?.origins.some((origin) => origin.firstParty)).toBe(false);
    expect(derived?.largest.map((resource) => resource.origin)).toStrictEqual([
      "https://xn--bcher-kva.example",
      "https://[redacted].cdn.example",
      "https://[redacted].cdn.example",
    ]);
  });

  it("keeps the largest finished resources, most bytes first, then the first made", () => {
    const derived = network([
      request("https://app.example/pending", {
        outcome: "pending",
        bytes: 900,
      }),
      request("https://app.example/failed", {
        outcome: "failed",
        status: 200,
        bytes: 900,
      }),
      request("https://app.example/none", { bytes: 0 }),
      request("https://app.example/no-status", { status: null, bytes: 900 }),
      request("https://app.example/low", { status: 99, bytes: 900 }),
      request("https://app.example/high", { status: 600, bytes: 900 }),
      request("https://app.example/fraction", { status: 200.5, bytes: 900 }),
      request("https://app.example/informational", { status: 100, bytes: 1 }),
      request("https://app.example/second", { bytes: 300 }),
      request("https://app.example/first", { bytes: 500 }),
      request("https://app.example/tie", { status: 599, bytes: 300 }),
    ]);

    expect(
      derived.largest.map((resource) => [resource.path, resource.status]),
    ).toStrictEqual([
      ["/first", 200],
      ["/second", 200],
      ["/tie", 599],
      ["/informational", 100],
    ]);
  });

  it("keeps a resource's type, origin and MIME type, in lowercase, or none when it is not one", () => {
    const mimeOf = (mimeType: string) =>
      network([request("https://cdn.example/a", { type: "Font", mimeType })])
        .largest[0];

    expect(mimeOf(" Font/WOFF2 ")).toStrictEqual({
      type: "font",
      origin: "https://cdn.example",
      path: "/a",
      mimeType: "font/woff2",
      status: 200,
      bytes: 100,
    });
    expect(mimeOf("application/vnd.api+json")?.mimeType).toBe(
      "application/vnd.api+json",
    );
    for (const invalid of [
      "",
      "text",
      "text/html; charset=utf-8",
      "text/<b>",
      "a/b/c",
      `text/${"x".repeat(blueprintLimits.mimeTypeLength)}`,
    ]) {
      expect(mimeOf(invalid)?.mimeType).toBe("");
    }
    expect(
      mimeOf(`text/${"x".repeat(blueprintLimits.mimeTypeLength - 5)}`)
        ?.mimeType,
    ).toHaveLength(blueprintLimits.mimeTypeLength);
  });

  it("keeps a resource's path without secrets, bounded", () => {
    const secret = ["ghp", "_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join(
      "",
    );
    const long = "/ab-c".repeat(blueprintLimits.networkPathLength);
    const derived = network([
      request(`https://app.example/keys/${secret}/app.js`, { bytes: 300 }),
      request(`https://app.example${long}`, { bytes: 200 }),
    ]);

    expect(derived.largest[0]?.path).not.toContain(secret);
    expect(derived.largest[0]?.path).toBe("/[redacted].js");
    expect(derived.largest[1]?.path).toBe(
      long.slice(0, blueprintLimits.networkPathLength),
    );
  });

  it("keeps a path's leading slash when a secret starts it, and no resource whose path has none", () => {
    const secret = ["ghp", "_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join(
      "",
    );
    const derived = deriveNetwork({
      capture: {
        requests: [
          request(`https://app.example/${secret}`, { bytes: 300 }),
          request("https://app.example/relative", { bytes: 200 }),
        ],
        truncated: false,
      },
      page: "https://app.example",
      locate: (url) =>
        url.endsWith("/relative")
          ? { origin: "https://app.example", path: "relative" }
          : locate(url),
    }).network;

    expect(derived?.largest.map((resource) => resource.path)).toStrictEqual([
      "/[redacted]",
    ]);
    expect(derived?.origins[0]?.requests).toBe(2);
  });

  it("marks an origin the page's own when any of the origins redaction makes alike is", () => {
    const own = ["a0123456789", "bcdefghijk"].join("");
    const other = ["z9876543210", "abcdefghij"].join("");
    const derived = deriveNetwork({
      capture: {
        requests: [
          request(`https://${own}.example/1`),
          request(`https://${other}.example/2`),
        ],
        truncated: false,
      },
      page: `https://${own}.example`,
      locate,
    }).network;

    expect(derived?.origins).toStrictEqual([
      {
        origin: "https://[redacted].example",
        firstParty: true,
        requests: 2,
        bytes: 200,
      },
    ]);
  });

  it("takes no origin for the page's own when the page has none and a URL locates to an empty one", () => {
    const derived = deriveNetwork({
      capture: { requests: [request("about:srcdoc")], truncated: false },
      page: "",
      locate: () => ({ origin: "", path: "/" }),
    }).network;

    expect(derived?.requests).toBe(1);
    expect(derived?.origins).toStrictEqual([]);
    expect(derived?.largest).toStrictEqual([]);
  });

  it("redacts secrets in MIME types", () => {
    const hex = "0123456789abcdef".repeat(3);
    const [resource] = network([
      request("https://app.example/a", { mimeType: `application/x-${hex}` }),
    ]).largest;

    expect(resource?.mimeType).not.toContain(hex);
    expect(resource?.mimeType.startsWith("application/")).toBe(true);
  });

  it("keeps at most the bound of requests, origins and resources, and says so", () => {
    const many = (count: number, host: (at: number) => string) =>
      Array.from({ length: count }, (_, at) =>
        request(`https://${host(at)}.example/${String(at)}`),
      );

    const atBound = derive(many(blueprintLimits.networkRequests, () => "app"));
    expect(atBound.truncated).toBe(false);
    expect(atBound.network?.requests).toBe(blueprintLimits.networkRequests);
    expect(atBound.network?.largest).toHaveLength(
      blueprintLimits.networkResources,
    );

    const over = derive(many(blueprintLimits.networkRequests + 1, () => "app"));
    expect(over.truncated).toBe(true);
    expect(over.network?.requests).toBe(blueprintLimits.networkRequests);

    const origins = derive(
      many(blueprintLimits.networkOrigins, (at) => `host-${String(at)}`),
    );
    expect(origins.truncated).toBe(false);
    expect(origins.network?.origins).toHaveLength(
      blueprintLimits.networkOrigins,
    );

    const moreOrigins = derive(
      many(blueprintLimits.networkOrigins + 1, (at) => `host-${String(at)}`),
    );
    expect(moreOrigins.truncated).toBe(true);
    expect(moreOrigins.network?.origins).toHaveLength(
      blueprintLimits.networkOrigins,
    );

    expect(derive([], true)).toStrictEqual({
      network: expect.objectContaining({ requests: 0 }) as unknown,
      truncated: true,
    });
  });
});
