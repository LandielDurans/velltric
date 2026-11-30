import { McpServer } from "@modelcontextprotocol/server";
import type { VelltricClient } from "@velltric/client";
import {
  healthBody,
  projectBody,
  projectListBody,
  referenceBody,
  referenceListBody,
  navigationBody,
  scopeDenialReason,
  scopeGrantListBody,
  sessionBody,
} from "@velltric/contracts";
import { z } from "zod";

import { failure, success, type ToolResult } from "./tool-results.js";

/**
 * A scope decision as one object, as MCP requires for structured results:
 * `addresses` is present exactly when navigation is allowed.
 */
const scopeDecisionOutput = z.strictObject({
  allowed: z.boolean(),
  reason: z.union([z.literal("granted"), scopeDenialReason]),
  addresses: z.array(z.string()).optional(),
});

/** Finds the daemon for one tool call. */
export type ConnectToDaemon = () => Promise<{
  readonly client: VelltricClient;
  readonly dataDirectory: string;
}>;

export interface VelltricMcpServerOptions {
  /** Version of the adapter, reported to MCP clients. */
  readonly version: string;
  /** Called at every tool call, so a daemon restart needs no adapter restart. */
  readonly connect: ConnectToDaemon;
  /** Explains how to start the daemon for a data directory. */
  readonly startHint: (dataDirectory: string | undefined) => string;
}

/**
 * Builds the MCP server of Velltric. It offers tools only, and every tool
 * forwards to the daemon's HTTP API through the client; no business rule
 * lives here.
 */
