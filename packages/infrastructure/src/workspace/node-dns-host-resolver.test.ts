import { describe, expect, it } from "vitest";

import { NodeDnsHostResolver } from "./node-dns-host-resolver.js";

describe("NodeDnsHostResolver", () => {
  it("resolves localhost through the system resolver", async () => {
    const addresses = await new NodeDnsHostResolver().resolve("localhost");

    expect(addresses.length).toBeGreaterThan(0);
    for (const address of addresses) {
      expect(["127.0.0.1", "::1"]).toContain(address);
    }
  });

  it("returns every address the lookup gives", async () => {
    const resolver = new NodeDnsHostResolver({
      lookup: () => Promise.resolve(["93.184.216.34", "2606:2800::1"]),
    });

    expect(await resolver.resolve("app.example")).toStrictEqual([
      "93.184.216.34",
      "2606:2800::1",
    ]);
  });

  it("gives an empty list when the lookup fails", async () => {
    const resolver = new NodeDnsHostResolver({
      lookup: () => Promise.reject(new Error("ENOTFOUND")),
    });

    expect(await resolver.resolve("nowhere.example")).toStrictEqual([]);
  });

  it("gives an empty list when the lookup is slower than the timeout", async () => {
    const resolver = new NodeDnsHostResolver({
      lookup: () => new Promise(() => undefined),
      timeout: 20,
    });

    expect(await resolver.resolve("slow.example")).toStrictEqual([]);
  });

  it("passes the host to the lookup unchanged", async () => {
    const seen: string[] = [];
    const resolver = new NodeDnsHostResolver({
      lookup: (host) => {
        seen.push(host);
        return Promise.resolve([]);
      },
    });

    await resolver.resolve("app.example");

    expect(seen).toStrictEqual(["app.example"]);
  });
});
