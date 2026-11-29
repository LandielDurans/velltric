import {
  classifyAddress,
  classifyHost,
  type DestinationClass,
  strictestClass,
} from "../domain/destination-class.js";
import type { HostResolver } from "./host-resolver.js";

/** Outcome of checking where a host leads. */
export type DestinationAssessment =
  | { readonly allowed: true; readonly addresses: readonly string[] }
  | {
      readonly allowed: false;
      readonly reason:
        | "always_denied_destination"
        | "private_destination"
        | "unresolvable_host";
    };

/**
 * Decides whether a host may be reached, by its literal form or, for any
 * other name, by every address it resolves to. A private destination is
 * allowed only with `allowPrivateNetwork`; an always-denied one never is.
 * Returns the checked addresses, so navigation can pin them.
 */
export async function assessDestination(
  host: string,
  allowPrivateNetwork: boolean,
  resolver: HostResolver,
): Promise<DestinationAssessment> {
  const literal = classifyHost(host);
  let destination: DestinationClass;
  let addresses: readonly string[];

  if (literal === undefined) {
    addresses = await resolver.resolve(host);
    const classes = addresses.map(
      // An answer that is not an address is treated as never allowed.
      (address) => classifyAddress(address) ?? "always_denied",
    );

    if (classes.length === 0) {
      return { allowed: false, reason: "unresolvable_host" };
    }

    destination = strictestClass(classes);
  } else {
    destination = literal;
    addresses = literalAddresses(host);
  }

  if (destination === "always_denied") {
    return { allowed: false, reason: "always_denied_destination" };
  }

  if (destination === "private" && !allowPrivateNetwork) {
    return { allowed: false, reason: "private_destination" };
  }

  return { allowed: true, addresses };
}

/**
 * The addresses a host that needs no resolution stands for: an IP literal is
 * its own address, without brackets; `localhost` and its subdomains always
 * mean loopback, as browsers treat them.
 */
function literalAddresses(host: string): readonly string[] {
  if (classifyAddress(host) === undefined) {
    return ["127.0.0.1", "::1"];
  }

  return [host.replace(/^\[(.*)\]$/, "$1")];
}