export function createVelltricMcpServer(
  options: VelltricMcpServerOptions,
): McpServer {
  // The tool list never changes, so the server does not announce changes.
  const server = new McpServer(
    { name: "velltric", version: options.version },
    { capabilities: { tools: { listChanged: false } } },
  );

  const call = async (
    operation: (client: VelltricClient) => Promise<Record<string, unknown>>,
  ): Promise<ToolResult> => {
    let dataDirectory: string | undefined;
    try {
      const connection = await options.connect();
      dataDirectory = connection.dataDirectory;
      return success(await operation(connection.client));
    } catch (error) {
      return failure(error, dataDirectory, options.startHint);
    }
  };

  server.registerTool(
    "velltric_status",
    {
      title: "Velltric status",
      description:
        "Check whether the local Velltric daemon is running, and report its version and instance identifier.",
      outputSchema: healthBody,
      annotations: { readOnlyHint: true },
    },
    () => call((client) => client.health()),
  );

  server.registerTool(
    "velltric_project_create",
    {
      title: "Create a Velltric project",
      description:
        "Create a Velltric project with a display name. Each call creates a new project, even with a name that already exists.",
      inputSchema: z.strictObject({
        name: z
          .string()
          .describe(
            "Display name of the project; surrounding spaces are removed",
          ),
      }),
      outputSchema: projectBody,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    ({ name }) => call((client) => client.createProject(name)),
  );

  server.registerTool(
    "velltric_project_list",
    {
      title: "List Velltric projects",
      description: "List every Velltric project, in no particular order.",
      outputSchema: projectListBody,
      annotations: { readOnlyHint: true },
    },
    () => call((client) => client.listProjects()),
  );

  server.registerTool(
    "velltric_project_get",
    {
      title: "Get a Velltric project",
      description: "Read one Velltric project by its identifier.",
      inputSchema: z.strictObject({
        id: z
          .string()
          .describe("Project identifier: a lowercase UUID version 7"),
      }),
      outputSchema: projectBody,
      annotations: { readOnlyHint: true },
    },
    ({ id }) => call((client) => client.getProject(id)),
  );

  server.registerTool(
    "velltric_reference_add",
    {
      title: "Register a Velltric reference",
      description:
        "Register an application to observe for a project: its entry URL and whether it is the primary reference. Registering grants no navigation scope and does not contact the URL. A project has at most one primary reference.",
      inputSchema: z.strictObject({
        projectId: z.string().describe("Project identifier"),
        url: z
          .string()
          .describe(
            "Entry URL: absolute http or https, without credentials, query string or fragment",
          ),
        role: z
          .enum(["primary", "complementary"])
          .default("complementary")
          .describe(
            "primary for the main application, complementary otherwise",
          ),
      }),
      outputSchema: referenceBody,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    ({ projectId, url, role }) =>
      call((client) => client.addReference(projectId, { url, role })),
  );

  server.registerTool(
    "velltric_reference_list",
    {
      title: "List Velltric references",
      description:
        "List the references registered for a project, in no particular order. References grant no navigation scope.",
      inputSchema: z.strictObject({
        projectId: z.string().describe("Project identifier"),
      }),
      outputSchema: referenceListBody,
      annotations: { readOnlyHint: true },
    },
    ({ projectId }) => call((client) => client.listReferences(projectId)),
  );

  // Scope is read-only here: only a person at the velltric CLI can grant or
  // revoke it, with a credential this adapter never reads.
  server.registerTool(
    "velltric_scope_list",
    {
      title: "List Velltric scope grants",
      description:
        "List where Velltric may navigate for a project: each grant is an exact origin and path prefix, possibly allowing private network destinations. Grants can only be added or revoked by a person with the velltric CLI, never through this server.",
      inputSchema: z.strictObject({
        projectId: z.string().describe("Project identifier"),
      }),
      outputSchema: scopeGrantListBody,
      annotations: { readOnlyHint: true },
    },
    ({ projectId }) => call((client) => client.listScopeGrants(projectId)),
  );

  server.registerTool(
    "velltric_scope_check",
    {
      title: "Check a URL against the Velltric scope",
      description:
        "Check whether navigating to a URL is within a project's authorized scope. The host name is resolved and every address checked; the URL itself is never contacted. An allowed decision lists the checked addresses. This cannot grant scope; ask the person to run `velltric scope grant` if needed.",
      inputSchema: z.strictObject({
        projectId: z.string().describe("Project identifier"),
        url: z.string().describe("URL to check"),
      }),
      outputSchema: scopeDecisionOutput,
      annotations: { readOnlyHint: true },
    },
    ({ projectId, url }) => call((client) => client.checkScope(projectId, url)),
  );

  const scopeNote =
    "Only origins the person granted can be reached; ask them to run `velltric scope grant` to widen the scope.";

  server.registerTool(
    "velltric_session_open",
    {
      title: "Open a Velltric browser session",
      description: `Open an isolated, headless browser session for a project. It has one tab, no login and no stored data, and ends after 15 minutes without use. At most four sessions can be open. ${scopeNote}`,
      inputSchema: z.strictObject({
        projectId: z.string().describe("Project identifier"),
      }),
      outputSchema: sessionBody,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ projectId }) => call((client) => client.openSession(projectId)),
  );

  server.registerTool(
    "velltric_session_close",
    {
      title: "Close a Velltric browser session",
      description: "Close a browser session and stop its browser.",
      inputSchema: z.strictObject({
        sessionId: z.string().describe("Session identifier"),
      }),
      outputSchema: z.strictObject({
        sessionId: z.string(),
        closed: z.literal(true),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ sessionId }) =>
      call(async (client) => {
        await client.closeSession(sessionId);
        return { sessionId, closed: true };
      }),
  );

  server.registerTool(
    "velltric_navigate",
    {
      title: "Navigate a Velltric browser session",
      description: `Load a URL in a browser session and wait for the page to load. Returns the final URL without query string, the HTTP status, whether a redirect happened and how many requests of the page were blocked for being outside the scope; no page content. A URL or redirect outside the scope fails with navigation_blocked and its reason. ${scopeNote}`,
      inputSchema: z.strictObject({
        sessionId: z.string().describe("Session identifier"),
        url: z.string().describe("Absolute http or https URL to load"),
      }),
      outputSchema: navigationBody,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    ({ sessionId, url }) => call((client) => client.navigate(sessionId, url)),
  );

  return server;
}
