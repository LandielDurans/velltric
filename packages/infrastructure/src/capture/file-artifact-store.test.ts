import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { StoredEvidenceIntegrityError } from "./capture-storage-errors.js";
import { FileArtifactStore } from "./file-artifact-store.js";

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
