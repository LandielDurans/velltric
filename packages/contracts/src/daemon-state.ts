import { z } from "zod";

/**
 * Content of `daemon.json`, schema version 1. The daemon writes it once it is
 * listening; local clients read it to find the port and the token.
 */
export const daemonStateSchema = z.strictObject({
  schemaVersion: z.literal(1),
  instanceId: z.string().min(1),
  pid: z.number().int().positive(),
  port: z.number().int().min(1).max(65535),
  token: z.string().min(1),
  startedAt: z.iso.datetime(),
  version: z.string().min(1),
});

export type DaemonState = z.infer<typeof daemonStateSchema>;

/**
 * Content of `daemon-admin.json`, schema version 1. It holds the admin token,
 * which alone may grant or revoke navigation scope. The daemon writes it next
 * to `daemon.json` with a new token at every start and removes it on stop.
 */
export const daemonAdminStateSchema = z.strictObject({
  schemaVersion: z.literal(1),
  instanceId: z.string().min(1),
  adminToken: z.string().min(1),
});

export type DaemonAdminState = z.infer<typeof daemonAdminStateSchema>;
