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
  type ScopeDecisionBody,
  scopeDecisionBody,
  type ScopeGrantBody,
  scopeGrantBody,
  type ScopeGrantListBody,
  scopeGrantListBody,
  type NavigationBody,
  navigationBody,
  type SessionBody,
  sessionBody,
  type SessionListBody,
  sessionListBody,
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

/** Marks a request whose success is answered with 204 and no body. */
const noContent: ResponseSchema<undefined> = {
  safeParse: () => ({ success: false }),
};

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

  /**
   * Grants navigation within an exact origin and path prefix. The daemon
   * accepts it only with the admin token.
   */
  grantScope(
    projectId: string,
    grant: {
      readonly origin: string;
      readonly pathPrefix?: string;
      readonly allowPrivateNetwork?: boolean;
    },
  ): Promise<ScopeGrantBody> {
    return this.#request(
      "POST",
      `/projects/${encodeURIComponent(projectId)}/scope/grants`,
      scopeGrantBody,
      {
        origin: grant.origin,
        ...(grant.pathPrefix === undefined
          ? {}
          : { pathPrefix: grant.pathPrefix }),
        ...(grant.allowPrivateNetwork === undefined
          ? {}
          : { allowPrivateNetwork: grant.allowPrivateNetwork }),
      },
    );
  }

  listScopeGrants(projectId: string): Promise<ScopeGrantListBody> {
    return this.#request(
      "GET",
      `/projects/${encodeURIComponent(projectId)}/scope/grants`,
      scopeGrantListBody,
    );
  }

  /** Revokes a grant. The daemon accepts it only with the admin token. */
  revokeScopeGrant(projectId: string, grantId: string): Promise<void> {
    return this.#request(
      "DELETE",
      `/projects/${encodeURIComponent(projectId)}/scope/grants/${encodeURIComponent(grantId)}`,
      noContent,
    );
  }

  /** Asks whether navigating to `url` is within the project's scope. */
  checkScope(projectId: string, url: string): Promise<ScopeDecisionBody> {
    return this.#request(
      "POST",
      `/projects/${encodeURIComponent(projectId)}/scope/check`,
      scopeDecisionBody,
      { url },
    );
  }

  /** Opens an isolated browser session for the project. */
  openSession(projectId: string): Promise<SessionBody> {
    return this.#request(
      "POST",
      `/projects/${encodeURIComponent(projectId)}/sessions`,
      sessionBody,
    );
  }

  listSessions(projectId: string): Promise<SessionListBody> {
    return this.#request(
      "GET",
      `/projects/${encodeURIComponent(projectId)}/sessions`,
      sessionListBody,
    );
  }

  closeSession(sessionId: string): Promise<void> {
    return this.#request(
      "DELETE",
      `/sessions/${encodeURIComponent(sessionId)}`,
      noContent,
    );
  }

  /** Loads a URL in the session; only the granted scope can be reached. */
  navigate(sessionId: string, url: string): Promise<NavigationBody> {
    return this.#request(
      "POST",
      `/sessions/${encodeURIComponent(sessionId)}/navigate`,
      navigationBody,
      { url },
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
    method: "GET" | "POST" | "DELETE",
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

    // A successful response without content has no body to validate.
    if (response.status === 204 && schema === noContent) {
      return undefined as T;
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
