import { describe, expect, it } from "vitest";

import { blueprintLimits } from "./blueprint.js";
import {
  deriveLayout,
  type LaidOutElement,
  type LayoutSource,
  trackCount,
} from "./derive-layout.js";

/** A block box at the page's top left, inside no other. */
const laidOut = (
  name: string,
  values: Partial<LaidOutElement> = {},
): LaidOutElement => ({
  name,
  box: { x: 0, y: 0, width: 100, height: 20 },
  parent: -1,
  display: "block",
  position: "static",
  flexDirection: "row",
  flexWrap: "nowrap",
  gridTemplateColumns: "none",
  gridTemplateRows: "none",
  rowGap: "normal",
  columnGap: "normal",
  justifyContent: "normal",
  alignItems: "normal",
  marginTop: "0px",
  marginRight: "0px",
  marginBottom: "0px",
  marginLeft: "0px",
  paddingTop: "0px",
  paddingRight: "0px",
  paddingBottom: "0px",
  paddingLeft: "0px",
  ...values,
});

const derive = (
  elements: readonly LaidOutElement[],
  overrides: Partial<LayoutSource> = {},
) =>
  deriveLayout({
    elements,
    viewport: { width: 1280, height: 800 },
    pageSize: { width: 1280, height: 800 },
    css: [],
    htmlCase: true,
    clean: (raw) => raw.trim(),
    ...overrides,
  });

describe("deriveLayout page", () => {
  it("gives the page's size in whole pixels, rounded up, and whether its content is wider than the viewport", () => {
    expect(
      derive([], { pageSize: { width: 1280, height: 2400.2 } }).layout.page,
    ).toStrictEqual({ width: 1280, height: 2401, horizontalOverflow: false });
    expect(
      derive([], { pageSize: { width: 1280.5, height: 800 } }).layout.page,
    ).toStrictEqual({ width: 1281, height: 800, horizontalOverflow: true });
    expect(
      derive([], {
        viewport: { width: 390, height: 844 },
        pageSize: { width: 2000, height: 844 },
      }).layout.page.horizontalOverflow,
    ).toBe(true);
  });

  it("takes the viewport's size for a dimension the browser did not give", () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, 0, -5]) {
      expect(
        derive([], { pageSize: { width: value, height: value } }).layout.page,
      ).toStrictEqual({ width: 1280, height: 800, horizontalOverflow: false });
    }
    expect(
      derive([], { pageSize: { width: 1e12, height: 1 } }).layout.page.width,
    ).toBe(blueprintLimits.coordinate);
  });
});

describe("deriveLayout regions", () => {
  it("lists landmark elements and the first h1 in document order, with their boxes", () => {
    const { layout, truncated } = derive([
      laidOut("BODY", { box: { x: 0, y: 0, width: 1280, height: 3000 } }),
      laidOut("HEADER", {
        box: { x: 0, y: 0, width: 1280, height: 60.4 },
        display: "flex",
        position: "sticky",
      }),
      laidOut("NAV", { box: { x: 1191.09, y: 20.5, width: 64.9, height: 18 } }),
      laidOut("MAIN", { box: { x: 112, y: 60, width: 1056, height: 2000 } }),
      laidOut("H1", { box: { x: 160, y: 113.4, width: 960, height: 37 } }),
      laidOut("ARTICLE"),
      laidOut("SECTION", { display: "grid" }),
      laidOut("H1", { box: { x: 0, y: 900, width: 10, height: 10 } }),
      laidOut("ASIDE", { position: "fixed" }),
      laidOut("FORM", { display: "inline-block" }),
      laidOut("FOOTER"),
    ]);

    expect(layout.regions).toStrictEqual([
      {
        element: "header",
        box: { x: 0, y: 0, width: 1280, height: 60 },
        display: "flex",
        position: "sticky",
      },
      {
        element: "nav",
        box: { x: 1191, y: 21, width: 65, height: 18 },
        display: "block",
        position: "static",
      },
      {
        element: "main",
        box: { x: 112, y: 60, width: 1056, height: 2000 },
        display: "block",
        position: "static",
      },
      {
        element: "h1",
        box: { x: 160, y: 113, width: 960, height: 37 },
        display: "block",
        position: "static",
      },
      {
        element: "section",
        box: { x: 0, y: 0, width: 100, height: 20 },
        display: "grid",
        position: "static",
      },
      {
        element: "aside",
        box: { x: 0, y: 0, width: 100, height: 20 },
        display: "block",
        position: "fixed",
      },
      {
        element: "form",
        box: { x: 0, y: 0, width: 100, height: 20 },
        display: "inline-block",
        position: "static",
      },
      {
        element: "footer",
        box: { x: 0, y: 0, width: 100, height: 20 },
        display: "block",
        position: "static",
      },
    ]);
    expect(truncated).toBe(false);
  });

  it("takes lowercase names for HTML only in an XHTML document", () => {
    const elements = [laidOut("header"), laidOut("h1"), laidOut("H1")];

    expect(
      derive(elements).layout.regions.map((region) => region.element),
    ).toStrictEqual(["h1"]);
    expect(
      derive(elements, { htmlCase: false }).layout.regions.map(
        (region) => region.element,
      ),
    ).toStrictEqual(["header", "h1"]);
  });

  it("lists at most 30 regions and tells that the list was cut", () => {
    const sections = Array.from({ length: blueprintLimits.regions }, () =>
      laidOut("SECTION"),
    );

    expect(derive(sections).truncated).toBe(false);
    const cut = derive([...sections, laidOut("H1")]);
    expect(cut.layout.regions).toHaveLength(blueprintLimits.regions);
    expect(cut.truncated).toBe(true);
  });
});

