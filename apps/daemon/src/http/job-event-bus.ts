import type { Job, JobEvents } from "@velltric/core";

/** At most this many event streams are open at once. */
export const streamLimit = 8;

/** Bytes waiting to be sent past which a stream that is not read closes. */
export const pendingLimit = 1024 * 1024;

/** A comment line is sent this often, in milliseconds, to keep a stream open. */
export const keepAliveInterval = 15_000;

/** Where a stream writes: a server response, or a fake in tests. */
export interface StreamSink {
  /** Bytes written but not yet sent. */
  readonly writableLength: number;
  write(chunk: string): unknown;
  end(): unknown;
  /** Closes the connection at once, dropping what was not sent. */
  destroy(): unknown;
}

/** One client's stream of a project's job events. */
export class EventStream {
  readonly projectId: string;
  readonly #sink: StreamSink;
  readonly #serialize: (job: Job) => unknown;
  readonly #pendingLimit: number;
  #closed = false;
  readonly #onClose: (() => void)[] = [];

  constructor(input: {
    readonly projectId: string;
    readonly sink: StreamSink;
    readonly serialize: (job: Job) => unknown;
    readonly pendingLimit?: number;
  }) {
    this.projectId = input.projectId;
    this.#sink = input.sink;
    this.#serialize = input.serialize;
    this.#pendingLimit = input.pendingLimit ?? pendingLimit;
  }

  get closed(): boolean {
    return this.#closed;
  }

  /** Sends a job event; a client that does not read is disconnected. */
  job(job: Job): void {
    this.#send(`event: job\ndata: ${JSON.stringify(this.#serialize(job))}\n\n`);
  }

  /** Sends a comment line, which clients ignore, to keep the stream open. */
  keepAlive(): void {
    this.#send(": keep-alive\n\n");
  }

  /**
   * Ends the stream; calling it again does nothing. A client that has not
   * read everything sent is disconnected at once, so it cannot hold the
   * connection, or the server's stop, with what waits for it.
   */
  close(): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    for (const listener of this.#onClose.splice(0)) {
      listener();
    }
    if (this.#sink.writableLength > 0) {
      this.#sink.destroy();
    } else {
      this.#sink.end();
    }
  }

  onClose(listener: () => void): void {
    this.#onClose.push(listener);
  }

  #send(chunk: string): void {
    if (this.#closed) {
      return;
    }
    if (this.#sink.writableLength > this.#pendingLimit) {
      this.close();
      return;
    }
    this.#sink.write(chunk);
  }
}

/** Raised when as many streams as allowed are already open. */
export class TooManyStreamsError extends Error {
  constructor() {
    super(
      `At most ${String(streamLimit)} event streams can be open at once; close one, or read jobs instead.`,
    );
    this.name = "TooManyStreamsError";
  }
}

/**
 * Relays job changes to the open event streams of their project. Events are
 * notifications only: nothing is kept or replayed, and the job store stays
 * authoritative.
 */
export class JobEventBus implements JobEvents {
  readonly #streams = new Set<EventStream>();
  readonly #limit: number;

  constructor(limit: number = streamLimit) {
    this.#limit = limit;
  }

  /** Adds a stream; `TooManyStreamsError` when the limit is reached. */
  add(stream: EventStream): void {
    if (this.#streams.size >= this.#limit) {
      throw new TooManyStreamsError();
    }
    this.#streams.add(stream);
    stream.onClose(() => this.#streams.delete(stream));
  }

  publish(job: Job): void {
    for (const stream of [...this.#streams]) {
      if (stream.projectId === job.projectId.value) {
        stream.job(job);
      }
    }
  }

  /** Closes the streams of a project, as when it is deleted. */
  closeProject(projectId: string): void {
    for (const stream of [...this.#streams]) {
      if (stream.projectId === projectId) {
        stream.close();
      }
    }
  }

  /** Closes every stream, before the server stops. */
  closeAll(): void {
    for (const stream of [...this.#streams]) {
      stream.close();
    }
  }

  get size(): number {
    return this.#streams.size;
  }
}
