import type {
  HealthBody,
  ServiceStatusBody,
  JobBody,
  ProjectBody,
  ReferenceBody,
  NavigationBody,
  SnapshotBody,
  ScopeDecisionBody,
  ScopeGrantBody,
  SessionBody,
} from "@velltric/contracts";

/** Where the CLI writes; replaced in tests. */
export interface Output {
  out(line: string): void;
  error(line: string): void;
}

export const processOutput: Output = {
  out: (line) => {
    process.stdout.write(`${line}\n`);
  },
  error: (line) => {
    process.stderr.write(`${line}\n`);
  },
};

/**
 * JSON that a terminal shows as text: besides the control characters JSON
 * already escapes, DEL, C1 controls (such as the one-byte CSI), bidirectional
 * formatting characters and line or paragraph separators are written as
 * `\uXXXX`, so page text in the output cannot drive or reorder the terminal.
 */
export function terminalJson(value: unknown, indent?: number): string {
  return JSON.stringify(value, null, indent).replace(
    /[\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** Whether a terminal could act on a character instead of showing it. */
function actsOnTerminal(code: number): boolean {
  return (
    (code < 0x20 && code !== 0x09 && code !== 0x0a) ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x061c ||
    code === 0x200e ||
    code === 0x200f ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/**
 * Text for a terminal: control characters other than line breaks and tabs,
 * and characters that reorder or break lines, are written as `\uXXXX`, so a
 * page text cannot move the cursor, recolor the screen or disguise itself.
 */
export function terminalText(text: string): string {
  let shown = "";
  for (const character of text) {
    const code = character.charCodeAt(0);
    shown += actsOnTerminal(code)
      ? `\\u${code.toString(16).padStart(4, "0")}`
      : character;
  }
  return shown;
}

export function projectLine(project: ProjectBody): string {
  return `${project.id}  ${project.name}`;
}

export function referenceLine(reference: ReferenceBody): string {
  return `${reference.id}  ${reference.role}  ${reference.url}`;
}

export function statusLine(health: HealthBody, port: number): string {
  return `Velltric daemon is running: version ${health.version}, instance ${health.instanceId}, port ${String(port)}.`;
}

/** The status line, then what the service can do and its limits. */
export function serviceStatusLines(
  status: ServiceStatusBody,
  port: number,
): string[] {
  const { capabilities, limits, usage } = status;
  const megabytes = (bytes: number) => {
    const value = bytes / (1024 * 1024);
    return `${Number.isInteger(value) ? String(value) : value.toFixed(1)} MB`;
  };
  return [
    statusLine(status, port),
    `  database schema ${String(status.schemaVersion)}; evidence: ${capabilities.evidenceKinds.join(", ")}; blueprint schema ${capabilities.blueprintSchemaVersions.join(", ")}; viewports: ${capabilities.viewports.join(", ")}; events: ${capabilities.events ? "yes" : "no"}`,
    `  scan profiles: ${capabilities.scanProfiles.join(", ")}; quick: ${capabilities.profileViewports.quick.join(", ")}; deep: ${capabilities.profileViewports.deep.join(", ")}; custom: up to ${String(limits.viewportsPerScan)} viewports, named or sized ${String(limits.customViewport.minWidth)} to ${String(limits.customViewport.maxWidth)} wide and ${String(limits.customViewport.minHeight)} to ${String(limits.customViewport.maxHeight)} high`,
    `  limits: ${String(limits.openSessions)} sessions, idle ${String(limits.sessionIdleSeconds / 60)} min; ${String(limits.runningJobs)} running and ${String(limits.waitingJobs)} waiting jobs of ${String(limits.jobSeconds)} s at most per viewport; screenshot ${megabytes(limits.screenshotBytes)}, HTML ${megabytes(limits.domBytes)}, CSS ${megabytes(limits.cssBytes)}, blueprint ${String(limits.blueprintBytes / 1024)} KiB`,
    `  stored: ${String(usage.projects)} projects, ${String(usage.snapshots)} snapshots, ${String(usage.artifactFiles)} evidence files (${megabytes(usage.artifactBytes)}), database ${megabytes(usage.databaseBytes)}`,
  ];
}

export function scopeGrantLine(grant: ScopeGrantBody): string {
  const network = grant.allowPrivateNetwork
    ? "private network allowed"
    : "public network only";
  const prefix = grant.pathPrefix === "/" ? "/" : grant.pathPrefix;
  return `${grant.id}  ${grant.origin}${prefix}  ${network}`;
}

/** Describes a decision without repeating the URL that was checked. */
export function scopeDecisionLine(decision: ScopeDecisionBody): string {
  if (!decision.allowed) {
    return `Denied: ${decision.reason}.`;
  }

  return decision.addresses.length === 0
    ? "Allowed."
    : `Allowed; checked addresses: ${decision.addresses.join(", ")}.`;
}

export function sessionLine(session: SessionBody): string {
  return `${session.id}  project ${session.projectId}`;
}

export function navigationLine(navigation: NavigationBody): string {
  const status =
    navigation.status === null
      ? "no response"
      : `status ${String(navigation.status)}`;
  const redirected = navigation.redirected ? ", after a redirect" : "";
  const blocked =
    navigation.blockedRequests === 0
      ? "no request blocked"
      : `${String(navigation.blockedRequests)} ${navigation.blockedRequests === 1 ? "request" : "requests"} outside the scope blocked${blockedFrom(navigation.blockedOrigins)}`;
  return `Loaded ${navigation.url} (${status}${redirected}); ${blocked}.`;
}

/**
 * The origins of blocked requests, after their count; requests without an
 * origin, such as WebSockets, are counted only.
 */
function blockedFrom(origins: readonly string[]): string {
  return origins.length === 0 ? "" : `; origins: ${origins.join(", ")}`;
}

/** A snapshot on one line: identifier, time, URL and completeness. */
export function snapshotLine(snapshot: SnapshotBody): string {
  return `${snapshot.id}  ${snapshot.capturedAt}  ${snapshot.url}  ${snapshot.complete ? "complete" : "partial"}`;
}

/**
 * A snapshot with its section, if one was the target, one line per evidence
 * record and its limitations.
 */
export function snapshotLines(snapshot: SnapshotBody): string[] {
  return [
    snapshotLine(snapshot),
    ...(snapshot.section === null
      ? []
      : [`  section: ${terminalText(snapshot.section)}`]),
    ...snapshot.evidence.map(
      (item) => `  ${item.id}  ${item.kind}  ${String(item.byteSize)} bytes`,
    ),
    ...(snapshot.limitations.length === 0
      ? []
      : [`  limitations: ${snapshot.limitations.join(", ")}`]),
  ];
}

/** One line per job: identifier, state and stage, target. */
export function jobLine(job: JobBody): string {
  const stage = job.stage === null ? "" : ` (${job.stage})`;
  return `${job.id}  ${job.state}${stage}  ${job.targetUrl}`;
}

/** A job and what it produced or why it failed. */
export function jobLines(job: JobBody): string[] {
  const lines = [
    jobLine(job),
    `  ${job.profile} profile: ${job.viewports.join(", ")}`,
    ...(job.section === null
      ? []
      : [`  section: ${terminalText(job.section)}`]),
  ];
  // One block for each viewport that was captured.
  for (const capture of job.result?.captures ?? []) {
    const status =
      capture.status === null
        ? "no response"
        : `status ${String(capture.status)}`;
    lines.push(
      `  ${capture.viewport}: loaded ${capture.url} (${status}); ${String(capture.blockedRequests)} requests outside the scope blocked${blockedFrom(capture.blockedOrigins)}`,
      `    snapshot ${capture.snapshotId}`,
      capture.blueprintId === null
        ? "    no blueprint derived"
        : `    blueprint ${capture.blueprintId}`,
    );
  }
  if (job.error !== null) {
    lines.push(`  error: ${job.error}`);
  }
  if (job.limitations.length > 0) {
    lines.push(`  limitations: ${job.limitations.join(", ")}`);
  }
  return lines;
}
