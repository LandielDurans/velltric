import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { StoredEvidenceIntegrityError } from "./capture-storage-errors.js";
import { FileArtifactStore, releaseGrace } from "./file-artifact-store.js";

let root: string;

beforeEach(() => {
  root = join(mkdtempSync(join(tmpdir(), "velltric-artifacts-")), "artifacts");
});

afterEach(() => {
  rmSync(join(root, ".."), {
    recursive: true,
    force: true,
    maxRetries: 3,
    retryDelay: 100,
  });
});

const bytes = (text: string) => new TextEncoder().encode(text);
const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected a failure.");
}

describe("FileArtifactStore", () => {
  it("stores content once under its SHA-256 and reads it back", async () => {
    const store = await FileArtifactStore.open(root);

    const first = await store.publish(bytes("evidence"));
    const second = await store.publish(bytes("evidence"));

    expect(first).toStrictEqual({ sha256: digest("evidence"), byteSize: 8 });
    expect(second).toStrictEqual(first);
    expect(
      readdirSync(join(root, "sha256", first.sha256.slice(0, 2))),
    ).toStrictEqual([first.sha256]);
    expect(new TextDecoder().decode(await store.read(first.sha256))).toBe(
      "evidence",
    );
  });

  it("publishes the same content concurrently without leftovers", async () => {
    const store = await FileArtifactStore.open(root);

    const results = await Promise.all(
      Array.from({ length: 8 }, () => store.publish(bytes("same"))),
    );

    expect(new Set(results.map((result) => result.sha256)).size).toBe(1);
    expect(
      readdirSync(join(root, "sha256", digest("same").slice(0, 2))),
    ).toStrictEqual([digest("same")]);
  });

  it.runIf(process.platform === "linux")(
    "keeps content readable by its owner only on Linux",
    async () => {
      const store = await FileArtifactStore.open(root);
      const { sha256 } = await store.publish(bytes("private"));
      const shard = join(root, "sha256", sha256.slice(0, 2));

      expect(statSync(join(shard, sha256)).mode & 0o777).toBe(0o600);
      expect(statSync(shard).mode & 0o777).toBe(0o700);
      expect(statSync(join(root, "sha256")).mode & 0o777).toBe(0o700);
    },
  );

  it("removes temporary files an interrupted publication left behind", async () => {
    const shard = join(root, "sha256", "ab");
    mkdirSync(shard, { recursive: true });
    writeFileSync(join(shard, ".tmp-0123"), "partial");
    writeFileSync(join(shard, "keep"), "other");

    await FileArtifactStore.open(root);

    expect(readdirSync(shard)).toStrictEqual(["keep"]);
  });

  it.each([
    ["a digest that is not one", "../../etc/passwd"],
    ["a digest in uppercase", digest("x").toUpperCase()],
    ["a missing digest", digest("never stored")],
  ])("refuses to read %s", async (_description, sha256) => {
    const store = await FileArtifactStore.open(root);

    const error = await failureOf(store.read(sha256));

    expect(error).toBeInstanceOf(StoredEvidenceIntegrityError);
    expect(String(error)).not.toContain(sha256);
  });

  it("refuses content that no longer matches its digest", async () => {
    const store = await FileArtifactStore.open(root);
    const { sha256 } = await store.publish(bytes("original"));
    writeFileSync(join(root, "sha256", sha256.slice(0, 2), sha256), "altered");

    expect(await failureOf(store.read(sha256))).toBeInstanceOf(
      StoredEvidenceIntegrityError,
    );
  });
});

