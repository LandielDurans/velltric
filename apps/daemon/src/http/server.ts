import { timingSafeEqual } from "node:crypto";

import {
  addReference,
  checkScope,
  deleteProject,
  deleteSnapshot,
  type ProjectEraser,
  ProjectNotFoundError,
  createProject,
  getProject,
  grantScope,
  type HostResolver,
  listProjects,
  listReferences,
  listScopeGrants,
  type Project,
  ProjectId,
  type ProjectIdSource,
  type ProjectStore,
  type Reference,
  type ReferenceIdSource,
  type ReferenceStore,
  revokeScopeGrant,
  type ScopeGrant,
  ScopeGrantId,
  type ScopeGrantIdSource,
  type ScopeGrantStore,
  type ArtifactStore,
  type Blueprint,
  BlueprintId,
  blueprintMarkdown,
  blueprintLimits,
  blueprintSchemaVersions,
  customViewportBounds,
  maximumScanViewports,
  profileViewports,
  viewportNames,
  evidenceKinds,
  evidenceSizeLimits,
  jobLimits,
  scanProfiles,
  sessionIdleTimeout,
  sessionLimit,
  type Job,
  JobId,
  type ScanJobs,
  type Evidence,
  EvidenceId,
  getBlueprint,
  getEvidence,
  getProjectBlueprint,
  getSnapshot,
  listSnapshots,
  readEvidence,
  SessionId,
  type SessionManager,
  type Snapshot,
  SnapshotId,
  type SnapshotStore,
  type SessionView,
  type UrlParser,
} from "@velltric/core";
import {
  addReferenceRequest,
  checkScopeRequest,
  createProjectRequest,
  grantScopeRequest,
  healthBody,
  serviceStatusBody,
  type ProjectBody,
  projectBody,
  projectListBody,
  type ReferenceBody,
  referenceBody,
  referenceListBody,
  scopeDecisionBody,
  type ScopeGrantBody,
  scopeGrantBody,
  scopeGrantListBody,
  navigateRequest,
  navigationBody,
  type SessionBody,
  sessionBody,
  sessionListBody,
  blueprintBody,
  blueprintQuery,
  eventsQuery,
  type JobBody,
  jobBody,
  jobListBody,
  scanRequest,
  captureBody,
  captureRequest,
  type EvidenceBody,
  evidenceBody,
  type SnapshotBody,
  snapshotBody,
  snapshotListBody,
} from "@velltric/contracts";
import type { IncomingHttpHeaders } from "node:http";
import type { Socket } from "node:net";

import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";

import { HttpError, invalidRequest, mapError } from "./http-errors.js";
import {
  EventStream,
  type JobEventBus,
  keepAliveInterval,
  TooManyStreamsError,
} from "./job-event-bus.js";

export interface ServerDependencies {
  readonly projectStore: ProjectStore;
  readonly projectIdSource: ProjectIdSource;
  readonly referenceStore: ReferenceStore;
  readonly referenceIdSource: ReferenceIdSource;
  readonly urlParser: UrlParser;
  readonly scopeGrantStore: ScopeGrantStore;
  readonly scopeGrantIdSource: ScopeGrantIdSource;
  readonly hostResolver: HostResolver;
  readonly sessionManager: SessionManager;
  readonly scanJobs: ScanJobs;
  /** Relays job changes to the open event streams. */
  readonly jobEventBus: JobEventBus;
  /** How often a stream sends a keep-alive comment, in milliseconds. */
  readonly keepAliveInterval?: number;
  readonly snapshotStore: SnapshotStore;
  readonly artifactStore: ArtifactStore;
  /** Bearer token required by every route except health. */
  readonly token: string;
  /**
   * Bearer token that alone may grant or revoke navigation scope. It is also
   * accepted wherever `token` is.
   */
  readonly adminToken: string;
  readonly instanceId: string;
  readonly version: string;
  /** The database schema version, reported by the service status. */
  readonly schemaVersion: number;
  /** Deletes everything stored for a project in one transaction. */
  readonly projectEraser: ProjectEraser;
  /** Bytes of the database files, reported by the service status. */
  readonly databaseBytes: () => Promise<number>;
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
  const expectedAdminToken = Buffer.from(dependencies.adminToken, "utf8");

  const requireAdmin = (authorization: string | undefined): void => {
    if (!hasValidToken(authorization, expectedAdminToken)) {
      throw new HttpError(
        403,
        "admin_token_required",
        "Granting or revoking navigation scope, and deleting, require the admin token, which only a person's command can use.",
      );
    }
  };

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
      const { authorization } = request.headers;

