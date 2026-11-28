import { ProjectId } from "@velltric/core";
import { describe, expect, it } from "vitest";

import { RandomUuidV7ProjectIdSource } from "./random-uuid-v7-project-id-source.js";

describe("RandomUuidV7ProjectIdSource", () => {
  it("supplies identifiers that the core accepts and that do not repeat", () => {
    const source = new RandomUuidV7ProjectIdSource();
    const sample = 10_000;
    const values = new Set<string>();

    for (let index = 0; index < sample; index += 1) {
      const id = source.nextProjectId();

      expect(ProjectId.from(id.value).equals(id)).toBe(true);
      values.add(id.value);
    }

    expect(values.size).toBe(sample);
  });
});
