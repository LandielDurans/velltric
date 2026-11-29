/**
 * How a destination may be reached:
 *
 * - `public`: allowed when a grant covers it.
 * - `private`: loopback and private networks; allowed only by a grant that
 *   explicitly allows private networks.
 * - `always_denied`: link-local (including cloud metadata), unspecified,
 *   multicast, reserved and tunneling addresses; never allowed.
 */
export type DestinationClass = "public" | "private" | "always_denied";

const severity: Readonly<Record<DestinationClass, number>> = {
  public: 0,
  private: 1,
  always_denied: 2,
};

/** The most restrictive class of several, `public` for none. */
export function strictestClass(
  classes: readonly DestinationClass[],
): DestinationClass {
  return classes.reduce<DestinationClass>(
    (strictest, current) =>
      severity[current] > severity[strictest] ? current : strictest,
    "public",
  );
}

/**
 * Classifies an IP address given as text: dotted IPv4, or IPv6 with or
 * without brackets and with an optional zone. Returns `undefined` when the
 * text is not an IP address.
 */
export function classifyAddress(text: string): DestinationClass | undefined {
  const bare =
    text.startsWith("[") && text.endsWith("]") ? text.slice(1, -1) : text;
  const ipv4 = parseIpv4(bare);

  if (ipv4 !== undefined) {
    return classifyIpv4(ipv4);
  }

  // A zone (fe80::1%eth0) only exists for link-local and similar scopes.
  const zoneAt = bare.indexOf("%");
  const ipv6 = parseIpv6(zoneAt === -1 ? bare : bare.slice(0, zoneAt));

  if (ipv6 === undefined) {
    return undefined;
  }

  return zoneAt === -1 ? classifyIpv6(ipv6) : "always_denied";
}

/**
 * Classifies a host as it appears in a URL. IP literals are classified by
 * address; `localhost` and its subdomains are private; any other name is
 * `undefined`, because only resolving it tells where it leads.
 */
export function classifyHost(host: string): DestinationClass | undefined {
  const address = classifyAddress(host);

  if (address !== undefined) {
    return address;
  }

  const name = host.toLowerCase();

  return name === "localhost" || name.endsWith(".localhost")
    ? "private"
    : undefined;
}

function parseIpv4(text: string): number | undefined {
  const parts = text.split(".");

  if (parts.length !== 4) {
    return undefined;
  }

  let value = 0;
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) {
      return undefined;
    }
    const octet = Number(part);
    if (octet > 255) {
      return undefined;
    }
    value = value * 256 + octet;
  }

  return value;
}

function inIpv4Range(address: number, base: string, bits: number): boolean {
  const start = parseIpv4(base) ?? 0;
  const size = 2 ** (32 - bits);
  return address >= start && address < start + size;
}

function classifyIpv4(address: number): DestinationClass {
  const alwaysDenied: [string, number][] = [
    ["0.0.0.0", 8], // "this network", including the unspecified address
    ["169.254.0.0", 16], // link-local, including cloud metadata services
    ["224.0.0.0", 4], // multicast
    ["240.0.0.0", 4], // reserved, including broadcast
  ];
  const privateRanges: [string, number][] = [
    ["127.0.0.0", 8], // loopback
    ["10.0.0.0", 8],
    ["172.16.0.0", 12],
    ["192.168.0.0", 16],
    ["100.64.0.0", 10], // shared address space (carrier-grade NAT)
    ["192.0.0.0", 24], // IETF protocol assignments, including NAT64 discovery
    ["198.18.0.0", 15], // benchmarking networks
  ];

  if (alwaysDenied.some(([base, bits]) => inIpv4Range(address, base, bits))) {
    return "always_denied";
  }

  return privateRanges.some(([base, bits]) => inIpv4Range(address, base, bits))
    ? "private"
    : "public";
}

/** Parses IPv6 text into eight 16-bit groups, or `undefined`. */
function parseIpv6(text: string): number[] | undefined {
  if (!/^[0-9a-fA-F:.]+$/.test(text) || text.split("::").length > 2) {
    return undefined;
  }

  let head = text;
  let tail: number[] = [];

  // An embedded IPv4 address takes the last two groups.
  const lastColon = text.lastIndexOf(":");
  const last = text.slice(lastColon + 1);
  if (last.includes(".")) {
    const ipv4 = parseIpv4(last);
    if (ipv4 === undefined) {
      return undefined;
    }
    tail = [Math.floor(ipv4 / 65536), ipv4 % 65536];
    head = text.slice(0, lastColon + 1);
    if (head.endsWith(":") && !head.endsWith("::")) {
      head = head.slice(0, -1);
    }
  }

  const parseGroups = (part: string): number[] | undefined => {
    if (part === "") {
      return [];
    }
    const groups = part.split(":");
    if (groups.some((group) => !/^[0-9a-fA-F]{1,4}$/.test(group))) {
      return undefined;
    }
    return groups.map((group) => Number.parseInt(group, 16));
  };

  const [left = "", right] = head.split("::");
  const leftGroups = parseGroups(left);
  const rightGroups = right === undefined ? [] : parseGroups(right);

  if (leftGroups === undefined || rightGroups === undefined) {
    return undefined;
  }

  const known = leftGroups.length + rightGroups.length + tail.length;

  if (right === undefined) {
    return known === 8 ? [...leftGroups, ...tail] : undefined;
  }

  if (known > 7) {
    return undefined;
  }

  return [
    ...leftGroups,
    ...new Array<number>(8 - known).fill(0),
    ...rightGroups,
    ...tail,
  ];
}

function classifyIpv6(groups: readonly number[]): DestinationClass {
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] =
    groups;
  const embedded = (high: number, low: number) =>
    classifyIpv4(high * 65536 + low);
  const firstSixZero =
    g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;

  if (firstSixZero && g6 === 0 && g7 === 0) return "always_denied"; // ::
  if (firstSixZero && g6 === 0 && g7 === 1) return "private"; // ::1
  if (firstSixZero) return embedded(g6, g7); // IPv4-compatible ::a.b.c.d
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0xffff
  ) {
    return embedded(g6, g7); // IPv4-mapped ::ffff:a.b.c.d
  }
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0xffff &&
    g5 === 0
  ) {
    return embedded(g6, g7); // IPv4-translated ::ffff:0:a.b.c.d
  }
  // Local-use NAT64 64:ff9b:1::/48 may embed any IPv4 address.
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 1) return "always_denied";
  if (
    g0 === 0x64 &&
    g1 === 0xff9b &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0
  ) {
    return embedded(g6, g7); // NAT64 64:ff9b::a.b.c.d
  }
  if (g0 === 0x2002) return embedded(g1, g2); // 6to4
  if (g0 === 0x2001 && g1 === 0) return "always_denied"; // Teredo tunneling
  if ((g0 & 0xffc0) === 0xfe80) return "always_denied"; // link-local fe80::/10
  if ((g0 & 0xff00) === 0xff00) return "always_denied"; // multicast ff00::/8
  if ((g0 & 0xfe00) === 0xfc00) return "private"; // unique local fc00::/7
  if ((g0 & 0xffc0) === 0xfec0) return "private"; // deprecated site-local
  return "public";
}
