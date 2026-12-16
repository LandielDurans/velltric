import {
  type BlueprintNetwork,
  blueprintLimits,
  type NetworkOrigin,
  type NetworkProtocol,
  type NetworkResource,
  type NetworkResourceType,
  networkResourceTypes,
  type NetworkStatus,
  networkStatuses,
  networkProtocols,
  type NetworkTypeCount,
} from "./blueprint.js";
import { cut, redactSecrets, reportedOrigins } from "./sanitize.js";

/** How a request the browser reported ended. */
export const networkOutcomes = [
  "finished",
  "failed",
  "refused",
  "pending",
] as const;
export type NetworkOutcome = (typeof networkOutcomes)[number];

/**
 * A request the page made, as the browser reported it: untrusted, and never
 * recorded as it is. Its query, headers, cookies, body, address and timing
 * are not read.
 */
export interface NetworkRequest {
  /** The URL requested, or of a redirect hop, the hop's. */
  readonly url: string;
  /** Its resource type as the browser names it: `Document`, `XHR`, … */
  readonly type: string;
  /**
   * `finished` when it loaded, `failed` without a response, `refused` by the
   * scope, `pending` when it had not ended when the page was captured.
   */
  readonly outcome: NetworkOutcome;
  /** The status of its response; `null` without one. */
  readonly status: number | null;
  /** The protocol of its response, as the browser names it, or empty. */
  readonly protocol: string;
  /** The MIME type of its response as the browser read it, or empty. */
  readonly mimeType: string;
  /** Bytes the browser counted as transferred; not a number when unknown. */
  readonly bytes: number;
  /** Whether it is a redirect hop the browser followed. */
  readonly redirect: boolean;
}

/** What the browser reported of the page's requests, in the order made. */
export interface NetworkCapture {
  /** At most `blueprintLimits.networkRequests`. */
  readonly requests: readonly NetworkRequest[];
  /** Whether more were made than were kept. */
  readonly truncated: boolean;
}

/** What the network is derived from. */
export interface NetworkSource {
  /** `undefined` when the requests were not read. */
  readonly capture: NetworkCapture | undefined;
  /** The page's origin, as `locate` writes origins; empty when it has none. */
  readonly page: string;
  /**
   * The origin and path of an absolute `http` or `https` URL, its query and
   * fragment left out, before any redaction; `undefined`, or an empty
   * origin, for another URL.
   */
  readonly locate: (
    url: string,
  ) => { readonly origin: string; readonly path: string } | undefined;
}

const types: ReadonlySet<string> = new Set(networkResourceTypes);

/** The resource type a browser's type name counts as. */
function typeOf(name: string): NetworkResourceType {
  const lower = name.toLowerCase();
  return types.has(lower) ? (lower as NetworkResourceType) : "other";
}

/** The status class a request is counted in. */
function statusOf(request: NetworkRequest): NetworkStatus {
  if (request.outcome === "refused" || request.outcome === "failed") {
    return request.outcome;
  }
  const { status } = request;
  if (status === null || !Number.isInteger(status)) {
    return request.outcome === "pending" ? "pending" : "other";
  }
  if (status >= 200 && status <= 299) {
    return "2xx";
  }
  if (status >= 300 && status <= 399) {
    return "3xx";
  }
  if (status >= 400 && status <= 499) {
    return "4xx";
  }
  return status >= 500 && status <= 599 ? "5xx" : "other";
}

/** The protocol a response counts as. */
function protocolOf(name: string): NetworkProtocol {
  const lower = name.toLowerCase();
  if (lower === "http/1.1" || lower === "http/1.0") {
    return "http/1.1";
  }
  if (lower === "h2") {
    return "h2";
  }
  return lower === "h3" || lower.startsWith("h3-") ? "h3" : "other";
}

const mimeType = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;

/** A MIME type as the browser read it, in lowercase, or empty if it is not one. */
function mimeTypeOf(raw: string): string {
  const lower = raw.trim().toLowerCase();
  return lower.length <= blueprintLimits.mimeTypeLength && mimeType.test(lower)
    ? redactSecrets(lower)
    : "";
}

/**
 * The most bytes counted for one request, a tebibyte: bounded so that the
 * totals of `blueprintLimits.networkRequests` stay exact integers.
 */
const requestBytes = 2 ** 40;

/** Whole bytes, zero when unknown, at most `requestBytes`. */
function bytesOf(value: number): number {
  return Number.isFinite(value) && value > 0
    ? Math.min(Math.round(value), requestBytes)
    : 0;
}

const inlineUrl = /^(?:data|blob):/i;

const zero = <K extends string, V>(keys: readonly K[], value: () => V) =>
  Object.fromEntries(keys.map((key) => [key, value()])) as Record<K, V>;

