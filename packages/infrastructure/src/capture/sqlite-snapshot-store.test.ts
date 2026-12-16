import {
  BlueprintId,
  blueprintLimits,
  type BlueprintV9,
  deriveBlueprint,
  type Evidence,
  EvidenceId,
  Project,
  ProjectId,
  ProjectName,
  ProjectNotFoundError,
  type Snapshot,
  SnapshotId,
} from "@velltric/core";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SqliteWorkspaceDatabase } from "../workspace/sqlite-workspace-database.js";
import { WhatwgUrlParser } from "../workspace/whatwg-url-parser.js";
import { StoredSnapshotIntegrityError } from "./capture-storage-errors.js";

const projectA = "01890000-0000-7000-8000-00000000000a";
const projectB = "01890000-0000-7000-8000-00000000000b";
const sha = (digit: string) => digit.repeat(64);
const id = (number: number) =>
  `01890000-0000-7000-a000-${String(number).padStart(12, "0")}`;

const handles: { close(): unknown }[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
});

function setup() {
  const database = SqliteWorkspaceDatabase.open(":memory:");
  handles.push(database);
  for (const project of [projectA, projectB]) {
    database.projects.add(
      Project.create({
        id: ProjectId.from(project),
        name: ProjectName.from("P"),
      }),
    );
  }
  return database;
}

function snapshot(number: number, project = projectA, at = number): Snapshot {
  return {
    id: SnapshotId.from(id(number)),
    projectId: ProjectId.from(project),
    url: "https://a.example/app",
    viewport: { width: 1280, height: 800 },
    section: null,
    capturedAt: new Date(Date.UTC(2026, 10, 29, 12, 0, at)).toISOString(),
    complete: number % 2 === 0,
    limitations:
      number % 2 === 0 ? [] : ["dom_too_large", "frames_not_captured"],
  };
}

function evidence(
  of: Snapshot,
  number: number,
  kind: Evidence["kind"],
): Evidence {
  const mediaTypes = {
    screenshot: "image/png",
    dom: "text/html; charset=utf-8",
    css: "text/css; charset=utf-8",
  } as const;
  return {
    id: EvidenceId.from(id(1000 + number)),
    snapshotId: of.id,
    projectId: of.projectId,
    kind,
    mediaType: mediaTypes[kind],
    byteSize: number,
    sha256: sha(String(number % 10)),
  };
}

/** A blueprint of `of`, with identifier number `number`. */
function blueprint(of: Snapshot, number: number): BlueprintV9 {
  return deriveBlueprint(
    {
      id: id(2000 + number),
      projectId: of.projectId.value,
      referenceId: null,
      url: of.url,
      viewport: of.viewport,
      pageSize: of.viewport,
      capturedAt: of.capturedAt,
      document: {
        kind: "element",
        name: "H1",
        attributes: [],
        children: [{ kind: "text", value: "Title" }],
      },
      styles: [],
      css: [
        { text: "@media (min-width: 768px) { h1 { color: red } }" },
        { text: ":root { --brand: #123456 }" },
      ],
      states: {
        targets: 0,
        focusable: 0,
        truncated: false,
        hover: { changed: [], revealed: [] },
        focus: { changed: [], revealed: [] },
      },
      running: { animations: [], truncated: false },
      network: {
        requests: [
          {
            url: of.url,
            type: "Document",
            outcome: "finished",
            status: 200,
            protocol: "h2",
            mimeType: "text/html",
            bytes: 1000,
            redirect: false,
          },
        ],
        truncated: false,
      },
      accessibility: [
        {
          role: "heading",
          name: "contents",
          level: 1,
          element: "H1",
          styled: -1,
        },
      ],
      limitations: of.limitations,
      snapshotId: of.id.value,
      evidence: [],
      producer: { name: "velltric", version: "0.0.0-test" },
      derivedAt: of.capturedAt,
    },
    new WhatwgUrlParser(),
  );
}

/** A blueprint's target as schema versions 1 to 6 wrote it, with no section. */
function pageTarget(target: object): object {
  return Object.fromEntries(
    Object.entries(target).filter(([key]) => key !== "section"),
  );
}

