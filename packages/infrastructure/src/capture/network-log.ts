import {
  blueprintLimits,
  type NetworkCapture,
  type NetworkOutcome,
  type NetworkRequest,
} from "@velltric/core";
import type { CDPSession } from "playwright-core";

import { blockedHeader, unreachableHeader } from "./network-guard.js";

/** What the protocol reports of a response: only what the log keeps. */
interface ResponseFields {
  readonly url: string;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly mimeType: string;
  readonly protocol?: string;
  readonly encodedDataLength: number;
}

/** A request as the log holds it while the browser reports on it. */
interface Entry {
  url: string;
  type: string;
  outcome: NetworkOutcome;
  status: number | null;
  protocol: string;
  mimeType: string;
  bytes: number;
  redirect: boolean;
}

/**
 * The headers only the guard writes, on plain HTTP: inside TLS a response
 * cannot be the guard's, and they are ignored.
 */
function guardAnswer(response: ResponseFields): "refused" | "failed" | null {
  if (!response.url.startsWith("http:")) {
    return null;
  }
  const names = Object.keys(response.headers).map((name) => name.toLowerCase());
  if (names.includes(blockedHeader)) {
    return "refused";
  }
  return names.includes(unreachableHeader) ? "failed" : null;
}

/** The most characters of a URL the log keeps, its query and fragment left out. */
export const loggedUrlLength = 4096;

/** The most characters of a MIME type the log keeps; the core takes fewer. */
const loggedMimeTypeLength = 200;

/**
 * A URL as the log keeps it: without query or fragment, and of a `data:` or
 * `blob:` URL its scheme only, so that a page cannot make it hold more than
 * it needs. A longer URL is cut back to the last `/` within
 * `loggedUrlLength` characters, so that no path segment, which may hold a
 * secret, is kept in part.
 */