/**
 * Derives the network: the page's requests counted by resource type, status
 * class and protocol, with their bytes; the redirect hops; the resources
 * held in `data:` and `blob:` URLs, counted apart; the origins loaded from,
 * refused ones apart, most bytes first, at most
 * `blueprintLimits.networkOrigins`; and the largest resources, at most
 * `blueprintLimits.networkResources`, each with its origin and its path
 * without query or fragment, secrets redacted. Origins are written as
 * navigations report them. Linear in the requests, apart from ranking.
 */
export function deriveNetwork(source: NetworkSource): {
  network: BlueprintNetwork | null;
  /** Whether requests or origins past their bounds were left out. */
  truncated: boolean;
} {
  const { capture } = source;
  if (capture === undefined) {
    return { network: null, truncated: false };
  }
  let truncated =
    capture.truncated ||
    capture.requests.length > blueprintLimits.networkRequests;
  const requests = capture.requests.slice(0, blueprintLimits.networkRequests);

  const byType = zero(networkResourceTypes, (): NetworkTypeCount => ({
    requests: 0,
    refused: 0,
    bytes: 0,
  }));
  const statuses = zero(networkStatuses, () => 0);
  const protocols = zero(networkProtocols, () => 0);
  const origins = new Map<
    string,
    { firstParty: boolean; requests: number; bytes: number }
  >();
  const resources: {
    readonly resource: NetworkResource;
    readonly at: number;
  }[] = [];
  let read = 0;
  let total = 0;
  let inline = 0;
  let redirects = 0;

  requests.forEach((request, at) => {
    if (inlineUrl.test(request.url)) {
      inline += 1;
      return;
    }
    read += 1;
    const type = typeOf(request.type);
    const status = statusOf(request);
    const bytes = bytesOf(request.bytes);
    const counted = byType[type];
    byType[type] = {
      requests: counted.requests + 1,
      refused: counted.refused + (status === "refused" ? 1 : 0),
      bytes: counted.bytes + bytes,
    };
    total += bytes;
    statuses[status] += 1;
    if (request.status !== null && status !== "refused") {
      protocols[protocolOf(request.protocol)] += 1;
    }
    if (request.redirect && status === "3xx") {
      redirects += 1;
    }
    if (status === "refused") {
      return;
    }

    const location = source.locate(request.url);
    const origin =
      location === undefined
        ? undefined
        : reportedOrigins([location.origin])[0];
    // An origin the blueprint's check would not take is left out, so that
    // it never costs the whole blueprint.
    if (
      location === undefined ||
      origin === undefined ||
      reportedOrigins([origin])[0] !== origin
    ) {
      return;
    }
    const known = origins.get(origin);
    // An empty origin is no origin, left out above: a page without one
    // matches none.
    const firstParty = location.origin === source.page;
    origins.set(origin, {
      firstParty: (known?.firstParty ?? false) || firstParty,
      requests: (known?.requests ?? 0) + 1,
      bytes: (known?.bytes ?? 0) + bytes,
    });
    // The leading slash is kept apart: a secret's run of characters may
    // take it in.
    const path = location.path.startsWith("/")
      ? cut(
          `/${redactSecrets(location.path.slice(1))}`,
          blueprintLimits.networkPathLength,
        )
      : "";
    if (
      request.outcome === "finished" &&
      path.startsWith("/") &&
      bytes > 0 &&
      request.status !== null &&
      request.status >= 100 &&
      request.status <= 599 &&
      Number.isInteger(request.status)
    ) {
      resources.push({
        resource: {
          type,
          origin,
          path,
          mimeType: mimeTypeOf(request.mimeType),
          status: request.status,
          bytes,
        },
        at,
      });
    }
  });

  // The sort is stable, and the map holds origins in the order first
  // requested: ties stay in that order.
  const ranked = [...origins]
    .toSorted(
      ([, left], [, right]) =>
        right.bytes - left.bytes || right.requests - left.requests,
    )
    .map(([origin, entry]): NetworkOrigin => ({
      origin,
      firstParty: entry.firstParty,
      requests: entry.requests,
      bytes: entry.bytes,
    }));
  if (ranked.length > blueprintLimits.networkOrigins) {
    truncated = true;
  }

  return {
    network: {
      requests: read,
      bytes: total,
      inline,
      redirects,
      types: byType,
      statuses,
      protocols,
      origins: ranked.slice(0, blueprintLimits.networkOrigins),
      largest: resources
        .toSorted((a, b) => b.resource.bytes - a.resource.bytes || a.at - b.at)
        .slice(0, blueprintLimits.networkResources)
        .map((entry) => entry.resource),
    },
    truncated,
  };
}
