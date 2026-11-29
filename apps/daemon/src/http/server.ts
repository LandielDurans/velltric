import { timingSafeEqual } from "node:crypto";

import {
  addReference,
  createProject,
  getProject,
  listProjects,
  listReferences,
  type Project,
  ProjectId,
  type ProjectIdSource,
  type ProjectStore,
  type Reference,
  type ReferenceIdSource,
  type ReferenceStore,
  type UrlParser,
} from "@velltric/core";
import {
  addReferenceRequest,
  createProjectRequest,
  healthBody,
  type ProjectBody,
  projectBody,
  projectListBody,
  type ReferenceBody,
  referenceBody,
  referenceListBody,
} from "@velltric/contracts";
import type { IncomingHttpHeaders } from "node:http";
import type { Socket } from "node:net";

import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";

import { HttpError, invalidRequest, mapError } from "./http-errors.js";

export interface ServerDependencies {
  readonly projectStore: ProjectStore;
  readonly projectIdSource: ProjectIdSource;
  readonly referenceStore: ReferenceStore;
  readonly referenceIdSource: ReferenceIdSource;
  readonly urlParser: UrlParser;
  /** Bearer token required by every route except health. */
  readonly token: string;
  readonly instanceId: string;
  readonly version: string;
  /** Port the server is bound to; used to check the Host header. */
  readonly boundPort: () => number | undefined;
}

/** Maximum size of a request body, in bytes. */
export const bodyLimit = 16 * 1024;

/**
 * Builds the HTTP server. It is not listening yet; the caller binds it to
 * 127.0.0.1.
 */
export function buildServer(dependencies: ServerDependencies): FastifyInstance {
  const isAllowed = (headers: IncomingHttpHeaders): boolean => {
    const port = dependencies.boundPort();
    const allowedHosts =
      port === undefined
        ? []
        : [`127.0.0.1:${String(port)}`, `localhost:${String(port)}`];

    return (
      headers.host !== undefined &&
      allowedHosts.includes(headers.host) &&
      headers.origin === undefined
    );
  };

  const server = Fastify({
    logger: false,
    bodyLimit,
    // Failures Fastify detects before routing, such as a malformed URL, get
    // the same Host and Origin checks and the same error body.
    frameworkErrors: (error, request, reply) => {
      void sendError(
        reply,
        isAllowed(request.headers)
          ? error
          : new HttpError(403, "forbidden", "The request is not allowed."),
      );
    },
    // Requests that cannot be parsed at all are answered on the socket.
    clientErrorHandler: (error, socket) => {
      writeClientError(socket, error);
    },
  });
  const expectedToken = Buffer.from(dependencies.token, "utf8");

  // Only JSON bodies are accepted; anything else is answered with 415.
  server.removeContentTypeParser("text/plain");

  server.setErrorHandler((error, _request, reply) => sendError(reply, error));
  server.setNotFoundHandler((_request, reply) =>
    sendError(
      reply,
      new HttpError(404, "not_found", "The route does not exist."),
    ),
  );

  // Host and Origin checks run first, for every route including health.
  server.addHook("onRequest", (request, _reply, done) => {
    if (!isAllowed(request.headers)) {
      done(new HttpError(403, "forbidden", "The request is not allowed."));
      return;
    }

    done();
  });

  server.get("/api/v1/health", (_request, reply) =>
    reply.send(
      healthBody.parse({
        status: "ok",
        instanceId: dependencies.instanceId,
        version: dependencies.version,
      }),
    ),
  );

  void server.register((projects, _options, registered) => {
    projects.addHook("onRequest", (request, reply, done) => {
      if (!hasValidToken(request.headers.authorization, expectedToken)) {
        void reply.header("WWW-Authenticate", "Bearer");
        done(
          new HttpError(
            401,
            "unauthorized",
            "A valid bearer token is required.",
          ),
        );
        return;
      }

      done();
    });

    projects.post("/api/v1/projects", (request, reply) => {
      const parsed = createProjectRequest.safeParse(request.body);

      if (!parsed.success) {
        throw invalidRequest(parsed.error);
      }

      const input = parsed.data;
      const project = createProject(
        dependencies.projectIdSource,
        dependencies.projectStore,
        input.name,
      );

      return reply.code(201).send(toBody(project));
    });

    projects.get("/api/v1/projects", (_request, reply) =>
      reply.send(
        projectListBody.parse({
          projects: listProjects(dependencies.projectStore).map(toBody),
        }),
      ),
    );

    projects.get<{ Params: { id: string } }>(
      "/api/v1/projects/:id",
      (request, reply) =>
        reply.send(
          toBody(
            getProject(
              dependencies.projectStore,
              ProjectId.from(request.params.id),
            ),
          ),
        ),
    );

    // A reference records what will be observed; it grants no scope and the
    // daemon never contacts its URL.
    projects.post<{ Params: { id: string } }>(
      "/api/v1/projects/:id/references",
      (request, reply) => {
        const projectId = ProjectId.from(request.params.id);
        const parsed = addReferenceRequest.safeParse(request.body);

        if (!parsed.success) {
          throw invalidRequest(parsed.error);
        }

        const reference = addReference(
          {
            projectStore: dependencies.projectStore,
            referenceIdSource: dependencies.referenceIdSource,
            referenceStore: dependencies.referenceStore,
            urlParser: dependencies.urlParser,
          },
          { projectId, url: parsed.data.url, role: parsed.data.role },
        );

        return reply.code(201).send(toReferenceBody(reference));
      },
    );

    projects.get<{ Params: { id: string } }>(
      "/api/v1/projects/:id/references",
      (request, reply) =>
        reply.send(
          referenceListBody.parse({
            references: listReferences(
              {
                projectStore: dependencies.projectStore,
                referenceStore: dependencies.referenceStore,
              },
              ProjectId.from(request.params.id),
            ).map(toReferenceBody),
          }),
        ),
    );

    registered();
  });

  return server;
}

function toReferenceBody(reference: Reference): ReferenceBody {
  return referenceBody.parse({
    id: reference.id.value,
    projectId: reference.projectId.value,
    role: reference.role,
    url: reference.url.value,
  });
}

function toBody(project: Project): ProjectBody {
  return projectBody.parse({ id: project.id.value, name: project.name.value });
}

function sendError(reply: FastifyReply, error: unknown): FastifyReply {
  const { statusCode, body } = mapError(error);

  return reply.code(statusCode).type("application/json").send(body);
}

function writeClientError(socket: Socket, error: Error): void {
  if (!socket.writable) {
    socket.destroy();
    return;
  }

  const { statusCode, body } = mapError(
    "code" in error && error.code === "HPE_HEADER_OVERFLOW"
      ? Object.assign(new Error("headers"), { statusCode: 431 })
      : Object.assign(new Error("bad request"), { statusCode: 400 }),
  );
  const payload = JSON.stringify(body);
  const reason =
    statusCode === 431 ? "Request Header Fields Too Large" : "Bad Request";

  socket.end(
    `HTTP/1.1 ${String(statusCode)} ${reason}\r\n` +
      "Content-Type: application/json; charset=utf-8\r\n" +
      `Content-Length: ${String(Buffer.byteLength(payload))}\r\n` +
      "Connection: close\r\n\r\n" +
      payload,
  );
}

function hasValidToken(
  authorization: string | undefined,
  expected: Buffer,
): boolean {
  const prefix = "Bearer ";

  if (authorization?.startsWith(prefix) !== true) {
    return false;
  }

  const presented = Buffer.from(authorization.slice(prefix.length), "utf8");

  return (
    presented.length === expected.length && timingSafeEqual(presented, expected)
  );
}
