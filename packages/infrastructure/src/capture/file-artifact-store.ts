import { createHash, randomBytes } from "node:crypto";
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
} from "node:fs/promises";
import { join } from "node:path";

import { type ArtifactStore, isSha256 } from "@velltric/core";

import { StoredEvidenceIntegrityError } from "./capture-storage-errors.js";

/** File mode of stored content on Linux; Windows relies on the profile ACL. */
const privateFile = 0o600;
const privateDirectory = 0o700;
const temporaryPrefix = ".tmp-";

/**
 * How long after its last publication content is never released: a capture
 * publishes content before it records the evidence that refers to it, and
 * the same content may be released meanwhile by a deletion.
 */
export const releaseGrace = 10 * 60 * 1000;

/**
 * `ArtifactStore` on the file system: content is stored once under
 * `sha256/<first two hex digits>/<digest>` in its root. A file is written to a
 * temporary name, synced and renamed, so it is either absent or complete;
 * `publish` resolves only then. `read` checks the digest of what it reads.
 */
export class FileArtifactStore implements ArtifactStore {
  readonly #root: string;
  readonly #platform: string;
  /**
   * The work on each digest, chained: a publication and a release of the
   * same content never interleave. Only this process writes the store.
   */
  readonly #locks = new Map<string, Promise<void>>();
  /** When this process last published each digest, in milliseconds. */
  readonly #published = new Map<string, number>();

  private constructor(root: string, platform: string) {
    this.#root = root;
    this.#platform = platform;
  }

  /**
   * Opens the store at `root`, creating it when needed, and removes the
   * temporary files an interrupted publication left behind.
   */
  static async open(
    root: string,
    platform: string = process.platform,
  ): Promise<FileArtifactStore> {
    const store = new FileArtifactStore(root, platform);
    await store.#makeDirectory(join(root, "sha256"));

    for (const shard of await readdir(join(root, "sha256"))) {
      const directory = join(root, "sha256", shard);
      if (!(await stat(directory)).isDirectory()) {
        continue;
      }
      for (const name of await readdir(directory)) {
        if (name.startsWith(temporaryPrefix)) {
          await rm(join(directory, name), { force: true });
        }
      }
    }

    return store;
  }

