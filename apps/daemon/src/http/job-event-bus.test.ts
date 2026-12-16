import { type Job, JobId, ProjectId, SessionId } from "@velltric/core";
import { describe, expect, it } from "vitest";

import {
  EventStream,
  JobEventBus,
  type StreamSink,
  TooManyStreamsError,
} from "./job-event-bus.js";

const projectA = "01890000-0000-7000-8000-00000000000a";
const projectB = "01890000-0000-7000-8000-00000000000b";

const job = (project: string): Job => ({
  id: JobId.from("01890000-0000-7000-a000-000000000001"),
  projectId: ProjectId.from(project),
  sessionId: SessionId.from("01890000-0000-7000-9000-000000000001"),
  kind: "scan",
  profile: "quick",
  viewports: ["desktop"],
  section: null,
  state: "queued",
  stage: null,
  targetUrl: "https://app.example/",
  createdAt: "2026-11-30T12:00:00.000Z",
  startedAt: null,
  finishedAt: null,
  result: null,
  error: null,
  limitations: [],
});

/** A sink that records what is written, with a settable backlog. */
function sink() {
  const written: string[] = [];
  let ended = false;
  let destroyed = false;
  const target: StreamSink & {
    written: string[];
    ended: () => boolean;
    destroyed: () => boolean;
    backlog: number;
  } = {
    written,
    backlog: 0,
    get writableLength() {
      return this.backlog;
    },
    write: (chunk: string) => written.push(chunk),
    end: () => {
      ended = true;
    },
    destroy: () => {
      destroyed = true;
    },
    ended: () => ended,
    destroyed: () => destroyed,
  };
  return target;
}

const stream = (project: string, target: StreamSink, pendingLimit = 100) =>
  new EventStream({
    projectId: project,
    sink: target,
    serialize: (value) => ({ id: value.id.value, state: value.state }),
    pendingLimit,
  });

describe("EventStream", () => {
  it("writes job events and keep-alive comments as Server-Sent Events", () => {
    const target = sink();
    const events = stream(projectA, target);

    events.job(job(projectA));
    events.keepAlive();

    expect(target.written).toStrictEqual([
      `event: job\ndata: {"id":"01890000-0000-7000-a000-000000000001","state":"queued"}\n\n`,
      ": keep-alive\n\n",
    ]);
  });

  it("disconnects a client that does not read, and writes nothing after closing", () => {
    const target = sink();
    const events = stream(projectA, target);
    let closed = 0;
    events.onClose(() => (closed += 1));

    target.backlog = 101;
    events.job(job(projectA));
    events.job(job(projectA));
    events.close();
    // Nothing is written once closed, even if the client caught up.
    target.backlog = 0;
    events.job(job(projectA));
    events.keepAlive();

    expect(target.written).toStrictEqual([]);
    // Dropped at once, not ended behind what it did not read.
    expect([target.destroyed(), target.ended()]).toStrictEqual([true, false]);
    expect(events.closed).toBe(true);
    expect(closed).toBe(1);
  });
});

describe("JobEventBus", () => {
  it("relays a job only to the streams of its project", () => {
    const bus = new JobEventBus();
    const [a, b] = [sink(), sink()];
    bus.add(stream(projectA, a));
    bus.add(stream(projectB, b));

    bus.publish(job(projectA));

    expect(a.written).toHaveLength(1);
    expect(b.written).toHaveLength(0);
  });

  it("refuses a stream beyond its limit, and makes room when one closes", () => {
    const bus = new JobEventBus(1);
    const first = stream(projectA, sink());
    bus.add(first);

    expect(() => {
      bus.add(stream(projectA, sink()));
    }).toThrow(TooManyStreamsError);
    first.close();
    expect(bus.size).toBe(0);
    expect(() => {
      bus.add(stream(projectA, sink()));
    }).not.toThrow();
  });

  it("closes a project's streams, or all of them", () => {
    const bus = new JobEventBus();
    const [a, b] = [sink(), sink()];
    bus.add(stream(projectA, a));
    bus.add(stream(projectB, b));

    bus.closeProject(projectA);
    expect([a.ended(), b.ended()]).toStrictEqual([true, false]);
    // A client that has not read everything is dropped, not waited for.
    b.backlog = 10;
    bus.closeAll();
    expect([b.ended(), b.destroyed()]).toStrictEqual([false, true]);
    expect(bus.size).toBe(0);
  });
});
