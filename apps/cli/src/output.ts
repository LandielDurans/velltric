import type {
  HealthBody,
  ProjectBody,
  ReferenceBody,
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