      if (
        !hasValidToken(authorization, expectedToken) &&
        !hasValidToken(authorization, expectedAdminToken)
      ) {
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

    // What the service can do and its limits, for clients and agents to read
    // before they act. Never a project, URL, path or credential.
    projects.get("/api/v1/service/status", async (_request, reply) => {
      const artifacts = await dependencies.artifactStore.usage();
      return reply.send(
        serviceStatusBody.parse({
          status: "ok",
          instanceId: dependencies.instanceId,
          version: dependencies.version,
          schemaVersion: dependencies.schemaVersion,
          capabilities: {
            scanProfiles: [...scanProfiles],
            profileViewports: {
              quick: [...profileViewports.quick],
              deep: [...profileViewports.deep],
            },
            evidenceKinds: [...evidenceKinds],
            blueprintSchemaVersions: [...blueprintSchemaVersions],
            viewports: [...viewportNames],
            events: true,
          },
          limits: {
            openSessions: sessionLimit,
            sessionIdleSeconds: sessionIdleTimeout / 1000,
            runningJobs: jobLimits.running,
            waitingJobs: jobLimits.queued,
            jobSeconds: jobLimits.duration / 1000,
            viewportsPerScan: maximumScanViewports,
            customViewport: { ...customViewportBounds },
            screenshotBytes: evidenceSizeLimits.screenshot,
            domBytes: evidenceSizeLimits.dom,
            cssBytes: evidenceSizeLimits.css,
            blueprintBytes: blueprintLimits.contentBytes,
          },
          usage: {
            projects: listProjects(dependencies.projectStore).length,
            snapshots: dependencies.snapshotStore.countSnapshots(),
            artifactFiles: artifacts.files,
            artifactBytes: artifacts.bytes,
            databaseBytes: await dependencies.databaseBytes(),
          },
        }),
      );
    });

    // Deleting is the person's act, like granting scope: the admin token is
    // required, and the CLI asks for confirmation in a terminal.
    projects.delete<{ Params: { id: string } }>(
      "/api/v1/projects/:id",
      async (request, reply) => {
        requireAdmin(request.headers.authorization);
        const projectId = ProjectId.from(request.params.id);
        try {
          await deleteProject(
            {
              projectStore: dependencies.projectStore,
              projectActivity: {
                isInUse: (projectId) =>
                  dependencies.sessionManager.isInUse(projectId) ||
                  dependencies.scanJobs.hasUnfinished(projectId),
              },
              projectEraser: dependencies.projectEraser,
              storageReclaimer: {
                release: (digests) => {
                  const referenced =
                    dependencies.snapshotStore.referencedDigests(digests);
                  return dependencies.artifactStore.release(digests, (sha256) =>
                    referenced.has(sha256),
                  );
                },
              },
            },
            projectId,
          );
        } finally {
          // Its event streams end with it, even if releasing its content
          // failed after it was erased.
          if (dependencies.projectStore.findById(projectId) === undefined) {
            dependencies.jobEventBus.closeProject(projectId.value);
          }
        }
        return reply.code(204).send();
      },
    );

    projects.delete<{ Params: { id: string } }>(
      "/api/v1/snapshots/:id",
      async (request, reply) => {
        requireAdmin(request.headers.authorization);
        await deleteSnapshot(
          {
            snapshotStore: dependencies.snapshotStore,
            artifactStore: dependencies.artifactStore,
          },
          SnapshotId.from(request.params.id),
        );
        return reply.code(204).send();
      },
    );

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

    // Navigation scope. Granting and revoking require the admin token;
    // listing and checking accept either token.
    const scopePorts = {
      projectStore: dependencies.projectStore,
      scopeGrantStore: dependencies.scopeGrantStore,
      scopeGrantIdSource: dependencies.scopeGrantIdSource,
      urlParser: dependencies.urlParser,
      hostResolver: dependencies.hostResolver,
    };

    projects.post<{ Params: { id: string } }>(
      "/api/v1/projects/:id/scope/grants",
      async (request, reply) => {
        requireAdmin(request.headers.authorization);
        const projectId = ProjectId.from(request.params.id);
        const parsed = grantScopeRequest.safeParse(request.body);

        if (!parsed.success) {
          throw invalidRequest(parsed.error);
        }

        const grant = await grantScope(scopePorts, {
          projectId,
          origin: parsed.data.origin,
          ...(parsed.data.pathPrefix === undefined
            ? {}
            : { pathPrefix: parsed.data.pathPrefix }),
          allowPrivateNetwork: parsed.data.allowPrivateNetwork ?? false,
        });

        return reply.code(201).send(toScopeGrantBody(grant));
      },
    );

    projects.get<{ Params: { id: string } }>(
      "/api/v1/projects/:id/scope/grants",
      (request, reply) =>
        reply.send(
          scopeGrantListBody.parse({
            grants: listScopeGrants(
              scopePorts,
              ProjectId.from(request.params.id),
            ).map(toScopeGrantBody),
          }),
        ),
    );

    projects.delete<{ Params: { id: string; grantId: string } }>(
      "/api/v1/projects/:id/scope/grants/:grantId",
      async (request, reply) => {
        requireAdmin(request.headers.authorization);
        const projectId = ProjectId.from(request.params.id);
        revokeScopeGrant(scopePorts, {
          projectId,
          grantId: ScopeGrantId.from(request.params.grantId),
        });
        // Connections the open sessions already hold must follow the
        // narrower scope at once.
        await dependencies.sessionManager.revalidate(projectId);

        return reply.code(204).send();
      },
    );

    projects.post<{ Params: { id: string } }>(
      "/api/v1/projects/:id/scope/check",
      async (request, reply) => {
        const projectId = ProjectId.from(request.params.id);
        const parsed = checkScopeRequest.safeParse(request.body);

        if (!parsed.success) {
          throw invalidRequest(parsed.error);
        }

        const decision = await checkScope(scopePorts, {
          projectId,
          url: parsed.data.url,
        });

        return reply.send(scopeDecisionBody.parse(decision));
      },
    );

    // Browser sessions. Navigating stays within the granted scope, so the
    // ordinary token is accepted.
    projects.post<{ Params: { id: string } }>(
      "/api/v1/projects/:id/sessions",
      async (request, reply) => {
        const session = await dependencies.sessionManager.open(
          ProjectId.from(request.params.id),
        );
        return reply.code(201).send(toSessionBody(session));
      },
    );

    projects.get<{ Params: { id: string } }>(
      "/api/v1/projects/:id/sessions",
      (request, reply) =>
        reply.send(
          sessionListBody.parse({
            sessions: dependencies.sessionManager
              .list(ProjectId.from(request.params.id))
              .map(toSessionBody),
          }),
        ),
    );

    projects.delete<{ Params: { id: string } }>(
      "/api/v1/sessions/:id",
      async (request, reply) => {
        await dependencies.sessionManager.close(
          SessionId.from(request.params.id),
        );
        return reply.code(204).send();
      },
    );

    projects.post<{ Params: { id: string } }>(
      "/api/v1/sessions/:id/navigate",
      async (request, reply) => {
        const sessionId = SessionId.from(request.params.id);
        const parsed = navigateRequest.safeParse(request.body);

        if (!parsed.success) {
          throw invalidRequest(parsed.error);
        }

        const result = await dependencies.sessionManager.navigate(
          sessionId,
          parsed.data.url,
        );

        return reply.send(navigationBody.parse(result));
      },
    );

    // Captures and their evidence. Content is sanitized page data, served as
    // a download that a browser will neither sniff nor render.
    projects.post<{ Params: { id: string } }>(
      "/api/v1/sessions/:id/capture",
      async (request, reply) => {
        const sessionId = SessionId.from(request.params.id);
        // The body may be left out: the whole page is captured.
        const parsed = captureRequest.safeParse(request.body ?? {});

        if (!parsed.success) {
          throw invalidRequest(parsed.error);
        }

        const { snapshot, evidence, blueprint } =
          await dependencies.sessionManager.capture(
            sessionId,
            parsed.data.section,
          );
        return reply.code(201).send(
          captureBody.parse({
            ...toSnapshotBody(snapshot, evidence),
            blueprintId: blueprint?.id ?? null,
          }),
        );
      },
    );

    projects.get<{ Params: { id: string } }>(
      "/api/v1/projects/:id/snapshots",
      (request, reply) =>
        reply.send(
          snapshotListBody.parse({
            snapshots: listSnapshots(
              {
                projectStore: dependencies.projectStore,
                snapshotStore: dependencies.snapshotStore,
              },
              ProjectId.from(request.params.id),
            ).map(({ snapshot, evidence }) =>
              toSnapshotBody(snapshot, evidence),
            ),
          }),
        ),
    );

    projects.get<{ Params: { id: string } }>(
      "/api/v1/snapshots/:id",
      (request, reply) => {
        const { snapshot, evidence } = getSnapshot(
          { snapshotStore: dependencies.snapshotStore },
          SnapshotId.from(request.params.id),
        );
        return reply.send(toSnapshotBody(snapshot, evidence));
      },
    );

    // Scans run as jobs; a job body never holds page content.
    projects.post("/api/v1/scans", async (request, reply) => {
      const parsed = scanRequest.safeParse(request.body);

      if (!parsed.success) {
        throw invalidRequest(parsed.error);
      }

      const { projectId, sessionId, url, profile, viewports, section } =
        parsed.data;
      const job = await dependencies.scanJobs.submit({
        projectId: ProjectId.from(projectId),
        sessionId: SessionId.from(sessionId),
        url,
        ...(profile === undefined ? {} : { profile }),
        ...(viewports === undefined ? {} : { viewports }),
        ...(section === undefined ? {} : { section }),
      });
      return reply.code(202).send(toJobBody(job));
    });

    projects.get<{ Params: { id: string } }>(
      "/api/v1/jobs/:id",
      (request, reply) =>
        reply.send(
          toJobBody(dependencies.scanJobs.get(JobId.from(request.params.id))),
        ),
    );

    projects.post<{ Params: { id: string } }>(
      "/api/v1/jobs/:id/cancel",
      (request, reply) =>
        reply.send(
          toJobBody(
            dependencies.scanJobs.cancel(JobId.from(request.params.id)),
          ),
        ),
    );

    projects.get<{ Params: { id: string } }>(
      "/api/v1/projects/:id/jobs",
      (request, reply) =>
        reply.send(
          jobListBody.parse({
            jobs: dependencies.scanJobs
              .list(ProjectId.from(request.params.id))
              .map(toJobBody),
          }),
        ),
    );

    // Blueprints: derived from captures, their texts are sanitized page data.
    projects.get<{ Params: { id: string } }>(
      "/api/v1/projects/:id/blueprint",
      (request, reply) => {
        const projectId = ProjectId.from(request.params.id);
        const parsed = blueprintQuery.safeParse(request.query);

        if (!parsed.success) {
          throw invalidRequest(parsed.error);
        }

        const { snapshotId, viewport } = parsed.data;
        return sendBlueprint(
          request.headers.accept,
          reply,
          getProjectBlueprint(
            {
              projectStore: dependencies.projectStore,
              snapshotStore: dependencies.snapshotStore,
            },
            projectId,
            snapshotId === undefined ? undefined : SnapshotId.from(snapshotId),
            viewport,
          ),
        );
      },
    );

    projects.get<{ Params: { id: string } }>(
      "/api/v1/blueprints/:id",
      (request, reply) =>
        sendBlueprint(
          request.headers.accept,
          reply,
          getBlueprint(
            { snapshotStore: dependencies.snapshotStore },
            BlueprintId.from(request.params.id),
          ),
        ),
    );

    // Job events, as Server-Sent Events: notifications only, with no replay;
    // a client that reconnects reads the project's jobs to recover.
    // No HEAD route: a HEAD request must not hold a stream it never reads.
    projects.get(
      "/api/v1/events",
      { exposeHeadRoute: false },
      (request, reply) => {
        const parsed = eventsQuery.safeParse(request.query);
        if (!parsed.success) {
          throw invalidRequest(parsed.error);
        }
        const projectId = ProjectId.from(parsed.data.projectId);
        if (dependencies.projectStore.findById(projectId) === undefined) {
          throw new ProjectNotFoundError(projectId);
        }

        const raw = reply.raw;
        const stream = new EventStream({
          projectId: projectId.value,
          sink: raw,
          serialize: toJobBody,
        });
        try {
          dependencies.jobEventBus.add(stream);
        } catch (error) {
          if (error instanceof TooManyStreamsError) {
            throw new HttpError(429, "too_many_streams", error.message);
          }
          throw error;
        }

        void reply.hijack();
        raw.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          connection: "keep-alive",
        });
        raw.write(": open\n\n");
        const keepAlive = setInterval(() => {
          stream.keepAlive();
        }, dependencies.keepAliveInterval ?? keepAliveInterval);
        keepAlive.unref();
        stream.onClose(() => {
          clearInterval(keepAlive);
        });
        // The client went away, or the response ended.
        raw.once("close", () => {
          stream.close();
        });
        if (raw.destroyed) {
          stream.close();
        }
      },
    );

    projects.get<{ Params: { id: string } }>(
      "/api/v1/evidence/:id",
      (request, reply) =>
        reply.send(
          toEvidenceBody(
            getEvidence(
              { snapshotStore: dependencies.snapshotStore },
              EvidenceId.from(request.params.id),
            ),
          ),
        ),
    );

    projects.get<{ Params: { id: string } }>(
      "/api/v1/evidence/:id/content",
      async (request, reply) => {
        const { evidence, content } = await readEvidence(
          {
            snapshotStore: dependencies.snapshotStore,
            artifactStore: dependencies.artifactStore,
          },
          EvidenceId.from(request.params.id),
        );
        const extension = { screenshot: "png", dom: "html", css: "css" }[
          evidence.kind
        ];

        return reply
          .header("content-type", evidence.mediaType)
          .header(
            "content-disposition",
            `attachment; filename="${evidence.id.value}.${extension}"`,
          )
          .header("x-content-type-options", "nosniff")
          .header("content-security-policy", "default-src 'none'; sandbox")
          .header("cache-control", "no-store")
          .send(Buffer.from(content));
      },
    );

    registered();
  });

  return server;
}