describe("deriveLayout display and position", () => {
  it("counts rendered elements by display, and positioned ones by position", () => {
    const displays = [
      "block",
      "block",
      "inline",
      "inline-block",
      "flex",
      "inline-flex",
      "grid",
      "inline-grid",
      "table",
      "list-item",
      "table-cell",
      "flow-root",
    ];
    const positions = ["static", "relative", "absolute", "fixed", "sticky"];
    const { layout } = derive(
      displays.map((display, index) =>
        laidOut("DIV", {
          display,
          position: positions[index % positions.length] ?? "static",
        }),
      ),
    );

    expect(layout.display).toStrictEqual({
      block: 2,
      inline: 1,
      "inline-block": 1,
      flex: 1,
      "inline-flex": 1,
      grid: 1,
      "inline-grid": 1,
      table: 1,
      other: 3,
    });
    expect(layout.positioned).toStrictEqual({
      relative: 3,
      absolute: 2,
      fixed: 2,
      sticky: 2,
    });
  });
});

describe("deriveLayout containers", () => {
  it("lists flex and grid containers, largest first, then in document order", () => {
    const { layout } = derive([
      laidOut("BODY", { box: { x: 0, y: 0, width: 1280, height: 900 } }),
      laidOut("HEADER", {
        box: { x: 0, y: 0, width: 1280, height: 60 },
        parent: 0,
        display: "flex",
        flexDirection: "row",
        flexWrap: "nowrap",
        justifyContent: "space-between",
        alignItems: "center",
      }),
      laidOut("A", { parent: 1, display: "inline" }),
      laidOut("NAV", {
        box: { x: 1191, y: 21, width: 65, height: 18 },
        parent: 1,
        display: "flex",
        rowGap: "16px",
        columnGap: "16px",
      }),
      laidOut("A", { parent: 3, display: "inline" }),
      laidOut("A", { parent: 3, display: "inline" }),
      laidOut("UL", {
        box: { x: 0, y: 100, width: 65, height: 18 },
        parent: 0,
        display: "inline-flex",
        flexDirection: "column",
        flexWrap: "wrap",
      }),
      laidOut("SECTION", {
        box: { x: 160, y: 262, width: 960, height: 168 },
        parent: 0,
        display: "grid",
        gridTemplateColumns: "[full-start] 234px 234px 234px 234px [full-end]",
        gridTemplateRows: "80px 80px",
        rowGap: "8px",
        columnGap: "8px",
      }),
      ...Array.from({ length: 5 }, () => laidOut("DIV", { parent: 7 })),
      laidOut("MY-WIDGET", {
        box: { x: 0, y: 500, width: 10, height: 10 },
        parent: 0,
        display: "inline-grid",
        gridTemplateColumns: "none",
        gridTemplateRows: "none",
      }),
    ]);

    expect(layout.containers).toStrictEqual([
      {
        element: "section",
        box: { x: 160, y: 262, width: 960, height: 168 },
        display: "grid",
        direction: null,
        wrap: null,
        columns: 4,
        rows: 2,
        rowGap: "8px",
        columnGap: "8px",
        justifyContent: "normal",
        alignItems: "normal",
        children: 5,
      },
      {
        element: "header",
        box: { x: 0, y: 0, width: 1280, height: 60 },
        display: "flex",
        direction: "row",
        wrap: "nowrap",
        columns: null,
        rows: null,
        rowGap: "normal",
        columnGap: "normal",
        justifyContent: "space-between",
        alignItems: "center",
        children: 2,
      },
      {
        element: "nav",
        box: { x: 1191, y: 21, width: 65, height: 18 },
        display: "flex",
        direction: "row",
        wrap: "nowrap",
        columns: null,
        rows: null,
        rowGap: "16px",
        columnGap: "16px",
        justifyContent: "normal",
        alignItems: "normal",
        children: 2,
      },
      {
        element: "ul",
        box: { x: 0, y: 100, width: 65, height: 18 },
        display: "inline-flex",
        direction: "column",
        wrap: "wrap",
        columns: null,
        rows: null,
        rowGap: "normal",
        columnGap: "normal",
        justifyContent: "normal",
        alignItems: "normal",
        children: 0,
      },
      {
        element: "my-widget",
        box: { x: 0, y: 500, width: 10, height: 10 },
        display: "inline-grid",
        direction: null,
        wrap: null,
        columns: 0,
        rows: 0,
        rowGap: "normal",
        columnGap: "normal",
        justifyContent: "normal",
        alignItems: "normal",
        children: 0,
      },
    ]);
  });

  it("ranks containers by the area of the boxes it lists, in whole pixels", () => {
    // 10.4 × 10.4 covers more than 10.6 × 9.6, but is listed as 10 × 10,
    // smaller than 11 × 10.
    const { layout } = derive([
      laidOut("DIV", {
        display: "flex",
        box: { x: 0, y: 0, width: 10.4, height: 10.4 },
      }),
      laidOut("SECTION", {
        display: "grid",
        box: { x: 0, y: 0, width: 10.6, height: 9.6 },
      }),
    ]);

    expect(layout.containers.map((container) => container.box)).toStrictEqual([
      { x: 0, y: 0, width: 11, height: 10 },
      { x: 0, y: 0, width: 10, height: 10 },
    ]);
  });

  it("counts as a child only an element whose parent comes before it", () => {
    const { layout } = derive([
      laidOut("DIV", { display: "flex", parent: 0 }),
      laidOut("SPAN", { parent: 0 }),
      laidOut("SPAN", { parent: 5 }),
      laidOut("SPAN", { parent: -2 }),
      laidOut("SPAN", { parent: 0.5 }),
      laidOut("SPAN", { parent: Number.NaN }),
    ]);

    expect(layout.containers[0]?.children).toBe(1);
  });

  it("lists at most 20 containers and tells that the list was cut", () => {
    const containers = Array.from(
      { length: blueprintLimits.containers },
      (_, index) =>
        laidOut("DIV", {
          display: "flex",
          box: { x: 0, y: 0, width: index + 1, height: 1 },
        }),
    );

    expect(derive(containers).truncated).toBe(false);
    const cut = derive([
      laidOut("DIV", {
        display: "grid",
        box: { x: 0, y: 0, width: 0.4, height: 1 },
      }),
      ...containers,
    ]);
    expect(cut.truncated).toBe(true);
    expect(cut.layout.containers).toHaveLength(blueprintLimits.containers);
    expect(cut.layout.containers.map((entry) => entry.box.width)).toStrictEqual(
      Array.from({ length: 20 }, (_, index) => 20 - index),
    );
  });
});

