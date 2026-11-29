import { lookup } from "node:dns/promises";

import type { HostResolver } from "@velltric/core";

/** Looks a host name up and returns its addresses as text. */
export type AddressLookup = (host: string) => Promise<readonly string[]>;

/** Default bound on one resolution, in milliseconds. */
export const defaultResolutionTimeout = 5_000;

const systemLookup: AddressLookup = async (host) =>
  (await lookup(host, { all: true })).map((entry) => entry.address);

/**
 * `HostResolver` on the resolver of the operating system (`dns.lookup`), the
 * one a browser on the same machine uses, so the hosts file is honored.
 *
 * It contacts name resolution only. A failure or a lookup slower than the
 * timeout gives an empty list; it never rejects.
 */
export class NodeDnsHostResolver implements HostResolver {
  readonly #lookup: AddressLookup;
  readonly #timeout: number;

  constructor(
    options: {
      readonly lookup?: AddressLookup;
      readonly timeout?: number;
    } = {},
  ) {
    this.#lookup = options.lookup ?? systemLookup;
    this.#timeout = options.timeout ?? defaultResolutionTimeout;
  }

  async resolve(host: string): Promise<readonly string[]> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<readonly string[]>((resolve) => {
      timer = setTimeout(() => {
        resolve([]);
      }, this.#timeout);
    });

    try {
      return await Promise.race([
        this.#lookup(host).then(
          (addresses) => [...addresses],
          () => [],
        ),
        timedOut,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