/**
 * Whether an `Accept` header prefers Markdown: it names `text/markdown`
 * with a quality above zero and at least that of `application/json`.
 * Wildcards choose JSON.
 */
export function acceptsMarkdown(accept: string | undefined): boolean {
  const quality = { "text/markdown": 0, "application/json": 0 };
  for (const range of (accept ?? "").split(",")) {
    const [type = "", ...parameters] = range
      .split(";")
      .map((part) => part.trim());
    const name = type.toLowerCase();
    if (name !== "text/markdown" && name !== "application/json") {
      continue;
    }
    const q = parameters
      .map((parameter) => /^q\s*=\s*([01](?:\.\d{0,3})?)$/i.exec(parameter))
      .find((match) => match !== null)?.[1];
    quality[name] = Math.max(quality[name], q === undefined ? 1 : Number(q));
  }
  return (
    quality["text/markdown"] > 0 &&
    quality["text/markdown"] >= quality["application/json"]
  );
}

/** A blueprint as JSON, or as Markdown when the request asks for it. */
function sendBlueprint(
  accept: string | undefined,
  reply: FastifyReply,
  blueprint: Blueprint,
): FastifyReply {
  // The answer depends on the Accept header.
  void reply.header("vary", "accept");
  if (acceptsMarkdown(accept)) {
    return reply
      .type("text/markdown; charset=utf-8")
      .header("x-content-type-options", "nosniff")
      .send(blueprintMarkdown(blueprint));
  }
  return reply.send(blueprintBody.parse(blueprint));
}