describe("trackCount", () => {
  it.each([
    ["none", 0],
    ["", 0],
    ["100px", 1],
    ["  10px   20px  ", 2],
    ["[full-start] 114px 114px 114px [full-end]", 3],
    ["[a] 100px [b c] 200px [d]", 2],
    ["[a]100px[b]", 1],
    ["minmax(10px, 1fr) 2fr", 2],
    ["repeat(3, 1fr)", 1],
    // A subgrid resolves to a group of line names per line it spans.
    ["subgrid [a] [b]", 1],
    ["subgrid [] [] [] []", 3],
    ["SUBGRID [a]", 0],
    ["subgrid", 0],
    ["subgrid-x 10px", 2],
    ["masonry", 0],
    ["NONE", 0],
    ["fit-content(calc(1px + (2px))) auto", 2],
  ])("counts the tracks of %j as %i", (value, tracks) => {
    expect(trackCount(value)).toBe(tracks);
  });
});

describe("deriveLayout spacing", () => {
  it("counts each side of margins and paddings, and each gap of containers, leaving out what adds no space", () => {
    const { layout, truncated } = derive([
      laidOut("DIV", {
        marginTop: "16px",
        marginRight: "auto",
        marginBottom: "16px",
        marginLeft: "-8px",
        paddingTop: "8px",
        paddingRight: "24px",
        paddingBottom: "8px",
        paddingLeft: "24px",
        rowGap: "40px",
        columnGap: "40px",
      }),
      laidOut("DIV", {
        display: "flex",
        marginTop: "0",
        marginBottom: "32px",
        paddingTop: " ",
        rowGap: "12px",
        columnGap: "24px",
      }),
      laidOut("DIV", {
        display: "grid",
        rowGap: "normal",
        columnGap: "24px",
      }),
    ]);

    expect(layout.spacing).toStrictEqual({
      margin: [
        { value: "16px", uses: 2 },
        { value: "-8px", uses: 1 },
        { value: "32px", uses: 1 },
      ],
      padding: [
        { value: "24px", uses: 2 },
        { value: "8px", uses: 2 },
      ],
      gap: [
        { value: "24px", uses: 2 },
        { value: "12px", uses: 1 },
      ],
    });
    expect(truncated).toBe(false);
  });

  it("keeps the 12 most used values of each list and tells that one was cut", () => {
    const margins = Array.from(
      { length: blueprintLimits.spacingValues },
      (_, index) => laidOut("P", { marginTop: `${String(index + 1)}px` }),
    );

    expect(derive(margins).truncated).toBe(false);
    for (const extra of [
      laidOut("P", { marginTop: "99px" }),
      laidOut("P", { paddingTop: "99px" }),
      laidOut("P", { display: "flex", rowGap: "99px" }),
    ]) {
      const listed = derive([
        ...margins,
        ...margins.map((element) => ({
          ...element,
          paddingTop: element.marginTop,
          display: "grid",
          rowGap: element.marginTop,
        })),
        extra,
      ]);
      expect(listed.truncated).toBe(true);
    }
    // Each listed value is used twice; the one left out, once.
    const cut = derive([
      ...margins,
      ...margins,
      laidOut("P", { marginTop: "99px" }),
    ]);
    expect(cut.layout.spacing.margin).toHaveLength(
      blueprintLimits.spacingValues,
    );
    expect(cut.layout.spacing.margin.map((entry) => entry.value)).not.toContain(
      "99px",
    );
  });
});