export function loggedUrl(url: string): string {
  const inline = /^(data|blob):/i.exec(url)?.[1];
  if (inline !== undefined) {
    return `${inline.toLowerCase()}:`;
  }
  const end = url.search(/[?#]/);
  if (end === -1 && url.length <= loggedUrlLength) {
    return url;
  }
  const bare = end === -1 ? url : url.slice(0, end);
  if (bare.length <= loggedUrlLength) {
    return ownCopy(bare);
  }
  return ownCopy(bare.slice(0, bare.lastIndexOf("/", loggedUrlLength - 1) + 1));
}

/**
 * `text` as a string of its own. A part of a longer string may hold the
 * whole of it in memory, which a page could make megabytes long.
 */
function ownCopy(text: string): string {
  return Buffer.from(text, "utf8").toString("utf8");
}

/**
 * The requests the session's tab makes, from the start of a navigation to
 * its first capture, as the browser reports them through the DevTools
 * protocol: those of the page and its frames, not of its workers, whose own
 * script is reported sent but never answered, so it stays pending. Bodies are
 * never kept by the browser for it, and of each request only its URL, cut
 * by `loggedUrl`, type, status, protocol, MIME type and transferred bytes are
 * read; the core redacts the URL. At most `blueprintLimits.networkRequests`
 * are kept.
 *
 * The first `read` of a navigation ends its log: later captures of the same
 * navigation read the same requests, and none that a capture made the page
 * send.
 */
export class NetworkLog {
  /** The requests of the current navigation, by protocol id; `undefined` when not logging. */
  #entries: Map<string, Entry> | undefined;
  #kept: Entry[] = [];
  #truncated = false;
  /** What the first `read` of the navigation returned. */
  #read: NetworkCapture | undefined;

  /** Listens on `session`, which it keeps for the life of the tab. */
  async attach(session: CDPSession): Promise<void> {
    session.on("Network.requestWillBeSent", (event) => {
      const entries = this.#entries;
      if (entries === undefined) {
        return;
      }
      const hop = entries.get(event.requestId);
      if (hop !== undefined && event.redirectResponse !== undefined) {
        this.#respond(hop, event.redirectResponse);
        hop.redirect = true;
        if (hop.outcome === "pending") {
          hop.outcome = "finished";
        }
      }
      this.#add(event.requestId, {
        url: loggedUrl(event.request.url),
        type: event.type ?? "Other",
        outcome: "pending",
        status: null,
        protocol: "",
        mimeType: "",
        bytes: Number.NaN,
        redirect: false,
      });
    });
    session.on("Network.responseReceived", (event) => {
      const entry = this.#entries?.get(event.requestId);
      if (entry !== undefined) {
        this.#respond(entry, event.response);
      }
    });
    session.on("Network.loadingFinished", (event) => {
      const entry = this.#pending(event.requestId);
      if (entry !== undefined) {
        entry.outcome = "finished";
        entry.bytes = event.encodedDataLength;
      }
    });
    session.on("Network.loadingFailed", (event) => {
      const entry = this.#pending(event.requestId);
      if (entry !== undefined) {
        entry.outcome =
          event.blockedReason === "inspector" ||
          event.errorText.includes("ERR_BLOCKED_BY_CLIENT")
            ? "refused"
            : "failed";
      }
    });
    session.on("Network.webSocketCreated", (event) => {
      this.#add(event.requestId, {
        url: socketUrl(event.url),
        type: "WebSocket",
        outcome: "pending",
        status: null,
        protocol: "",
        mimeType: "",
        bytes: 0,
        redirect: false,
      });
    });
    session.on("Network.webSocketHandshakeResponseReceived", (event) => {
      const entry = this.#pending(event.requestId);
      if (entry !== undefined) {
        entry.outcome = "finished";
        entry.status = event.response.status;
      }
    });
    session.on("Network.webSocketFrameError", (event) => {
      const entry = this.#pending(event.requestId);
      if (entry !== undefined) {
        entry.outcome = "failed";
      }
    });
    // No buffer: the browser keeps no body for this session to read.
    await session.send("Network.enable", {
      maxTotalBufferSize: 0,
      maxResourceBufferSize: 0,
    });
  }

  /** Starts a navigation's log, forgetting the last one. */
  start(): void {
    this.#entries = new Map();
    this.#kept = [];
    this.#truncated = false;
    this.#read = undefined;
  }

  /** Ends the log: the tab no longer shows a navigated page. */
  stop(): void {
    this.#entries = undefined;
    this.#kept = [];
    this.#truncated = false;
    this.#read = undefined;
  }

  /** A WebSocket the scope refused, which the browser never opened. */
  refuseSocket(url: string): void {
    this.#add(undefined, {
      url: socketUrl(url),
      type: "WebSocket",
      outcome: "refused",
      status: null,
      protocol: "",
      mimeType: "",
      bytes: 0,
      redirect: false,
    });
  }

  /**
   * The requests from the start of the navigation to its first `read`, in
   * the order made, as they stood then; `undefined` outside a navigation.
   */
  read(): NetworkCapture | undefined {
    if (this.#entries === undefined) {
      return this.#read;
    }
    this.#read = {
      requests: this.#kept.map((entry): NetworkRequest => ({ ...entry })),
      truncated: this.#truncated,
    };
    this.#entries = undefined;
    this.#kept = [];
    return this.#read;
  }

  /** Keeps a request, within the bound; `id` is the browser's, if any. */
  #add(id: string | undefined, entry: Entry): void {
    if (this.#entries === undefined) {
      return;
    }
    if (this.#kept.length >= blueprintLimits.networkRequests) {
      this.#truncated = true;
      // A redirect's next hop is not this request any more.
      if (id !== undefined) {
        this.#entries.delete(id);
      }
      return;
    }
    this.#kept.push(entry);
    if (id !== undefined) {
      this.#entries.set(id, entry);
    }
  }

  /** The request of protocol id `id`, if it is held and has not ended. */
  #pending(id: string): Entry | undefined {
    const entry = this.#entries?.get(id);
    return entry?.outcome === "pending" ? entry : undefined;
  }

  #respond(entry: Entry, response: ResponseFields): void {
    const answer = guardAnswer(response);
    if (answer !== null) {
      entry.outcome = answer;
    }
    entry.status = response.status;
    entry.protocol = response.protocol ?? "";
    entry.mimeType = ownCopy(response.mimeType.slice(0, loggedMimeTypeLength));
    entry.bytes = response.encodedDataLength;
  }
}

/** A WebSocket's URL with `http` or `https`, as the scope checks it. */
function socketUrl(url: string): string {
  return loggedUrl(url.replace(/^ws/i, "http"));
}
