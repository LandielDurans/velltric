import type { VelltricClient } from "@velltric/client";
import type { JobBody } from "@velltric/contracts";
import { describe, expect, it } from "vitest";

import { JobWatch } from "./job-watch.js";

const job = {
  id: "01890000-0000-7000-a000-000000000005",
  state: "running",
} as JobBody;

/** A client whose event stream opens, then yields what `send` is given. */
function streaming(): {
  client: VelltricClient;
  send: (value: JobBody | Error | "end") => void;
} {
  const sent: (JobBody | Error | "end")[] = [];
  let wake: () => void = () => undefined;
  const client = {
    async *jobEvents(
      _projectId: string,
      options: { onOpen?: () => void },
    ): AsyncGenerator<JobBody> {
      options.onOpen?.();
      for (;;) {
        while (sent.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
        const value = sent.shift();
        if (value === "end" || value === undefined) {
          return;
        }
        if (value instanceof Error) {
          throw value;
        }
        yield value;
      }
    },
  } as unknown as VelltricClient;
  return {
    client,
    send: (value) => {
      sent.push(value);
      wake();
    },
  };
}

describe("JobWatch", () => {
  it("keeps the newest state of each job until taken, and wakes a waiter", async () => {
    const { client, send } = streaming();
    const watch = await JobWatch.open(
      client,
      "p",
      new AbortController().signal,
    );
    if (watch === undefined) {
      throw new Error("The watch did not open.");
    }

    const version = watch.version;
    const woken = watch.changed(version, 5000);
    send(job);
    send({ ...job, state: "completed" });

    expect(await woken).toBe(true);
    await watch.changed(version + 1, 5000);
    expect(watch.take(job.id)?.state).toBe("completed");
    expect(watch.take(job.id)).toBeUndefined();
    expect(watch.working).toBe(true);
  });

  it("forgets a wait whose time is up, and stops working when the stream fails or ends", async () => {
    for (const ending of [new Error("reset"), "end" as const]) {
      const { client, send } = streaming();
      const watch = await JobWatch.open(
        client,
        "p",
        new AbortController().signal,
      );
      if (watch === undefined) {
        throw new Error("The watch did not open.");
      }

      expect(await watch.changed(watch.version, 5)).toBe(false);
      expect(watch.waiting).toBe(0);

      const ended = watch.changed(watch.version, 5000);
      send(ending);
      expect(await ended).toBe(true);
      expect(watch.working).toBe(false);
    }
  });

  it("does not open when the stream fails first, or does not open in time", async () => {
    const failing = {
      jobEvents: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(new Error("refused")),
        }),
      }),
    } as unknown as VelltricClient;
    const stalled = {
      async *jobEvents(): AsyncGenerator<JobBody> {
        yield await new Promise<JobBody>(() => undefined);
      },
    } as unknown as VelltricClient;
    const signal = new AbortController().signal;

    expect(await JobWatch.open(failing, "p", signal)).toBeUndefined();
    expect(await JobWatch.open(stalled, "p", signal, 10)).toBeUndefined();
  });
});