describe("deriveLayout boxes and breakpoints", () => {
  it("writes boxes in whole pixels within their bound, whatever the browser reported", () => {
    const boxes = derive(
      [
        { x: -50.5, y: 10.5, width: 30.49, height: 0.4 },
        { x: -0.2, y: Number.NaN, width: -3, height: Number.POSITIVE_INFINITY },
        { x: 1e12, y: -1e12, width: 1e12, height: 1 },
      ].map((box) => laidOut("SECTION", { box })),
    ).layout.regions.map((region) => region.box);

    expect(boxes).toStrictEqual([
      { x: -50, y: 11, width: 30, height: 0 },
      { x: 0, y: 0, width: 0, height: 0 },
      {
        x: blueprintLimits.coordinate,
        y: -blueprintLimits.coordinate,
        width: blueprintLimits.coordinate,
        height: 1,
      },
    ]);
    expect(Object.is(boxes[1]?.x, -0)).toBe(false);
  });

  it("reads the breakpoints of the style sheets, when there are some", () => {
    expect(derive([]).layout.breakpoints).toStrictEqual([]);
    expect(derive([]).truncated).toBe(false);
    // Style sheets too large to read leave the breakpoints unknown.
    const unread = derive([], { css: undefined });
    expect(unread.layout.breakpoints).toStrictEqual([]);
    expect(unread.truncated).toBe(true);
    expect(
      derive([], { css: ["@media (min-width: 48em) { a { color: red } }"] })
        .layout.breakpoints,
    ).toStrictEqual([{ feature: "min-width", width: "48em", conditions: 1 }]);
    const many = Array.from(
      { length: blueprintLimits.breakpoints + 1 },
      (_, index) => `@media (max-width: ${String(index + 1)}px) {}`,
    ).join("");
    expect(derive([], { css: [many] }).truncated).toBe(true);
  });

  it("goes through every value taken from the page with the cleaner", () => {
    const seen = new Set<string>();
    derive(
      [
        laidOut("HEADER", { display: "flex" }),
        laidOut("SECTION", { display: "grid", parent: 0 }),
      ],
      {
        clean: (raw) => {
          seen.add(raw);
          return raw;
        },
      },
    );

    expect([...seen].toSorted()).toStrictEqual(
      [
        "flex",
        "grid",
        // Names are cleaned as captured, before they are lowercased.
        "HEADER",
        "normal",
        "nowrap",
        "0px",
        "row",
        "SECTION",
        "static",
      ].toSorted(),
    );
  });

  it("stays fast with the most elements a blueprint counts", () => {
    const elements = Array.from(
      { length: blueprintLimits.styledElements },
      (_, index) =>
        laidOut(index % 3 === 0 ? "SECTION" : "DIV", {
          parent: index - 1,
          display: index % 2 === 0 ? "flex" : "grid",
          marginTop: `${String(index % 50)}px`,
          gridTemplateColumns: "1px ".repeat(50),
        }),
    );
    const started = Date.now();

    const { layout } = derive(elements);
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(layout.containers).toHaveLength(blueprintLimits.containers);
  });
});
