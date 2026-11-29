import {
  errorBody,
  type HealthBody,
  healthBody,
  type ProjectBody,
  projectBody,
  type ProjectListBody,
  projectListBody,
  type ReferenceBody,
  referenceBody,
  type ReferenceListBody,
  referenceListBody,
} from "@velltric/contracts";

import {
  DaemonUnreachableError,
  InvalidResponseError,
  VelltricApiError,
} from "./client-errors.js";

/** The part of a contract schema the client needs. */
interface ResponseSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

export interface VelltricClientOptions {
  /** Base URL of the API, for example `http://127.0.0.1:43210/api/v1`. */
  readonly baseUrl: string;
  /** Bearer token of the daemon. */
  readonly token: string;
  /** Replaces the global `fetch`, for tests. */
  readonly fetch?: typeof fetch;
}

/**
 * Client of the Velltric HTTP API. It uses only `fetch`, so it runs in
 * browsers as well as in Node.js. Every response is validated against the
 * contract; error bodies become `VelltricApiError`.
 */
export class VelltricClient {
  readonly #baseUrl: string;
  readonly #token: string;
  readonly #fetch: typeof fetch;

  constructor(options: VelltricClientOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, "");
    // A bearer token travels in a header; refuse characters that fetch would
    // reject later, so the token never ends up in an error message.
    if (!/^[\x21-\x7e]+$/.test(options.token)) {
      throw new TypeError(
        "The token is empty or contains characters that are not allowed in an HTTP header.",
      );
    }
    this.#token = options.token;
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  health(): Promise<HealthBody> {
    return this.#request("GET", "/health", healthBody);
  }

  createProject(name: string): Promise<ProjectBody> {
    return this.#request("POST", "/projects", projectBody, { name });
  }

  listProjects(): Promise<ProjectListBody> {
    return this.#request("GET", "/projects", projectListBody);
  }

  /** Registers a reference; it grants no scope and the daemon never contacts it. */
  addReference(
    projectId: string,
    reference: {
      readonly url: string;
      readonly role: "primary" | "complementary";
    },
  ): Promise<ReferenceBody> {
    return this.#request(
      "POST",
      `/projects/${encodeURIComponent(projectId)}/references`,
      referenceBody,
      { url: reference.url, role: reference.role },
    );
  }

  listReferences(projectId: string): Promise<ReferenceListBody> {
    return this.#request(
      "GET",
      `/projects/${encodeURIComponent(projectId)}/references`,
      referenceListBody,
    );
  }

  getProject(id: string): Promise<ProjectBody> {
    return this.#request(
      "GET",
      `/projects/${encodeURIComponent(id)}`,
      projectBody,
    );
  }

  async #request<T>(
    method: "GET" | "POST",
    path: string,
    schema: ResponseSchema<T>,
    body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.#token}`,
    };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
    }

    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      throw new DaemonUnreachableError({ cause: error });
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new InvalidResponseError(response.status);
    }

    if (!response.ok) {
      const failure = errorBody.safeParse(payload);

      if (!failure.success) {
        throw new InvalidResponseError(response.status);
      }

      const { code, message, details } = failure.data.error;
      throw new VelltricApiError(response.status, code, message, details);
    }

    const parsed = schema.safeParse(payload);

    if (!parsed.success) {
      throw new InvalidResponseError(response.status);
    }

    return parsed.data;
  }
}
