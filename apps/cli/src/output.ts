import type {
  HealthBody,
  ProjectBody,
  ReferenceBody,
  NavigationBody,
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

export function projectLine(project: ProjectBody): string {
  return `${project.id}  ${project.name}`;
}

export function referenceLine(reference: ReferenceBody): string {
  return `${reference.id}  ${reference.role}  ${reference.url}`;
}

export function statusLine(health: HealthBody, port: number): string {
  return `Velltric daemon is running: version ${health.version}, instance ${health.instanceId}, port ${String(port)}.`;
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
      : `${String(navigation.blockedRequests)} ${navigation.blockedRequests === 1 ? "request" : "requests"} outside the scope blocked`;
  return `Loaded ${navigation.url} (${status}${redirected}); ${blocked}.`;
}