/** A blueprint of `of`, a snapshot of a section. */
function sectionBlueprint(of: Snapshot, number: number): BlueprintV9 {
  const page = blueprint(of, number);
  return {
    ...page,
    target: {
      ...page.target,
      section: {
        selector: of.section ?? "main",
        matches: 1,
        box: { x: 0, y: 0, width: 1280, height: 400 },
      },
    },
    coverage: {
      ...page.coverage,
      notCovered: [...page.coverage.notCovered, "outside_section"],
    },
  };
}

describe("SqliteSnapshotStore", () => {
  it("stores a snapshot with its evidence and reads both back", () => {
    const store = setup().snapshots;
    const first = snapshot(1);
    const items = [
      evidence(first, 1, "css"),
      evidence(first, 2, "screenshot"),
      evidence(first, 3, "dom"),
    ];

    store.addSnapshot(first, items);

    expect(store.findSnapshot(first.id)).toStrictEqual(first);
    expect(store.listEvidence(first.id).map((item) => item.kind)).toStrictEqual(
      ["screenshot", "dom", "css"],
    );
    expect(store.findEvidence(EvidenceId.from(id(1002)))).toStrictEqual(
      items[1],
    );
    expect(store.findSnapshot(SnapshotId.from(id(99)))).toBeUndefined();
    expect(store.findEvidence(EvidenceId.from(id(99)))).toBeUndefined();
  });

  it("lists a project's snapshots newest first, up to the limit, and no other project's", () => {
    const store = setup().snapshots;
    for (const number of [1, 3, 2]) store.addSnapshot(snapshot(number), []);
    store.addSnapshot(snapshot(4, projectB), []);

    expect(
      store
        .listSnapshots(ProjectId.from(projectA), 2)
        .map((item) => item.id.value),
    ).toStrictEqual([id(3), id(2)]);
    expect(store.listSnapshots(ProjectId.from(projectB), 10)).toHaveLength(1);
  });

  it("stores nothing when one evidence record fails", () => {
    const store = setup().snapshots;
    const first = snapshot(1);

    expect(() => {
      store.addSnapshot(first, [
        evidence(first, 1, "dom"),
        evidence(first, 2, "dom"),
      ]);
    }).toThrow();
    expect(store.findSnapshot(first.id)).toBeUndefined();
  });

  it("stores a blueprint with its snapshot and finds it by identifier, snapshot and project", () => {
    const store = setup().snapshots;
    const [first, second, third] = [snapshot(1), snapshot(2), snapshot(3)];
    store.addSnapshot(first, [], blueprint(first, 1));
    store.addSnapshot(third, [], blueprint(third, 3));
    store.addSnapshot(second, [], blueprint(second, 2));
    store.addSnapshot(snapshot(4), []);
    const other = snapshot(5, projectB);
    store.addSnapshot(other, [], blueprint(other, 5));

    expect(store.findBlueprint(BlueprintId.from(id(2001)))).toStrictEqual(
      blueprint(first, 1),
    );
    expect(store.findBlueprintOfSnapshot(second.id)?.id).toBe(id(2002));
    // Snapshot 4 is newer but has no blueprint.
    expect(store.findLatestBlueprint(ProjectId.from(projectA))?.id).toBe(
      id(2003),
    );
    expect(store.findLatestBlueprint(ProjectId.from(projectB))?.id).toBe(
      id(2005),
    );
    expect(store.findBlueprint(BlueprintId.from(id(99)))).toBeUndefined();
    expect(store.findBlueprintOfSnapshot(snapshot(4).id)).toBeUndefined();
  });

  it("stores the section of a snapshot, and finds the newest blueprint of the whole page only", () => {
    const store = setup().snapshots;
    const page = snapshot(1);
    const section = { ...snapshot(2), section: "#pricing > .card" };
    const sectionWithout = { ...snapshot(3), section: "main" };
    store.addSnapshot(page, [], blueprint(page, 1));
    store.addSnapshot(section, [], sectionBlueprint(section, 2));
    store.addSnapshot(sectionWithout, []);
    const project = ProjectId.from(projectA);

    expect(store.findSnapshot(section.id)).toStrictEqual(section);
    expect(store.findSnapshot(page.id)?.section).toBeNull();
    expect(
      store.listSnapshots(project, 10).map((item) => item.section),
    ).toStrictEqual(["main", "#pricing > .card", null]);
    expect(store.findLatestBlueprint(project)?.id).toBe(id(2001));
    expect(
      store.findLatestBlueprint(project, { width: 1280, height: 800 })?.id,
    ).toBe(id(2001));
    // A section's blueprint is read by its snapshot.
    expect(store.findBlueprintOfSnapshot(section.id)).toStrictEqual(
      sectionBlueprint(section, 2),
    );
  });

  it("finds no newest blueprint when only sections have one", () => {
    const store = setup().snapshots;
    const section = { ...snapshot(1), section: "main" };
    store.addSnapshot(section, [], sectionBlueprint(section, 1));
    const project = ProjectId.from(projectA);

    expect(store.findLatestBlueprint(project)).toBeUndefined();
    expect(
      store.findLatestBlueprint(project, { width: 1280, height: 800 }),
    ).toBeUndefined();
  });

  it("finds the newest blueprint at a viewport", () => {
    const store = setup().snapshots;
    const mobile = { ...snapshot(1), viewport: { width: 390, height: 844 } };
    const desktop = snapshot(2);
    const newerMobileWithout = {
      ...snapshot(3),
      viewport: { width: 390, height: 844 },
    };
    store.addSnapshot(mobile, [], blueprint(mobile, 1));
    store.addSnapshot(desktop, [], blueprint(desktop, 2));
    store.addSnapshot(newerMobileWithout, []);
    const project = ProjectId.from(projectA);

    expect(
      store.findLatestBlueprint(project, { width: 390, height: 844 })?.id,
    ).toBe(id(2001));
    expect(
      store.findLatestBlueprint(project, { width: 1280, height: 800 })?.id,
    ).toBe(id(2002));
    expect(
      store.findLatestBlueprint(project, { width: 768, height: 1024 }),
    ).toBeUndefined();
    // Width and height both count.
    expect(
      store.findLatestBlueprint(project, { width: 390, height: 800 }),
    ).toBeUndefined();
    expect(store.findLatestBlueprint(project)?.id).toBe(id(2002));
  });

  it("refuses a blueprint of another snapshot or project, or larger than its limit", () => {
    const store = setup().snapshots;
    const first = snapshot(1);
    const large = {
      ...blueprint(first, 1),
      target: {
        ...blueprint(first, 1).target,
        title: "x".repeat(blueprintLimits.contentBytes),
      },
    };

    expect(() => {
      store.addSnapshot(first, [], blueprint(snapshot(2), 2));
    }).toThrow(TypeError);
    expect(() => {
      store.addSnapshot(first, [], blueprint(snapshot(1, projectB), 1));
    }).toThrow(TypeError);
    expect(() => {
      store.addSnapshot(first, [], large);
    }).toThrow(RangeError);
    expect(store.findSnapshot(first.id)).toBeUndefined();
  });

  it("stores nothing when the blueprint fails", () => {
    const store = setup().snapshots;
    const [first, second] = [snapshot(1), snapshot(2)];
    store.addSnapshot(first, [], blueprint(first, 1));
    const reused = { ...blueprint(second, 2), id: id(2001) };

    expect(() => {
      store.addSnapshot(second, [evidence(second, 1, "dom")], reused);
    }).toThrow();
    expect(store.findSnapshot(second.id)).toBeUndefined();
    expect(store.listEvidence(second.id)).toStrictEqual([]);
  });

  it("deletes a snapshot with its evidence and blueprint, and returns the digests they referred to", () => {
    const store = setup().snapshots;
    const [first, second] = [snapshot(1), snapshot(2)];
    store.addSnapshot(
      first,
      [evidence(first, 1, "dom"), evidence(first, 2, "css")],
      blueprint(first, 1),
    );
    // Evidence 11 has the same digest as evidence 1.
    store.addSnapshot(second, [evidence(second, 11, "dom")]);

    expect(store.countSnapshots()).toBe(2);
    expect(store.deleteSnapshot(first.id)?.toSorted()).toStrictEqual([
      sha("1"),
      sha("2"),
    ]);
    expect(store.findSnapshot(first.id)).toBeUndefined();
    expect(store.listEvidence(first.id)).toStrictEqual([]);
    expect(store.findBlueprintOfSnapshot(first.id)).toBeUndefined();
    expect([...store.referencedDigests([sha("1"), sha("2")])]).toStrictEqual([
      sha("1"),
    ]);
    expect([...store.referencedDigests()]).toStrictEqual([sha("1")]);
    expect(store.countSnapshots()).toBe(1);
    expect(store.deleteSnapshot(first.id)).toBeUndefined();
  });

  it("refuses evidence of another snapshot or project, and a missing project", () => {
    const store = setup().snapshots;
    const first = snapshot(1);
    const other = snapshot(2, projectB);

    expect(() => {
      store.addSnapshot(first, [evidence(other, 1, "dom")]);
    }).toThrow(TypeError);
    expect(() => {
      store.addSnapshot(
        snapshot(5, "01890000-0000-7000-8000-00000000000f"),
        [],
      );
    }).toThrow(ProjectNotFoundError);
  });
});

