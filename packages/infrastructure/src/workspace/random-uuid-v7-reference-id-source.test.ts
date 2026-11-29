import { ReferenceId } from "@velltric/core";
import { describe, expect, it } from "vitest";

import { RandomUuidV7ReferenceIdSource } from "./random-uuid-v7-reference-id-source.js";

describe("RandomUuidV7ReferenceIdSource", () => {
  it("supplies identifiers that the core accepts and that do not repeat", () => {
    const source = new RandomUuidV7ReferenceIdSource();
    const values = new Set<string>();

    for (let index = 0; index < 5_000; index += 1) {
      const id = source.nextReferenceId();
      expect(ReferenceId.from(id.value).equals(id)).toBe(true);
      values.add(id.value);
    }

    expect(values.size).toBe(5_000);
  });
});