describe("FileArtifactStore reclamation", () => {
  const path = (sha256: string) =>
    join(root, "sha256", sha256.slice(0, 2), sha256);
  /** Makes content look published long ago. */
  const age = (sha256: string) => {
    const old = new Date(Date.now() - 2 * releaseGrace);
    utimesSync(path(sha256), old, old);
  };

  it("releases content no record refers to, and keeps content still referred to", async () => {
    const earlier = await FileArtifactStore.open(root);
    const kept = await earlier.publish(bytes("kept"));
    const gone = await earlier.publish(bytes("gone"));
    age(kept.sha256);
    age(gone.sha256);
    // A later start, which did not publish them itself.
    const store = await FileArtifactStore.open(root);

    await store.release(
      [kept.sha256, gone.sha256, gone.sha256, "not-a-digest"],
      (sha256) => sha256 === kept.sha256,
    );

    expect(await store.usage()).toStrictEqual({
      files: 1,
      bytes: "kept".length,
    });
    expect(await store.read(kept.sha256)).toStrictEqual(bytes("kept"));
  });

  it("keeps content published again within the grace period, even if no record refers to it yet", async () => {
    const earlier = await FileArtifactStore.open(root);
    const content = await earlier.publish(bytes("shared"));
    age(content.sha256);
    const store = await FileArtifactStore.open(root);
    // A capture publishes the same content, before it records its evidence.
    await store.publish(bytes("shared"));

    await store.release([content.sha256], () => false);
    // Another start sees the publication by the file's time.
    await (
      await FileArtifactStore.open(root)
    ).release([content.sha256], () => false);

    expect(await store.read(content.sha256)).toStrictEqual(bytes("shared"));
  });

  it("keeps what this process published recently, even when the file's time says otherwise", async () => {
    const store = await FileArtifactStore.open(root);
    const content = await store.publish(bytes("remembered"));
    // A file system that does not keep the time it was given.
    age(content.sha256);

    await store.release([content.sha256], () => false);

    expect(await store.read(content.sha256)).toStrictEqual(bytes("remembered"));
  });

  it("never loses content published while the same content is released", async () => {
    for (let trial = 0; trial < 50; trial += 1) {
      const text = `shared ${String(trial)}`;
      const earlier = await FileArtifactStore.open(root);
      const content = await earlier.publish(bytes(text));
      age(content.sha256);
      const store = await FileArtifactStore.open(root);

      // A deletion releases it while a capture publishes it again.
      await Promise.all([
        store.release([content.sha256], () => false),
        store.publish(bytes(text)),
      ]);

      expect(await store.read(content.sha256)).toStrictEqual(bytes(text));
    }
  });

  it("never fails a release: missing content and failing checks are skipped", async () => {
    const store = await FileArtifactStore.open(root);

    await expect(
      store.release([digest("never stored")], () => false),
    ).resolves.toBeUndefined();
    await expect(
      store.release([digest("x")], () => {
        throw new Error("database closed");
      }),
    ).resolves.toBeUndefined();
  });

  it("sweeps past what it cannot remove, and counts only what it removed", async () => {
    const store = await FileArtifactStore.open(root);
    const orphan = await store.publish(bytes("orphan"));
    // Something with a digest's name that is not a file cannot be removed.
    const stuck = digest("stuck");
    mkdirSync(join(root, "sha256", stuck.slice(0, 2), stuck), {
      recursive: true,
    });

    expect(await store.sweep(() => false)).toBe(1);
    expect(
      readdirSync(join(root, "sha256", orphan.sha256.slice(0, 2))),
    ).not.toContain(orphan.sha256);
    expect(readdirSync(join(root, "sha256", stuck.slice(0, 2)))).toContain(
      stuck,
    );
  });

  it("sweeps every content no record refers to, whatever its age, and nothing else", async () => {
    const store = await FileArtifactStore.open(root);
    const kept = await store.publish(bytes("kept"));
    const orphan = await store.publish(bytes("orphan"));
    writeFileSync(join(root, "sha256", "README"), "not content");

    expect(await store.sweep((sha256) => sha256 === kept.sha256)).toBe(1);
    expect(
      readdirSync(join(root, "sha256", orphan.sha256.slice(0, 2))),
    ).not.toContain(orphan.sha256);
    expect(await store.usage()).toStrictEqual({
      files: 1,
      bytes: "kept".length,
    });
    expect(readdirSync(join(root, "sha256"))).toContain("README");
  });
});