describe("SqliteSnapshotStore on a file, with raw writes", () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "velltric-snapshots-"));
  });

  afterEach(() => {
    // This hook runs before the file's own, and Windows cannot remove a
    // database file that a connection still holds open.
    for (const handle of handles.splice(0)) handle.close();
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100,
    });
  });

  /** A database with project A and snapshot 2, and a raw connection to it. */
  function prepared() {
    const location = join(directory, "velltric.db");
    const database = SqliteWorkspaceDatabase.open(location);
    database.projects.add(
      Project.create({
        id: ProjectId.from(projectA),
        name: ProjectName.from("P"),
      }),
    );
    database.projects.add(
      Project.create({
        id: ProjectId.from(projectB),
        name: ProjectName.from("P"),
      }),
    );
    database.snapshots.addSnapshot(
      snapshot(2),
      [evidence(snapshot(2), 1, "dom")],
      blueprint(snapshot(2), 2),
    );
    database.close();
    const raw = new Database(location);
    handles.push(raw);
    raw.pragma("foreign_keys = ON");
    const reopen = () => {
      const opened = SqliteWorkspaceDatabase.open(location);
      handles.push(opened);
      return opened.snapshots;
    };
    return { raw, reopen };
  }

  it("refuses in the database limitations that are not JSON", () => {
    const { raw } = prepared();

    expect(() =>
      raw.exec("UPDATE snapshots SET limitations = '[corrupted'"),
    ).toThrow();
  });

  it("refuses in the database an evidence row naming another project", () => {
    const { raw } = prepared();

    expect(() =>
      raw
        .prepare(
          "INSERT INTO evidence (id, snapshot_id, project_id, kind, media_type, byte_size, sha256) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          id(1500),
          id(2),
          projectB,
          "css",
          "text/css; charset=utf-8",
          1,
          sha("1"),
        ),
    ).toThrow();
  });

  it.each([
    [
      "an invalid snapshot identifier",
      "UPDATE snapshots SET id = 'corrupted-id'",
    ],
    [
      "a capture time that is not ISO 8601",
      "UPDATE snapshots SET captured_at = 'yesterday'",
    ],
    [
      "an unknown limitation",
      `UPDATE snapshots SET limitations = '["corrupted"]'`,
    ],
    [
      "a repeated limitation",
      `UPDATE snapshots SET limitations = '["dom_too_large","dom_too_large"]'`,
    ],
    ["an empty URL", "UPDATE snapshots SET url = ''"],
    ["a blank section", "UPDATE snapshots SET section = ' '"],
    [
      "a section over 300 characters",
      "UPDATE snapshots SET section = printf('%.*c', 301, 'a')",
    ],
    [
      "a section with a control character",
      "UPDATE snapshots SET section = 'main' || char(10)",
    ],
  ])("reports %s instead of skipping it", (_description, statement) => {
    const { raw, reopen } = prepared();
    raw.pragma("foreign_keys = OFF");
    raw.exec(statement);
    const store = reopen();

    expect(() => store.listSnapshots(ProjectId.from(projectA), 10)).toThrow(
      StoredSnapshotIntegrityError,
    );
  });

  it.each([
    [
      "a media type that does not match its kind",
      "UPDATE evidence SET media_type = 'text/plain'",
    ],
    [
      "a digest that is not one",
      "UPDATE evidence SET sha256 = '" + "Z".repeat(64) + "'",
    ],
    [
      "an invalid evidence identifier",
      "UPDATE evidence SET id = 'corrupted-evidence'",
    ],
  ])(
    "reports evidence with %s, without echoing it",
    (_description, statement) => {
      const { raw, reopen } = prepared();
      raw.pragma("foreign_keys = OFF");
      raw.exec(statement);
      const store = reopen();

      let error: unknown;
      try {
        store.listEvidence(SnapshotId.from(id(2)));
      } catch (failure) {
        error = failure;
      }
      expect(error).toBeInstanceOf(StoredSnapshotIntegrityError);
      expect(String(error)).not.toContain("corrupted");
    },
  );

  it.each([
    [
      "content that is not JSON",
      "UPDATE blueprints SET content = '{corrupted'",
    ],
    [
      "content above 256 KiB",
      `UPDATE blueprints SET content = json_object('x', printf('%.*c', ${String(blueprintLimits.contentBytes)}, 'x'))`,
    ],
  ])("refuses in the database blueprint %s", (_description, statement) => {
    const { raw } = prepared();

    expect(() => raw.exec(statement)).toThrow();
  });

  it("reads a blueprint stored with schema version 1 as it was stored", () => {
    const { raw, reopen } = prepared();
    raw.exec(
      "UPDATE blueprints SET schema_version = 1, content = json_set(json_remove(content, '$.target.section', '$.motion', '$.network', '$.layout', '$.tokens', '$.accessibility', '$.components', '$.states'), '$.schemaVersion', 1)",
    );
    const store = reopen();

    const stored = store.findBlueprintOfSnapshot(SnapshotId.from(id(2)));
    const {
      layout,
      tokens,
      accessibility,
      components,
      states,
      motion,
      network,
      ...fields
    } = blueprint(snapshot(2), 2);
    expect(motion.transitions.elements).toBe(0);
    expect(components.found).toBe(0);
    expect(states?.targets).toBe(0);
    expect(layout.breakpoints).toHaveLength(1);
    expect(tokens.customProperties).toHaveLength(1);
    expect(accessibility?.roles.heading).toBe(1);
    expect(network?.requests).toBe(1);
    expect(stored).toStrictEqual({
      ...fields,
      target: pageTarget(fields.target),
      schemaVersion: 1,
    });
    expect(store.findLatestBlueprint(ProjectId.from(projectA))).toStrictEqual(
      stored,
    );
  });

  it("reads a blueprint stored with schema version 2 as it was stored", () => {
    const { raw, reopen } = prepared();
    raw.exec(
      "UPDATE blueprints SET schema_version = 2, content = json_set(json_remove(content, '$.target.section', '$.motion', '$.network', '$.tokens', '$.accessibility', '$.components', '$.states'), '$.schemaVersion', 2)",
    );
    const store = reopen();

    const stored = store.findBlueprintOfSnapshot(SnapshotId.from(id(2)));
    const {
      tokens,
      accessibility,
      components,
      states,
      motion,
      network,
      ...fields
    } = blueprint(snapshot(2), 2);
    expect(motion.transitions.elements).toBe(0);
    expect(components.found).toBe(0);
    expect(states?.targets).toBe(0);
    expect(tokens.customProperties).toHaveLength(1);
    expect(accessibility?.roles.heading).toBe(1);
    expect(network?.requests).toBe(1);
    expect(stored).toStrictEqual({
      ...fields,
      target: pageTarget(fields.target),
      schemaVersion: 2,
    });
  });

  it("reads a blueprint stored with schema version 3 as it was stored", () => {
    const { raw, reopen } = prepared();
    raw.exec(
      "UPDATE blueprints SET schema_version = 3, content = json_set(json_remove(content, '$.target.section', '$.motion', '$.network', '$.accessibility', '$.components', '$.states'), '$.schemaVersion', 3)",
    );
    const store = reopen();

    const stored = store.findBlueprintOfSnapshot(SnapshotId.from(id(2)));
    const { accessibility, components, states, motion, network, ...fields } =
      blueprint(snapshot(2), 2);
    expect(motion.transitions.elements).toBe(0);
    expect(components.found).toBe(0);
    expect(states?.targets).toBe(0);
    expect(accessibility?.headings.levels).toStrictEqual([1, 0, 0, 0, 0, 0]);
    expect(network?.requests).toBe(1);
    expect(stored).toStrictEqual({
      ...fields,
      target: pageTarget(fields.target),
      schemaVersion: 3,
    });
  });

  it("reads a blueprint stored with schema version 4 as it was stored", () => {
    const { raw, reopen } = prepared();
    raw.exec(
      "UPDATE blueprints SET schema_version = 4, content = json_set(json_remove(content, '$.target.section', '$.motion', '$.network', '$.components', '$.states'), '$.schemaVersion', 4)",
    );
    const store = reopen();

    const stored = store.findBlueprintOfSnapshot(SnapshotId.from(id(2)));
    const { components, states, motion, network, ...fields } = blueprint(
      snapshot(2),
      2,
    );
    expect(motion.transitions.elements).toBe(0);
    expect(components.found).toBe(0);
    expect(states?.targets).toBe(0);
    expect(fields.accessibility?.headings.levels).toStrictEqual([
      1, 0, 0, 0, 0, 0,
    ]);
    expect(network?.requests).toBe(1);
    expect(stored).toStrictEqual({
      ...fields,
      target: pageTarget(fields.target),
      schemaVersion: 4,
    });
  });

  it("reads a blueprint stored with schema version 5 as it was stored", () => {
    const { raw, reopen } = prepared();
    raw.exec(
      "UPDATE blueprints SET schema_version = 5, content = json_set(json_remove(content, '$.target.section', '$.motion', '$.network', '$.states'), '$.schemaVersion', 5)",
    );
    const store = reopen();

    const stored = store.findBlueprintOfSnapshot(SnapshotId.from(id(2)));
    const { states, motion, network, ...fields } = blueprint(snapshot(2), 2);
    expect(motion.transitions.elements).toBe(0);
    expect(states?.targets).toBe(0);
    expect(fields.components.found).toBe(0);
    expect(network?.requests).toBe(1);
    expect(stored).toStrictEqual({
      ...fields,
      target: pageTarget(fields.target),
      schemaVersion: 5,
    });
  });

  it("reads a blueprint stored with schema version 6 as it was stored", () => {
    const { raw, reopen } = prepared();
    raw.exec(
      "UPDATE blueprints SET schema_version = 6, content = json_set(json_remove(content, '$.target.section', '$.motion', '$.network'), '$.schemaVersion', 6)",
    );
    const store = reopen();

    const stored = store.findBlueprintOfSnapshot(SnapshotId.from(id(2)));
    const { motion, network, ...fields } = blueprint(snapshot(2), 2);
    expect(motion.transitions.elements).toBe(0);
    expect(fields.target.section).toBeNull();
    expect(network?.requests).toBe(1);
    expect(stored).toStrictEqual({
      ...fields,
      target: pageTarget(fields.target),
      schemaVersion: 6,
    });
    expect(store.findLatestBlueprint(ProjectId.from(projectA))).toStrictEqual(
      stored,
    );
  });

  it("reads a blueprint stored with schema version 7 as it was stored", () => {
    const { raw, reopen } = prepared();
    raw.exec(
      "UPDATE blueprints SET schema_version = 7, content = json_set(json_remove(content, '$.motion', '$.network'), '$.schemaVersion', 7)",
    );
    const store = reopen();

    const stored = store.findBlueprintOfSnapshot(SnapshotId.from(id(2)));
    const { motion, network, ...fields } = blueprint(snapshot(2), 2);
    expect(motion.running).not.toBeNull();
    expect(network?.requests).toBe(1);
    expect(stored).toStrictEqual({ ...fields, schemaVersion: 7 });
    expect(store.findLatestBlueprint(ProjectId.from(projectA))).toStrictEqual(
      stored,
    );
  });

  it("reads a blueprint stored with schema version 8 as it was stored", () => {
    const { raw, reopen } = prepared();
    raw.exec(
      "UPDATE blueprints SET schema_version = 8, content = json_set(json_remove(content, '$.network'), '$.schemaVersion', 8)",
    );
    const store = reopen();

    const stored = store.findBlueprintOfSnapshot(SnapshotId.from(id(2)));
    const { network, ...fields } = blueprint(snapshot(2), 2);
    expect(network?.requests).toBe(1);
    expect(stored).toStrictEqual({ ...fields, schemaVersion: 8 });
    expect(store.findLatestBlueprint(ProjectId.from(projectA))).toStrictEqual(
      stored,
    );
  });

  it("reads the snapshots stored before sections as of the whole page", () => {
    const { raw, reopen } = prepared();
    raw.exec("UPDATE snapshots SET section = NULL");
    const store = reopen();

    expect(store.findSnapshot(SnapshotId.from(id(2)))?.section).toBeNull();
  });

  it("refuses in the database a blueprint naming another project", () => {
    const { raw } = prepared();

    expect(() =>
      raw.exec(`UPDATE blueprints SET project_id = '${projectB}'`),
    ).toThrow();
  });

  it.each([
    [
      "content that is not a blueprint",
      `UPDATE blueprints SET content = '{"schemaVersion":2,"corrupted":true}'`,
    ],
    [
      "content whose heading level is out of range",
      "UPDATE blueprints SET content = json_set(content, '$.structure.headings[0].level', 7)",
    ],
    [
      "an identifier that differs from its content",
      `UPDATE blueprints SET id = '${id(2099)}'`,
    ],
    [
      "a derivation time that differs from its content",
      "UPDATE blueprints SET derived_at = '2020-01-01T00:00:00.000Z'",
    ],
    [
      "a schema version that differs from its content",
      "UPDATE blueprints SET schema_version = 1",
    ],
    [
      "content of schema version 1 holding a layout",
      "UPDATE blueprints SET schema_version = 1, content = json_set(json_remove(content, '$.tokens'), '$.schemaVersion', 1)",
    ],
    [
      "content of schema version 2 holding tokens",
      "UPDATE blueprints SET schema_version = 2, content = json_set(content, '$.schemaVersion', 2)",
    ],
    [
      "content of schema version 4 holding components",
      "UPDATE blueprints SET schema_version = 4, content = json_set(json_remove(content, '$.states'), '$.schemaVersion', 4)",
    ],
    [
      "content of schema version 5 holding states",
      "UPDATE blueprints SET schema_version = 5, content = json_set(content, '$.schemaVersion', 5)",
    ],
    [
      "content of schema version 7 holding motion",
      "UPDATE blueprints SET schema_version = 7, content = json_set(content, '$.schemaVersion', 7)",
    ],
    [
      "content of schema version 8 holding network",
      "UPDATE blueprints SET schema_version = 8, content = json_set(content, '$.schemaVersion', 8)",
    ],
    [
      "network out of its bounds",
      "UPDATE blueprints SET content = json_set(content, '$.network.requests', 5001)",
    ],
    [
      "motion out of its bounds",
      "UPDATE blueprints SET content = json_set(content, '$.motion.reducedMotion.rules', -1)",
    ],
    [
      "states out of their bounds",
      "UPDATE blueprints SET content = json_set(content, '$.states.targets', 501)",
    ],
    [
      "tokens out of their bounds",
      "UPDATE blueprints SET content = json_set(content, '$.tokens.customProperties[0].name', 'brand')",
    ],
    [
      "a layout out of its bounds",
      "UPDATE blueprints SET content = json_set(content, '$.layout.page.width', 0)",
    ],
    [
      "a kind that differs from its content",
      "UPDATE blueprints SET kind = 'corrupted'",
    ],
  ])(
    "reports a blueprint with %s, without echoing it",
    (_description, statement) => {
      const { raw, reopen } = prepared();
      raw.exec(statement);
      const store = reopen();

      for (const read of [
        () => store.findBlueprintOfSnapshot(SnapshotId.from(id(2))),
        () => store.findLatestBlueprint(ProjectId.from(projectA)),
      ]) {
        let error: unknown;
        try {
          read();
        } catch (failure) {
          error = failure;
        }
        expect(error).toBeInstanceOf(StoredSnapshotIntegrityError);
        expect(String(error)).not.toContain("corrupted");
      }
    },
  );
});