  async publish(
    bytes: Uint8Array,
  ): Promise<{ sha256: string; byteSize: number }> {
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    return this.#exclusively(sha256, async () => {
      const result = await this.#write(sha256, bytes);
      // Remembered, so a release in the grace keeps it although no record
      // refers to it yet.
      this.#remember(sha256);
      return result;
    });
  }

  async #write(
    sha256: string,
    bytes: Uint8Array,
  ): Promise<{ sha256: string; byteSize: number }> {
    const directory = join(this.#root, "sha256", sha256.slice(0, 2));
    const target = join(directory, sha256);
    const result = { sha256, byteSize: bytes.length };

    if (await exists(target)) {
      // Marked as just published, for a release by another process start.
      const now = new Date();
      const touched = await utimes(target, now, now).then(
        () => true,
        () => false,
      );
      if (touched) {
        return result;
      }
      // Gone meanwhile: written again below.
    }

    await this.#makeDirectory(directory);
    const temporary = join(
      directory,
      `${temporaryPrefix}${randomBytes(8).toString("hex")}`,
    );

    try {
      const handle = await open(temporary, "wx", privateFile);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await renameWithRetry(temporary, target);
      await this.#syncDirectory(directory);
    } finally {
      await rm(temporary, { force: true });
    }

    return result;
  }

  async read(sha256: string): Promise<Uint8Array> {
    if (!isSha256(sha256)) {
      throw new StoredEvidenceIntegrityError();
    }

    let bytes: Buffer;
    try {
      bytes = await readFile(
        join(this.#root, "sha256", sha256.slice(0, 2), sha256),
      );
    } catch (error) {
      throw new StoredEvidenceIntegrityError({ cause: error });
    }

    if (createHash("sha256").update(bytes).digest("hex") !== sha256) {
      throw new StoredEvidenceIntegrityError();
    }

    return new Uint8Array(bytes);
  }

  async release(
    sha256s: readonly string[],
    isReferenced: (sha256: string) => boolean,
  ): Promise<void> {
    for (const sha256 of new Set(sha256s)) {
      if (!isSha256(sha256)) {
        continue;
      }
      await this.#exclusively(sha256, async () => {
        try {
          if (isReferenced(sha256)) {
            return;
          }
          const now = Date.now();
          const path = this.#path(sha256);
          if (
            now - (this.#published.get(sha256) ?? 0) < releaseGrace ||
            now - (await stat(path)).mtimeMs < releaseGrace
          ) {
            return;
          }
          await rm(path, { force: true });
        } catch {
          // Left for the next sweep.
        }
      });
    }
  }

  async sweep(isReferenced: (sha256: string) => boolean): Promise<number> {
    let removed = 0;
    for (const sha256 of await this.#digests()) {
      if (isReferenced(sha256)) {
        continue;
      }
      // A file that cannot be removed now, such as one another program
      // holds open, is left for the next start; the start goes on.
      const path = this.#path(sha256);
      try {
        if ((await lstat(path)).isFile()) {
          await rm(path);
          removed += 1;
        }
      } catch {
        // Kept.
      }
    }
    return removed;
  }

  async usage(): Promise<{ files: number; bytes: number }> {
    let bytes = 0;
    const digests = await this.#digests();
    for (const sha256 of digests) {
      bytes += (await stat(this.#path(sha256)).catch(() => ({ size: 0 }))).size;
    }
    return { files: digests.length, bytes };
  }

  /** Runs `work` once the work already queued on `sha256` has settled. */
  async #exclusively<T>(sha256: string, work: () => Promise<T>): Promise<T> {
    const previous = this.#locks.get(sha256) ?? Promise.resolve();
    let done: () => void = () => undefined;
    const current = new Promise<void>((resolve) => {
      done = resolve;
    });
    const tail = previous.then(() => current);
    this.#locks.set(sha256, tail);
    await previous;
    try {
      return await work();
    } finally {
      done();
      if (this.#locks.get(sha256) === tail) {
        this.#locks.delete(sha256);
      }
    }
  }

  #remember(sha256: string): void {
    const now = Date.now();
    this.#published.set(sha256, now);
    // Forget what is past the grace, so the memory stays bounded.
    if (this.#published.size > 1000) {
      for (const [digest, at] of this.#published) {
        if (now - at >= releaseGrace) {
          this.#published.delete(digest);
        }
      }
    }
  }

  #path(sha256: string): string {
    return join(this.#root, "sha256", sha256.slice(0, 2), sha256);
  }

  /** The digests of the stored contents; temporary and foreign files aside. */
  async #digests(): Promise<string[]> {
    const digests: string[] = [];
    const root = join(this.#root, "sha256");
    for (const shard of await readdir(root)) {
      const directory = join(root, shard);
      if (
        !/^[0-9a-f]{2}$/.test(shard) ||
        !(await stat(directory)).isDirectory()
      ) {
        continue;
      }
      for (const name of await readdir(directory)) {
        if (isSha256(name) && name.startsWith(shard)) {
          digests.push(name);
        }
      }
    }
    return digests;
  }

  /**
   * Makes the rename durable before database rows refer to the file. Windows
   * cannot open a directory for syncing; NTFS journals the rename itself.
   */
  async #syncDirectory(path: string): Promise<void> {
    if (this.#platform === "win32") {
      return;
    }
    const handle = await open(path, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async #makeDirectory(path: string): Promise<void> {
    await mkdir(
      path,
      this.#platform === "win32"
        ? { recursive: true }
        : { recursive: true, mode: privateDirectory },
    );
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

// On Windows, a rename can fail briefly while another process holds the
// target; the same content may also have been published meanwhile.
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (await exists(to)) {
        return;
      }
      const transient =
        error instanceof Error &&
        "code" in error &&
        (error.code === "EPERM" ||
          error.code === "EACCES" ||
          error.code === "EBUSY");
      if (!transient || attempt === 5) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 20 * attempt));
    }
  }
}