function toJobBody(job: Job): JobBody {
  return jobBody.parse({
    id: job.id.value,
    projectId: job.projectId.value,
    sessionId: job.sessionId.value,
    kind: job.kind,
    profile: job.profile,
    viewports: [...job.viewports],
    section: job.section,
    state: job.state,
    stage: job.stage,
    targetUrl: job.targetUrl,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    result:
      job.result === null
        ? null
        : {
            captures: job.result.captures.map((capture) => ({
              ...capture,
              blockedOrigins: [...capture.blockedOrigins],
            })),
          },
    error: job.error,
    limitations: [...job.limitations],
  });
}

function toEvidenceBody(evidence: Evidence): EvidenceBody {
  return evidenceBody.parse({
    id: evidence.id.value,
    snapshotId: evidence.snapshotId.value,
    projectId: evidence.projectId.value,
    kind: evidence.kind,
    mediaType: evidence.mediaType,
    byteSize: evidence.byteSize,
    sha256: evidence.sha256,
  });
}

function toSnapshotBody(
  snapshot: Snapshot,
  evidence: readonly Evidence[],
): SnapshotBody {
  return snapshotBody.parse({
    id: snapshot.id.value,
    projectId: snapshot.projectId.value,
    url: snapshot.url,
    viewport: { ...snapshot.viewport },
    section: snapshot.section,
    capturedAt: snapshot.capturedAt,
    complete: snapshot.complete,
    limitations: [...snapshot.limitations],
    evidence: evidence.map(toEvidenceBody),
  });
}

function toSessionBody(session: SessionView): SessionBody {
  return sessionBody.parse({
    id: session.id.value,
    projectId: session.projectId.value,
    state: "open",
  });
}

function toScopeGrantBody(grant: ScopeGrant): ScopeGrantBody {
  return scopeGrantBody.parse({
    id: grant.id.value,
    projectId: grant.projectId.value,
    origin: grant.origin.value,
    pathPrefix: grant.pathPrefix.value,
    allowPrivateNetwork: grant.allowPrivateNetwork,
  });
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
