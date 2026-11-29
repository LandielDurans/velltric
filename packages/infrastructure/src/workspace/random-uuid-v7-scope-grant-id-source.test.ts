import { ScopeGrantId } from "@velltric/core";
import { describe, expect, it } from "vitest";

import { RandomUuidV7ScopeGrantIdSource } from "./random-uuid-v7-scope-grant-id-source.js";

describe("RandomUuidV7ScopeGrantIdSource", () => {
  it("supplies identifiers that the core accepts and that do not repeat", () => {
    const source = new RandomUuidV7ScopeGrantIdSource();
    const values = new Set<string>();

    for (let index = 0; index < 5_000; index += 1) {
      const id = source.nextScopeGrantId();
      expect(ScopeGrantId.from(id.value).equals(id)).toBe(true);
      values.add(id.value);
    }

    expect(values.size).toBe(5_000);
  });
});
