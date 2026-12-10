import type { ScopeDecision } from "../../workspace/index.js";
import type { AccessibleNode } from "../domain/derive-accessibility.js";
import type { StyledElement } from "../domain/derive-blueprint.js";
import type { StatesCapture } from "../domain/derive-states.js";
import type { DomNode } from "../domain/sanitize.js";
import type { CaptureLimitation, Viewport } from "../domain/snapshot.js";

/** A denial reason of a scope decision. */
export type ScopeDenialReason = Exclude<ScopeDecision["reason"], "granted">;

/**
 * The scope of one session's project, as the browser must enforce it. Built
 * by the core from the Workspace rules; the browser adapter only applies it.
 * It never throws: a failure denies.
 */
export interface ScopeGate {
  /** Decision for a request whose full URL is known (plain HTTP). */
  checkUrl(url: string): Promise<ScopeDecision>;
  /**
   * Decision for a tunnel (`CONNECT`) to `host` and `port`, where only the
   * origin is known. `host` is written as in a URL.
   */
  checkConnection(host: string, port: number): Promise<ScopeDecision>;
  /** Whether a grant covers the URL's origin and path, without resolving. */
  covers(url: string): boolean;
}

/** What happened when a session loaded a URL. */
export type NavigationOutcome =
  | {
      readonly kind: "loaded";
      /** The final URL of the main document. */
      readonly url: string;
      /** HTTP status of the main document, or `null` without a response. */
      readonly status: number | null;
      /** The URLs of the main document before each redirect, in order. */
      readonly redirects: readonly string[];
      readonly blockedRequests: number;
      /**
       * The origins of the requests the scope refused, as the browser read
       * them, distinct; at most a few. Untrusted: the core keeps only what
       * `reportedOrigins` accepts.
       */
      readonly blockedOrigins: readonly string[];
    }
  | {
      /** The gate refused the main document or one of its redirect hops. */
      readonly kind: "blocked";
      readonly reason: ScopeDenialReason | undefined;
      readonly blockedRequests: number;
    }
  | {
      /** A network failure or timeout unrelated to the scope. */
      readonly kind: "failed";
      readonly blockedRequests: number;
    };

/**
 * What the browser collected about the page, before any sanitization. It is
 * untrusted page content and never leaves the core unsanitized.
 */
export interface RawCapture {
  /** The URL of the page that was captured. */
  readonly url: string;
  readonly viewport: Viewport;
  /**
   * The size of the page's scrollable area when its elements were read, in
   * CSS pixels.
   */
  readonly pageSize: { readonly width: number; readonly height: number };
  /** The main document; shadow trees and other frames are left out. */
  readonly document: DomNode;
  /** The main frame's style sheets, in document order, without duplicates. */
  readonly styleSheets: readonly {
    readonly sourceUrl: string;
    readonly text: string;
    /**
     * The media the sheet applies to, as its owner's `media` attribute
     * writes it, or `not all` when the sheet is disabled; absent when it
     * applies to every medium.
     */
    readonly media?: string;
  }[];
  /**
   * Computed styles (`computedStyleProperties`), boxes and parents of the
   * main document's rendered elements with a non-empty box, in document
   * order, bounded.
   */
  readonly styles: readonly StyledElement[];
  /**
   * The nodes of the main frame's accessibility tree with a role among
   * `accessibilityRoles`, joined to the kept elements by their backend node
   * identifiers, in document order, without their names; `undefined` when
   * the tree was not read: on a page of more than
   * `blueprintLimits.accessibilityElements` elements, or when reading it
   * failed or took too long.
   */
  readonly accessibility: readonly AccessibleNode[] | undefined;
  /**
   * What the page showed with `hover` and `focus` forced on its interactive
   * elements (`stateTarget`), joined to `styles`; `undefined` when the
   * states were not captured: on a page of more than
   * `blueprintLimits.accessibilityElements` elements, or when forcing them
   * failed or there was too little time left.
   */
  readonly states: StatesCapture | undefined;
  /** The full page as PNG, clipped to a bounded height. */
  readonly screenshot: Uint8Array;
  /** What the adapter could not collect: clipping, shadow roots. */
  readonly limitations: readonly CaptureLimitation[];
}

/**
 * A running, isolated browser for one session, with a single tab.
 *
 * Contract:
 *
 * - Every connection goes through the gate: a refused one is never opened,
 *   and an allowed one connects only to the addresses of its decision.
 * - Every request the page makes is checked with `covers` and aborted when
 *   it is outside the scope.
 * - Calls are made one at a time by the session manager.
 */
export interface BrowserSession {
  /** Loads `url` in the tab and waits for its `load` event, bounded in time. */
  navigate(url: string): Promise<NavigationOutcome>;
  /**
   * Sets the size the tab renders at, in CSS pixels; the device scale
   * factor stays 1. The page loaded is not reloaded.
   */
  resize(viewport: Viewport): Promise<void>;
  /** Replaces the page with an empty one. */
  clear(): Promise<void>;
  /** The URL of the page loaded in the tab. */
  url(): string;
  /**
   * Collects the page as it is, without running code in it and without
   * scrolling or interacting. The states are forced by the browser on the
   * page's interactive elements, dispatching no event, then cleared. Bounded
   * in time: fails with `CaptureTimeoutError` when it takes too long.
   */
  capture(): Promise<RawCapture>;
  /**
   * Decides every open connection again with the gate and closes those it no
   * longer allows, or that go to an address the new decision did not check.
   * Called when the scope shrinks; it never waits for a navigation.
   */
  revalidate(): Promise<void>;
  /** Stops the browser and deletes its temporary profile. */
  close(): Promise<void>;
}

/** Starts isolated browsers. */
export interface Browser {
  /**
   * Starts a browser with a fresh temporary profile, enforcing `gate`. Fails
   * with `BrowserUnavailableError` when no browser is installed.
   */
  open(input: { readonly gate: ScopeGate }): Promise<BrowserSession>;
}
