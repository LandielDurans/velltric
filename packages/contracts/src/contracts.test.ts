import { describe, expect, it } from "vitest";

import {
  serviceStatusBody,
  jobBody,
  jobListBody,
  scanRequest,
  captureRequest,
  addReferenceRequest,
  blueprintBody,
  blueprintQuery,
  eventsQuery,
  captureBody,
  evidenceBody,
  snapshotBody,
  snapshotListBody,
  checkScopeRequest,
  daemonAdminStateSchema,
  grantScopeRequest,
  scopeDecisionBody,
  scopeGrantBody,
  scopeGrantListBody,
  navigateRequest,
  navigationBody,
  sessionBody,
  sessionListBody,
  createProjectRequest,
  referenceBody,
  referenceListBody,
  daemonStateSchema,
  errorBody,
  healthBody,
  projectBody,
  projectListBody,
} from "./index.js";

const state = {
  schemaVersion: 1,
  instanceId: "01890000-0000-7000-8000-000000000001",
  pid: 4321,
  port: 43210,
  token: "token",
  startedAt: "2026-11-29T12:00:00.000Z",
  version: "0.0.0",
};

describe("HTTP API contract", () => {
  it("accepts the documented shapes", () => {
    expect(projectBody.safeParse({ id: "a", name: "b" }).success).toBe(true);
    expect(createProjectRequest.safeParse({ name: "b" }).success).toBe(true);
    expect(
      projectListBody.safeParse({ projects: [{ id: "a", name: "b" }] }).success,
    ).toBe(true);
    expect(
      healthBody.safeParse({ status: "ok", instanceId: "i", version: "v" })
        .success,
    ).toBe(true);
    expect(
      errorBody.safeParse({ error: { code: "c", message: "m" } }).success,
    ).toBe(true);
    expect(
      errorBody.safeParse({ error: { code: "c", message: "m", details: [1] } })
        .success,
    ).toBe(true);
  });

  it.each([
    [
      "a project with an extra field",
      projectBody,
      { id: "a", name: "b", x: 1 },
    ],
    ["a project without a name", projectBody, { id: "a" }],
    ["a create request with a number", createProjectRequest, { name: 1 }],
    [
      "a create request with an extra field",
      createProjectRequest,
      { name: "b", id: "a" },
    ],
    [
      "a health body with another status",
      healthBody,
      { status: "down", instanceId: "i", version: "v" },
    ],
    ["an error body without a code", errorBody, { error: { message: "m" } }],
    ["a list that is not an array", projectListBody, { projects: {} }],
  ])("rejects %s", (_description, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});

describe("reference contract", () => {
  const reference = {
    id: "r",
    projectId: "p",
    role: "primary",
    url: "https://a.example/",
  };

  it("accepts the documented shapes", () => {
    expect(referenceBody.safeParse(reference).success).toBe(true);
    expect(
      referenceListBody.safeParse({ references: [reference] }).success,
    ).toBe(true);
    expect(
      addReferenceRequest.safeParse({
        url: "https://a.example/",
        role: "complementary",
      }).success,
    ).toBe(true);
  });

  it.each([
    ["an unknown role", referenceBody, { ...reference, role: "secondary" }],
    ["an extra field", referenceBody, { ...reference, scope: "all" }],
    [
      "a request without a role",
      addReferenceRequest,
      { url: "https://a.example/" },
    ],
    [
      "a request with an extra field",
      addReferenceRequest,
      { url: "u", role: "primary", x: 1 },
    ],
  ])("rejects %s", (_description, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});

describe("daemon state contract", () => {
  it("accepts schema version 1", () => {
    expect(daemonStateSchema.safeParse(state).success).toBe(true);
  });

  it.each([
    ["another schema version", { ...state, schemaVersion: 2 }],
    ["an extra field", { ...state, extra: true }],
    ["a port out of range", { ...state, port: 70000 }],
    ["an empty token", { ...state, token: "" }],
    ["a start time that is not ISO 8601", { ...state, startedAt: "yesterday" }],
  ])("rejects %s", (_description, value) => {
    expect(daemonStateSchema.safeParse(value).success).toBe(false);
  });
});

describe("scope contract", () => {
  const grant = {
    id: "g",
    projectId: "p",
    origin: "https://a.example",
    pathPrefix: "/",
    allowPrivateNetwork: false,
  };

  it("accepts the documented shapes", () => {
    expect(scopeGrantBody.safeParse(grant).success).toBe(true);
    expect(scopeGrantListBody.safeParse({ grants: [grant] }).success).toBe(
      true,
    );
    expect(grantScopeRequest.safeParse({ origin: "o" }).success).toBe(true);
    expect(
      grantScopeRequest.safeParse({
        origin: "o",
        pathPrefix: "/a",
        allowPrivateNetwork: true,
      }).success,
    ).toBe(true);
    expect(checkScopeRequest.safeParse({ url: "u" }).success).toBe(true);
    expect(
      scopeDecisionBody.safeParse({
        allowed: true,
        reason: "granted",
        addresses: ["93.184.216.34"],
      }).success,
    ).toBe(true);
    expect(
      scopeDecisionBody.safeParse({
        allowed: false,
        reason: "no_matching_grant",
      }).success,
    ).toBe(true);
  });

  it.each([
    ["a grant with an extra field", scopeGrantBody, { ...grant, x: 1 }],
    [
      "a grant with a textual flag",
      scopeGrantBody,
      { ...grant, allowPrivateNetwork: "true" },
    ],
    ["a grant request without an origin", grantScopeRequest, {}],
    [
      "a grant request with a textual flag",
      grantScopeRequest,
      { origin: "o", allowPrivateNetwork: "yes" },
    ],
    [
      "a grant request with an extra field",
      grantScopeRequest,
      { origin: "o", wildcard: true },
    ],
    [
      "a check request with an extra field",
      checkScopeRequest,
      { url: "u", x: 1 },
    ],
    [
      "an allowed decision with a denial reason",
      scopeDecisionBody,
      { allowed: true, reason: "no_matching_grant", addresses: [] },
    ],
    [
      "an allowed decision without addresses",
      scopeDecisionBody,
      { allowed: true, reason: "granted" },
    ],
    [
      "a denied decision with the granted reason",
      scopeDecisionBody,
      { allowed: false, reason: "granted" },
    ],
    [
      "a denied decision with addresses",
      scopeDecisionBody,
      { allowed: false, reason: "invalid_url", addresses: [] },
    ],
    [
      "an unknown reason",
      scopeDecisionBody,
      { allowed: false, reason: "maybe" },
    ],
  ])("rejects %s", (_description, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});

describe("daemon admin state contract", () => {
  const admin = { schemaVersion: 1, instanceId: "i", adminToken: "t" };

  it("accepts schema version 1", () => {
    expect(daemonAdminStateSchema.safeParse(admin).success).toBe(true);
  });

  it.each([
    ["another schema version", { ...admin, schemaVersion: 2 }],
    ["an empty token", { ...admin, adminToken: "" }],
    ["an extra field", { ...admin, token: "t" }],
  ])("rejects %s", (_description, value) => {
    expect(daemonAdminStateSchema.safeParse(value).success).toBe(false);
  });
});

describe("session contract", () => {
  const session = { id: "s", projectId: "p", state: "open" };
  const navigation = {
    url: "https://a.example/app",
    status: 200,
    redirected: false,
    blockedRequests: 2,
    blockedOrigins: [
      "https://fonts.example",
      "http://127.0.0.1:8080",
      "https://[redacted].tracker.example",
    ],
  };

  it("accepts the documented shapes", () => {
    expect(sessionBody.safeParse(session).success).toBe(true);
    expect(sessionListBody.safeParse({ sessions: [session] }).success).toBe(
      true,
    );
    expect(navigateRequest.safeParse({ url: "u" }).success).toBe(true);
    expect(navigationBody.safeParse(navigation).success).toBe(true);
    expect(
      navigationBody.safeParse({ ...navigation, status: null }).success,
    ).toBe(true);
  });

  it.each([
    ["a closed session", sessionBody, { ...session, state: "closed" }],
    ["a session with an extra field", sessionBody, { ...session, pid: 1 }],
    [
      "a navigate request with an extra field",
      navigateRequest,
      { url: "u", wait: 1 },
    ],
    [
      "a navigation with page content",
      navigationBody,
      { ...navigation, title: "t" },
    ],
    [
      "a negative count",
      navigationBody,
      { ...navigation, blockedRequests: -1 },
    ],
    ["a fractional status", navigationBody, { ...navigation, status: 200.5 }],
    [
      "a blocked origin with a path",
      navigationBody,
      { ...navigation, blockedOrigins: ["https://a.example/p"] },
    ],
    [
      "a blocked origin with a query",
      navigationBody,
      { ...navigation, blockedOrigins: ["https://a.example?token=x"] },
    ],
    [
      "a blocked origin of another scheme",
      navigationBody,
      { ...navigation, blockedOrigins: ["data:text/html,x"] },
    ],
    [
      "more than ten blocked origins",
      navigationBody,
      {
        ...navigation,
        blockedOrigins: Array.from(
          { length: 11 },
          (_, index) => `https://a${String(index)}.example`,
        ),
      },
    ],
    [
      "navigation without blocked origins",
      navigationBody,
      {
        url: navigation.url,
        status: navigation.status,
        redirected: navigation.redirected,
        blockedRequests: navigation.blockedRequests,
      },
    ],
  ])("rejects %s", (_description, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});

describe("snapshot contract", () => {
  const evidence = {
    id: "e",
    snapshotId: "s",
    projectId: "p",
    kind: "dom",
    mediaType: "text/html; charset=utf-8",
    byteSize: 10,
    sha256: "a".repeat(64),
  };
  const snapshot = {
    id: "s",
    projectId: "p",
    url: "https://a.example/app",
    viewport: { width: 1280, height: 800 },
    section: null,
    capturedAt: "2026-11-29T12:00:00.000Z",
    complete: true,
    limitations: ["frames_not_captured"],
    evidence: [evidence],
  };

  it("accepts the documented shapes", () => {
    expect(evidenceBody.safeParse(evidence).success).toBe(true);
    expect(snapshotBody.safeParse(snapshot).success).toBe(true);
    expect(
      snapshotBody.safeParse({ ...snapshot, section: "#pricing > .card" })
        .success,
    ).toBe(true);
    expect(
      snapshotBody.safeParse({ ...snapshot, section: "a".repeat(301) }).success,
    ).toBe(false);
    expect(
      snapshotBody.safeParse({ ...snapshot, section: undefined }).success,
    ).toBe(false);
    expect(snapshotListBody.safeParse({ snapshots: [snapshot] }).success).toBe(
      true,
    );
  });

  it.each([
    ["evidence of another kind", evidenceBody, { ...evidence, kind: "html" }],
    [
      "a digest in uppercase",
      evidenceBody,
      { ...evidence, sha256: "A".repeat(64) },
    ],
    ["a short digest", evidenceBody, { ...evidence, sha256: "a".repeat(63) }],
    ["evidence with content", evidenceBody, { ...evidence, content: "<p>" }],
    [
      "an unknown limitation",
      snapshotBody,
      { ...snapshot, limitations: ["maybe"] },
    ],
    [
      "a time that is not ISO 8601",
      snapshotBody,
      { ...snapshot, capturedAt: "today" },
    ],
    [
      "a zero viewport",
      snapshotBody,
      { ...snapshot, viewport: { width: 0, height: 800 } },
    ],
  ])("rejects %s", (_description, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});

describe("blueprint contract", () => {
  const zero = (keys: string[]) =>
    Object.fromEntries(keys.map((key) => [key, 0]));
  const values = {
    color: "rgb(0, 0, 0)",
    backgroundColor: "rgb(255, 255, 255)",
    borderColor: "rgb(0, 0, 0)",
    fontFamily: "serif",
    fontSize: "16px",
    fontWeight: "400",
    lineHeight: "normal",
  };
  const blueprint = {
    schemaVersion: 1,
    kind: "reference",
    id: "b",
    projectId: "p",
    referenceId: null,
    revision: 1,
    target: {
      url: "https://a.example/app",
      title: "App",
      language: "en",
      viewport: { width: 1280, height: 800 },
      capturedAt: "2026-11-30T12:00:00.000Z",
      state: "default",
    },
    structure: {
      headings: [{ level: 1, text: "App" }],
      landmarks: {
        elements: zero([
          "header",
          "nav",
          "main",
          "aside",
          "footer",
          "form",
          "section",
          "article",
        ]),
        roles: zero([
          "banner",
          "navigation",
          "main",
          "complementary",
          "contentinfo",
          "form",
          "region",
          "search",
        ]),
      },
      links: {
        total: 1,
        sameOrigin: 1,
        otherOrigin: 0,
        nonHttp: 0,
        sameOriginPaths: ["/app"],
      },
      images: { total: 0, withoutAlt: 0 },
      forms: {
        total: 0,
        fields: zero([
          "text",
          "search",
          "email",
          "url",
          "tel",
          "password",
          "number",
          "range",
          "date",
          "datetime-local",
          "month",
          "week",
          "time",
          "color",
          "checkbox",
          "radio",
          "file",
          "hidden",
          "select",
          "textarea",
        ]),
        buttons: 0,
      },
    },
    style: {
      colors: [{ value: "rgb(0, 0, 0)", elements: 2 }],
      fontFamilies: [{ value: "serif", elements: 2 }],
      fontSizes: [{ value: "16px", elements: 2 }],
      fontWeights: [{ value: "400", elements: 2 }],
      samples: [{ element: "body", ...values }],
    },
    coverage: {
      pages: 1,
      viewports: [{ width: 1280, height: 800 }],
      states: ["default"],
      notCovered: ["other_pages", "interactions"],
    },
    limitations: ["blueprint_not_derived", "links_truncated"],
    provenance: {
      snapshotId: "s",
      evidence: [{ id: "e", kind: "dom", sha256: "a".repeat(64) }],
      producer: { name: "velltric", version: "0.1.0" },
      derivedAt: "2026-11-30T12:00:01.000Z",
    },
  };
  const box = { x: 0, y: -40, width: 1280, height: 60 };
  const flex = {
    element: "header",
    box,
    display: "flex",
    direction: "row",
    wrap: "nowrap",
    columns: null,
    rows: null,
    rowGap: "normal",
    columnGap: "16px",
    justifyContent: "space-between",
    alignItems: "center",
    children: 2,
  };
  const grid = {
    ...flex,
    element: "section",
    display: "grid",
    direction: null,
    wrap: null,
    columns: 4,
    rows: 2,
  };
  const layout = {
    page: { width: 1280, height: 2400, horizontalOverflow: false },
    regions: [
      { element: "header", box, display: "flex", position: "sticky" },
      { element: "h1", box, display: "block", position: "static" },
    ],
    display: {
      ...zero([
        "inline",
        "inline-block",
        "inline-flex",
        "grid",
        "inline-grid",
        "table",
        "other",
      ]),
      block: 10,
      flex: 1,
    },
    positioned: { ...zero(["relative", "absolute", "fixed"]), sticky: 1 },
    containers: [grid, flex],
    spacing: {
      margin: [{ value: "24px", uses: 2 }],
      padding: [{ value: "16px", uses: 4 }],
      gap: [{ value: "16px", uses: 1 }],
    },
    breakpoints: [
      { feature: "max-width", width: "47.99em", conditions: 1 },
      { feature: "min-width", width: "768px", conditions: 2 },
    ],
  };
  const version2 = {
    ...blueprint,
    schemaVersion: 2,
    layout,
    limitations: ["links_truncated", "layout_truncated"],
  };
  const laidOut = (change: Record<string, unknown>) => ({
    ...version2,
    layout: { ...layout, ...change },
  });
  const textStyle = {
    fontFamily: "Inter, sans-serif",
    fontSize: "16px",
    fontWeight: "400",
    lineHeight: "24px",
    letterSpacing: "normal",
    elements: 9,
    usedBy: ["body", "p"],
  };
  const tokens = {
    colors: {
      text: [{ value: "#111827", elements: 9 }],
      background: [{ value: "oklch(0.5 0.1 200)", elements: 1 }],
      border: [],
    },
    typography: [textStyle],
    spacing: [
      { value: "8px", uses: 2 },
      { value: "16px", uses: 8 },
    ],
    radii: [{ value: "8px 8px 0px 0px", elements: 1 }],
    borderWidths: [{ value: "1px", uses: 4 }],
    shadows: [{ value: "rgba(0, 0, 0, 0.05) 0px 1px 2px 0px", elements: 1 }],
    customProperties: [{ name: "--color-brand", value: "#2563eb" }],
  };
  const version3 = {
    ...version2,
    schemaVersion: 3,
    tokens,
    limitations: ["layout_truncated", "tokens_truncated"],
  };
  const tokenized = (change: Record<string, unknown>) => ({
    ...version3,
    tokens: { ...tokens, ...change },
  });
  const formControls = [
    "textbox",
    "searchbox",
    "checkbox",
    "radio",
    "combobox",
    "listbox",
    "slider",
    "spinbutton",
    "switch",
  ];
  const namedRoles = [
    "link",
    "button",
    "image",
    ...formControls,
    "dialog",
    "tab",
  ];
  const widgetRoles = ["link", "button", ...formControls, "tab", "menuitem"];
  const smallBox = { x: 4, y: 8, width: 16, height: 16 };
  const contrastExample = {
    element: "p",
    box: smallBox,
    color: "#aaaaaa",
    background: "#ffffff",
    ratio: 2.32,
    fontSize: "16px",
    fontWeight: "400",
    large: false,
  };
  const accessibility = {
    roles: {
      ...zero([
        "banner",
        "navigation",
        "complementary",
        "contentinfo",
        "form",
        "region",
        "search",
        "heading",
        "link",
        "button",
        "image",
        ...formControls,
        "dialog",
        "list",
        "table",
        "tablist",
        "tab",
        "menu",
        "menuitem",
      ]),
      main: 1,
    },
    genericWidgets: { ...zero(widgetRoles), button: 1 },
    names: {
      named: zero(namedRoles),
      unnamed: { ...zero(namedRoles), link: 1 },
      sources: zero([
        "contents",
        "attribute",
        "related_element",
        "placeholder",
        "other",
      ]),
      examples: [
        { role: "link", element: "a", box: null },
        { role: "image", element: "img", box: smallBox },
      ],
    },
    headings: { levels: [1, 0, 1, 0, 0, 0], skipped: 1 },
    contrast: {
      checked: 3,
      unknown: 1,
      below: { normal: 1, large: 0 },
      examples: [contrastExample],
    },
    targets: {
      small: { ...zero(widgetRoles), button: 1 },
      examples: [{ role: "button", element: "button", box: smallBox }],
    },
  };
  const version4 = {
    ...version3,
    schemaVersion: 4,
    accessibility,
    limitations: ["tokens_truncated", "accessibility_truncated"],
  };
  const accessible = (change: Record<string, unknown>) => ({
    ...version4,
    accessibility: { ...accessibility, ...change },
  });
  const many = (length: number, item: (index: number) => unknown) =>
    Array.from({ length }, (_, index) => item(index));
  const card = {
    id: "component-1",
    element: "article",
    role: null,
    outline: "article > (img, h3, p+)",
    classes: ["card", "card_wide", "Card-2"],
    instances: 6,
    elements: { min: 4, max: 6 },
    parents: { total: 2, grid: 1, flex: 0, other: 1 },
    width: { min: 200, max: 200 },
    height: { min: 150, max: 180 },
    boxes: many(5, (index) => ({
      x: index * 210,
      y: 50,
      width: 200,
      height: 150,
    })),
    styles: {
      backgroundColor: "#fafafa",
      color: null,
      fontSize: "16px",
      fontWeight: "400",
      padding: "8px 16px",
      borderWidth: "1px",
      borderRadius: "8px",
      boxShadow: "none",
    },
  };
  const version5 = {
    ...version4,
    schemaVersion: 5,
    components: { found: 21, items: [card] },
    limitations: ["accessibility_truncated", "components_truncated"],
  };
  const componentOf = (change: Record<string, unknown>) => ({
    ...version5,
    components: { found: 1, items: [{ ...card, ...change }] },
  });
  const linkGroup = {
    element: "a",
    role: "link",
    component: null,
    elements: 2,
    boxes: many(2, (index) => ({ x: index * 40, y: 8, width: 30, height: 17 })),
    changes: [
      { property: "color", from: "#0000ee", to: "#000099" },
      { property: "text-decoration-line", from: "none", to: "underline" },
    ],
  };
  const hover = {
    changed: 3,
    groups: [
      linkGroup,
      {
        ...linkGroup,
        element: "article",
        role: null,
        component: "component-1",
        elements: 1,
        boxes: [card.boxes[0]],
        changes: [
          {
            property: "box-shadow",
            from: "none",
            to: "rgb(0, 0, 0) 0px 4px 8px 0px",
          },
        ],
      },
    ],
    revealed: { elements: 1, boxes: [card.boxes[0]] },
  };
  const states = {
    targets: 3,
    focusable: 2,
    hover,
    focus: { changed: 0, groups: [], revealed: { elements: 0, boxes: [] } },
  };
  const version6 = {
    ...version5,
    schemaVersion: 6,
    states,
    limitations: ["components_truncated", "states_truncated"],
  };
  const version7 = {
    ...version6,
    schemaVersion: 7,
    target: { ...version6.target, section: null },
  };
  const transitionGroup = {
    element: "button",
    component: "component-1",
    elements: 2,
    boxes: [card.boxes[0], card.boxes[0]],
    transitions: [
      {
        property: "background-color",
        duration: 200,
        delay: 0,
        easing: "ease-out",
      },
      { property: "transform", duration: 150, delay: -50, easing: "linear" },
    ],
  };
  const cssAnimation = {
    name: "spin",
    duration: 1000,
    delay: 0,
    easing: "linear",
    iterations: null,
    direction: "normal",
    fillMode: "none",
    playState: "running",
    declared: true,
  };
  const animationGroup = {
    element: "div",
    component: null,
    elements: 1,
    boxes: [card.boxes[0]],
    animations: [
      cssAnimation,
      { ...cssAnimation, name: "fade", iterations: 2.5, declared: false },
    ],
  };
  const webGroup = {
    element: "p",
    component: null,
    elements: 1,
    boxes: [card.boxes[0]],
    timing: {
      duration: 800,
      delay: 0,
      easing: "ease-in",
      iterations: 3,
      direction: "alternate",
      fillMode: "auto",
      playState: "finished",
    },
  };
  const keyframes = {
    name: "spin",
    steps: [
      {
        offsets: [0],
        declarations: [{ property: "transform", value: "rotate(0)" }],
      },
      { offsets: [50, 100], declarations: [] },
    ],
  };
  const motion = {
    transitions: { elements: 3, groups: [transitionGroup] },
    animations: { elements: 1, groups: [animationGroup] },
    keyframes: [keyframes],
    running: {
      cssAnimations: 1,
      cssTransitions: 0,
      webAnimations: 2,
      groups: [webGroup],
    },
    durations: [{ milliseconds: 200, elements: 2 }],
    easings: [{ value: "ease-out", elements: 2 }],
    reducedMotion: { rules: 1 },
  };
  const version8 = {
    ...version7,
    schemaVersion: 8,
    motion,
    limitations: ["states_truncated", "motion_truncated"],
  };
  const moving = (change: Record<string, unknown>) => ({
    ...version8,
    motion: { ...motion, ...change },
  });
  const none = { requests: 0, refused: 0, bytes: 0 };
  const network = {
    requests: 4,
    bytes: 3100,
    inline: 1,
    redirects: 1,
    types: {
      document: { requests: 1, refused: 0, bytes: 2000 },
      stylesheet: none,
      script: { requests: 2, refused: 1, bytes: 1100 },
      image: { requests: 1, refused: 0, bytes: 0 },
      font: none,
      media: none,
      fetch: none,
      xhr: none,
      websocket: none,
      other: none,
    },
    statuses: {
      "2xx": 1,
      "3xx": 1,
      "4xx": 0,
      "5xx": 0,
      other: 0,
      failed: 0,
      refused: 1,
      pending: 1,
    },
    protocols: { "http/1.1": 0, h2: 2, h3: 0, other: 0 },
    origins: [
      {
        origin: "https://app.example",
        firstParty: true,
        requests: 2,
        bytes: 2000,
      },
      {
        origin: "https://cdn.example:8443",
        firstParty: false,
        requests: 1,
        bytes: 1100,
      },
    ],
    largest: [
      {
        type: "document",
        origin: "https://app.example",
        path: "/",
        mimeType: "text/html",
        status: 200,
        bytes: 2000,
      },
      {
        type: "script",
        origin: "https://cdn.example:8443",
        path: "/lib.js",
        mimeType: "",
        status: 301,
        bytes: 1100,
      },
    ],
  };
  const version9 = {
    ...version8,
    schemaVersion: 9,
    network,
    limitations: ["motion_truncated", "network_truncated"],
  };
  const networked = (change: Record<string, unknown>) => ({
    ...version9,
    network: { ...network, ...change },
  });
  const origin = (change: Record<string, unknown>) =>
    networked({ origins: [{ ...network.origins[0], ...change }] });
  const resource = (change: Record<string, unknown>) =>
    networked({ largest: [{ ...network.largest[0], ...change }] });
  const sectionOf = (section: Record<string, unknown>) => ({
    ...version7,
    target: { ...version7.target, section },
    coverage: {
      ...version7.coverage,
      notCovered: [...version7.coverage.notCovered, "outside_section"],
    },
  });
  const section = {
    selector: "#pricing > .card",
    matches: 2,
    box: { x: 0, y: 900, width: 1280, height: 400 },
  };
  const groupOf = (change: Record<string, unknown>) => ({
    ...version6,
    states: {
      ...states,
      hover: { ...hover, groups: [{ ...linkGroup, ...change }] },
    },
  });

  it("accepts the documented shapes", () => {
    expect(blueprintBody.safeParse(blueprint).success).toBe(true);
    expect(blueprintBody.safeParse(version2).success).toBe(true);
    expect(blueprintBody.parse(version2)).toStrictEqual(version2);
    expect(blueprintBody.parse(version3)).toStrictEqual(version3);
    expect(blueprintBody.parse(version4)).toStrictEqual(version4);
    expect(blueprintBody.parse(version5)).toStrictEqual(version5);
    expect(blueprintBody.parse(version6)).toStrictEqual(version6);
    expect(blueprintBody.parse(version7)).toStrictEqual(version7);
    expect(blueprintBody.parse(version8)).toStrictEqual(version8);
    expect(blueprintBody.parse(version9)).toStrictEqual(version9);
    expect(
      blueprintBody.safeParse({
        ...version9,
        network: null,
        limitations: ["network_not_captured"],
      }).success,
    ).toBe(true);
    expect(
      blueprintBody.safeParse({
        ...sectionOf(section),
        schemaVersion: 8,
        motion,
      }).success,
    ).toBe(true);
    expect(
      blueprintBody.safeParse({
        ...moving({
          running: null,
          keyframes: null,
          reducedMotion: null,
          animations: {
            elements: 1,
            groups: [
              {
                ...animationGroup,
                animations: [{ ...cssAnimation, declared: null }],
              },
            ],
          },
        }),
        limitations: ["running_animations_not_captured"],
      }).success,
    ).toBe(true);
    expect(
      blueprintBody.safeParse(
        moving({
          transitions: {
            elements: 30,
            groups: many(30, () => ({
              ...transitionGroup,
              elements: 1,
              boxes: [card.boxes[0]],
              transitions: many(20, () => transitionGroup.transitions[0]),
            })),
          },
          keyframes: many(30, (index) => ({
            name: `k${String(index)}`,
            steps: many(10, () => ({
              offsets: many(10, () => 100),
              declarations: many(20, () => ({
                property: "a",
                value: "x".repeat(200),
              })),
            })),
          })),
          running: {
            cssAnimations: 1_000,
            cssTransitions: 999,
            webAnimations: 1,
            groups: [webGroup],
          },
          durations: many(10, (index) => ({
            milliseconds: 1_000_000_000 - index,
            elements: 1,
          })),
        }),
      ).success,
    ).toBe(true);
    expect(blueprintBody.parse(sectionOf(section))).toStrictEqual(
      sectionOf(section),
    );
    expect(
      blueprintBody.safeParse(
        sectionOf({ ...section, selector: "a".repeat(300) }),
      ).success,
    ).toBe(true);
    expect(
      blueprintBody.safeParse({
        ...version6,
        states: null,
        limitations: ["states_not_captured"],
      }).success,
    ).toBe(true);
    expect(
      blueprintBody.safeParse({
        ...version6,
        states: {
          ...states,
          targets: 500,
          hover: {
            changed: 30,
            groups: many(30, () => ({
              ...linkGroup,
              elements: 1,
              boxes: [card.boxes[0]],
            })),
            revealed: { elements: 9, boxes: card.boxes },
          },
        },
      }).success,
    ).toBe(true);
    expect(
      blueprintBody.safeParse({
        ...version5,
        accessibility: null,
        components: { found: 0, items: [] },
        limitations: [],
      }).success,
    ).toBe(true);
    expect(
      blueprintBody.safeParse({
        ...version5,
        components: {
          found: 20,
          items: many(20, (index) => ({
            ...card,
            id: `component-${String(index + 1)}`,
            role: "region",
            outline: "x".repeat(200),
            classes: ["a", "b12", `c${"d".repeat(31)}`],
            instances: 3,
            elements: { min: 2, max: 2 },
            boxes: many(3, () => card.boxes[0]),
          })),
        },
      }).success,
    ).toBe(true);
    expect(
      blueprintBody.safeParse({
        ...version4,
        accessibility: null,
        limitations: ["accessibility_not_captured"],
      }).success,
    ).toBe(true);
    expect(
      blueprintBody.safeParse(
        accessible({
          names: {
            ...accessibility.names,
            examples: many(20, () => accessibility.names.examples[0]),
          },
          contrast: {
            ...accessibility.contrast,
            examples: [1, 21, 4.49, 2.07].map((ratio) => ({
              ...contrastExample,
              ratio,
            })),
          },
          targets: {
            ...accessibility.targets,
            examples: many(20, () => accessibility.targets.examples[0]),
          },
        }),
      ).success,
    ).toBe(true);
    expect(
      blueprintBody.safeParse(
        tokenized({
          colors: {
            text: many(16, () => tokens.colors.text[0]),
            background: many(16, () => tokens.colors.text[0]),
            border: many(16, () => tokens.colors.text[0]),
          },
          typography: many(12, () => ({
            ...textStyle,
            usedBy: [
              "body",
              "h1",
              "h2",
              "h3",
              "h4",
              "h5",
              "h6",
              "p",
              "a",
              "button",
              "li",
              "label",
            ],
          })),
          spacing: many(16, () => tokens.spacing[0]),
          radii: many(12, () => tokens.radii[0]),
          borderWidths: many(8, () => tokens.borderWidths[0]),
          shadows: many(8, () => tokens.shadows[0]),
          customProperties: many(100, (index) => ({
            name: `--p${String(index)}`,
            value: "x".repeat(200),
          })),
        }),
      ).success,
    ).toBe(true);
    expect(
      blueprintBody.safeParse(
        laidOut({
          page: { width: 1, height: 100_000_000, horizontalOverflow: true },
          regions: Array.from({ length: 30 }, () => layout.regions[0]),
          containers: Array.from({ length: 20 }, () => flex),
          breakpoints: [
            { feature: "min-width", width: "0.0001px", conditions: 1 },
            { feature: "max-width", width: "99999.9999rem", conditions: 1 },
          ],
        }),
      ).success,
    ).toBe(true);
    expect(blueprintQuery.safeParse({}).success).toBe(true);
    expect(blueprintQuery.safeParse({ snapshotId: "s" }).success).toBe(true);
    expect(blueprintQuery.safeParse({ viewport: "tablet" }).success).toBe(true);
    expect(blueprintQuery.safeParse({ viewport: "1440x900" }).success).toBe(
      true,
    );
    // The service decides which viewports exist; the query only bounds them.
    expect(blueprintQuery.safeParse({ viewport: "watch" }).success).toBe(true);
    expect(blueprintQuery.safeParse({ viewport: "x".repeat(21) }).success).toBe(
      false,
    );
  });

  it("adds the blueprint identifier, or null, to a capture", () => {
    const capture = {
      id: "s",
      projectId: "p",
      url: "https://a.example/app",
      viewport: { width: 1280, height: 800 },
      section: ".card",
      capturedAt: "2026-11-29T12:00:00.000Z",
      complete: true,
      limitations: ["blueprint_not_derived"],
      evidence: [],
    };

    expect(
      captureBody.safeParse({ ...capture, blueprintId: "b" }).success,
    ).toBe(true);
    expect(
      captureBody.safeParse({ ...capture, blueprintId: null }).success,
    ).toBe(true);
    expect(captureBody.safeParse(capture).success).toBe(false);
    expect(
      captureBody.safeParse({ ...capture, blueprintId: "b", extra: 1 }).success,
    ).toBe(false);
  });

  it.each<[string, unknown]>([
    ["a newer schema version", { ...version9, schemaVersion: 10 }],
    ["version 8 with network", { ...version9, schemaVersion: 8 }],
    ["version 9 without network", { ...version8, schemaVersion: 9 }],
    [
      "version 8 with network limitations",
      { ...version8, limitations: ["network_not_captured"] },
    ],
    ["network with an extra field", networked({ cookies: [] })],
    ["more requests than the bound", networked({ requests: 5_001 })],
    ["requests not counted by type", networked({ requests: 5 })],
    [
      "a type counting a request twice",
      networked({
        types: {
          ...network.types,
          document: { requests: 2, refused: 0, bytes: 2000 },
        },
      }),
    ],
    [
      "version 8 with network",
      { ...version9, schemaVersion: 8, limitations: ["motion_truncated"] },
    ],
    ["bytes not counted by type", networked({ bytes: 3_101 })],
    ["fractional inline resources", networked({ inline: 0.5 })],
    [
      "an unknown type",
      networked({ types: { ...network.types, beacon: none } }),
    ],
    [
      "more refused than requests of a type",
      networked({
        types: {
          ...network.types,
          script: { requests: 2, refused: 0, bytes: 1100 },
          font: { requests: 0, refused: 1, bytes: 0 },
        },
        requests: 4,
      }),
    ],
    [
      "refused requests the statuses do not count",
      networked({ statuses: { ...network.statuses, refused: 0, pending: 2 } }),
    ],
    [
      "statuses not counting every request",
      networked({ statuses: { ...network.statuses, pending: 0 } }),
    ],
    [
      "more responses by protocol than requests",
      networked({ protocols: { ...network.protocols, other: 3 } }),
    ],
    ["more redirects than 3xx statuses", networked({ redirects: 2 })],
    ["an origin with a path", origin({ origin: "https://app.example/x" })],
    ["an origin in uppercase", origin({ origin: "https://App.example" })],
    ["an origin of another scheme", origin({ origin: "ftp://app.example" })],
    ["an origin of no requests", origin({ requests: 0 })],
    [
      "two first-party origins",
      networked({
        origins: network.origins.map((entry) => ({
          ...entry,
          firstParty: true,
        })),
      }),
    ],
    [
      "a repeated origin",
      networked({ origins: [network.origins[1], network.origins[1]] }),
    ],
    ["origins holding a refused request", origin({ requests: 4 })],
    ["origins holding more bytes than read", origin({ bytes: 3_101 })],
    [
      "more origins than the bound",
      networked({
        // Every count agrees: only the bound is past.
        requests: 30,
        types: {
          ...network.types,
          other: { requests: 26, refused: 0, bytes: 0 },
        },
        statuses: { ...network.statuses, other: 26 },
        origins: Array.from({ length: 21 }, (_, at) => ({
          origin: `https://host-${String(at)}.example`,
          firstParty: false,
          requests: 1,
          bytes: 0,
        })),
      }),
    ],
    ["a relative resource path", resource({ path: "lib.js" })],
    [
      "a resource path beyond its bound",
      resource({ path: `/${"x".repeat(200)}` }),
    ],
    ["a MIME type beyond its bound", resource({ mimeType: "x".repeat(101) })],
    ["a status below 100", resource({ status: 99 })],
    ["a status above 599", resource({ status: 600 })],
    ["a resource of no bytes", resource({ bytes: 0 })],
    ["a resource larger than the total", resource({ bytes: 3_101 })],
    ["a resource of an unknown type", resource({ type: "beacon" })],
    [
      "more resources than the bound",
      networked({
        largest: Array.from({ length: 11 }, () => network.largest[1]),
      }),
    ],
    ["version 7 with motion", { ...version8, schemaVersion: 7 }],
    ["version 8 without motion", { ...version7, schemaVersion: 8 }],
    [
      "version 7 with motion limitations",
      { ...version7, limitations: ["running_animations_not_captured"] },
    ],
    [
      "version 7 with motion_truncated",
      { ...version7, limitations: ["motion_truncated"] },
    ],
    ["motion with an extra field", moving({ views: [] })],
    [
      "fewer transitioned elements than grouped",
      moving({ transitions: { elements: 1, groups: [transitionGroup] } }),
    ],
    [
      "a transition of no duration",
      moving({
        transitions: {
          elements: 3,
          groups: [
            {
              ...transitionGroup,
              transitions: [{ ...transitionGroup.transitions[0], duration: 0 }],
            },
          ],
        },
      }),
    ],
    [
      "a fractional delay",
      moving({
        transitions: {
          elements: 3,
          groups: [
            {
              ...transitionGroup,
              transitions: [{ ...transitionGroup.transitions[0], delay: 0.5 }],
            },
          ],
        },
      }),
    ],
    [
      "a transition group without transitions",
      moving({
        transitions: {
          elements: 3,
          groups: [{ ...transitionGroup, transitions: [] }],
        },
      }),
    ],
    [
      "a transition group with fewer boxes than it can list",
      moving({
        transitions: {
          elements: 3,
          groups: [{ ...transitionGroup, boxes: [] }],
        },
      }),
    ],
    [
      "more than 30 transition groups",
      moving({
        transitions: {
          elements: 31,
          groups: many(31, () => ({
            ...transitionGroup,
            elements: 1,
            boxes: [card.boxes[0]],
          })),
        },
      }),
    ],
    [
      "an unknown direction",
      moving({
        animations: {
          elements: 1,
          groups: [
            {
              ...animationGroup,
              animations: [{ ...cssAnimation, direction: "up" }],
            },
          ],
        },
      }),
    ],
    [
      "negative iterations",
      moving({
        animations: {
          elements: 1,
          groups: [
            {
              ...animationGroup,
              animations: [{ ...cssAnimation, iterations: -1 }],
            },
          ],
        },
      }),
    ],
    [
      "declared keyframes unknown while the sheets were read",
      moving({
        animations: {
          elements: 1,
          groups: [
            {
              ...animationGroup,
              animations: [{ ...cssAnimation, declared: null }],
            },
          ],
        },
      }),
    ],
    ["keyframes without reduced-motion rules", moving({ reducedMotion: null })],
    ["keyframes named twice", moving({ keyframes: [keyframes, keyframes] })],
    [
      "an offset above 100",
      moving({
        keyframes: [
          { ...keyframes, steps: [{ offsets: [101], declarations: [] }] },
        ],
      }),
    ],
    [
      "a step without offsets",
      moving({
        keyframes: [
          { ...keyframes, steps: [{ offsets: [], declarations: [] }] },
        ],
      }),
    ],
    [
      "fewer Web Animations than grouped",
      moving({ running: { ...motion.running, webAnimations: 0 } }),
    ],
    [
      "more than 2000 running animations",
      moving({ running: { ...motion.running, cssTransitions: 1_998 } }),
    ],
    [
      "a Web Animation group with a name",
      moving({
        running: {
          ...motion.running,
          groups: [
            { ...webGroup, timing: { ...webGroup.timing, name: "fade" } },
          ],
        },
      }),
    ],
    [
      "a duration listed twice",
      moving({ durations: [motion.durations[0], motion.durations[0]] }),
    ],
    [
      "a zero duration on the scale",
      moving({ durations: [{ milliseconds: 0, elements: 1 }] }),
    ],
    [
      "an easing listed twice",
      moving({ easings: [motion.easings[0], motion.easings[0]] }),
    ],
    [
      "a negative reduced-motion count",
      moving({ reducedMotion: { rules: -1 } }),
    ],
    ["version 6 with a section", { ...sectionOf(section), schemaVersion: 6 }],
    ["version 6 with no section", { ...version7, schemaVersion: 6 }],
    ["version 7 without its section", { ...version6, schemaVersion: 7 }],
    [
      "version 6 with outside_section",
      {
        ...version6,
        coverage: {
          ...version6.coverage,
          notCovered: [...version6.coverage.notCovered, "outside_section"],
        },
      },
    ],
    [
      "a section without outside_section",
      {
        ...sectionOf(section),
        coverage: version7.coverage,
      },
    ],
    [
      "outside_section without a section",
      { ...sectionOf(section), target: version7.target },
    ],
    ["a section with no match", sectionOf({ ...section, matches: 0 })],
    [
      "a section with an empty selector",
      sectionOf({ ...section, selector: "" }),
    ],
    [
      "a section with a selector over 300 characters",
      sectionOf({ ...section, selector: "a".repeat(301) }),
    ],
    ["a section without a box", sectionOf({ ...section, box: undefined })],
    ["a section with an extra field", sectionOf({ ...section, text: "x" })],
    ["version 5 with states", { ...version6, schemaVersion: 5 }],
    [
      "version 5 with states limitations",
      { ...version5, limitations: ["states_not_captured"] },
    ],
    ["version 6 without states", { ...version5, schemaVersion: 6 }],
    ["an extra state", { ...version6, states: { ...states, active: hover } }],
    [
      "more than 500 targets",
      { ...version6, states: { ...states, targets: 501, focusable: 0 } },
    ],
    [
      "more focusable elements than targets",
      { ...version6, states: { ...states, focusable: 4 } },
    ],
    [
      "fewer changed elements than grouped",
      { ...version6, states: { ...states, hover: { ...hover, changed: 2 } } },
    ],
    [
      "more than 30 groups",
      {
        ...version6,
        states: {
          ...states,
          hover: { ...hover, changed: 62, groups: many(31, () => linkGroup) },
        },
      },
    ],
    [
      "revealed elements with too few boxes",
      {
        ...version6,
        states: {
          ...states,
          hover: { ...hover, revealed: { elements: 2, boxes: [] } },
        },
      },
    ],
    ["an extra group field", groupOf({ text: "Buy" })],
    ["a group of no elements", groupOf({ elements: 0, boxes: [] })],
    ["a group with too few boxes", groupOf({ boxes: [card.boxes[0]] })],
    ["a group without changes", groupOf({ changes: [] })],
    [
      "a change to the same value",
      groupOf({
        changes: [{ property: "color", from: "#000000", to: "#000000" }],
      }),
    ],
    [
      "a change of another property",
      groupOf({ changes: [{ property: "transform", from: "none", to: "x" }] }),
    ],
    ["a group component that is not one", groupOf({ component: "card" })],
    ["an unknown group role", groupOf({ role: "article" })],
    ["version 4 with components", { ...version5, schemaVersion: 4 }],
    [
      "version 4 with truncated components",
      { ...version4, limitations: ["components_truncated"] },
    ],
    ["version 5 without components", { ...version4, schemaVersion: 5 }],
    ["null components", { ...version5, components: null }],
    ["an extra components field", { ...version5, components: { items: [] } }],
    ["an extra component field", componentOf({ text: "Buy" })],
    ["a component without an outline", componentOf({ outline: undefined })],
    ["a component identifier not by rank", componentOf({ id: "card" })],
    ["a component identifier of zero", componentOf({ id: "component-0" })],
    ["an unknown component role", componentOf({ role: "article" })],
    [
      "an outline over 200 characters",
      componentOf({ outline: "x".repeat(201) }),
    ],
    ...[
      "2col",
      "-card",
      "card main",
      "card.main",
      "carté",
      `c${"d".repeat(32)}`,
      "user-48213",
      "",
    ].map((name): [string, unknown] => [
      `the class name ${JSON.stringify(name)}`,
      componentOf({ classes: [name] }),
    ]),
    ["four class names", componentOf({ classes: ["a", "b", "c", "d"] })],
    ["two instances", componentOf({ instances: 2 })],
    ["one element", componentOf({ elements: { min: 1, max: 2 } })],
    [
      "fewer elements at most than least",
      componentOf({ elements: { min: 5, max: 4 } }),
    ],
    [
      "a narrower widest instance",
      componentOf({ width: { min: 200, max: 100 } }),
    ],
    ["a negative height", componentOf({ height: { min: -1, max: 1 } })],
    [
      "an unknown parent display",
      componentOf({
        parents: { total: 1, grid: 0, flex: 0, other: 0, table: 1 },
      }),
    ],
    ["six boxes", componentOf({ boxes: many(6, () => card.boxes[0]) })],
    [
      "a component style missing",
      componentOf({ styles: { ...card.styles, boxShadow: undefined } }),
    ],
    [
      "an extra component style",
      componentOf({ styles: { ...card.styles, margin: "0px" } }),
    ],
    [
      "a style over 200 characters",
      componentOf({ styles: { ...card.styles, padding: "x".repeat(201) } }),
    ],
    [
      "more than 20 components",
      { ...version5, components: { found: 21, items: many(21, () => card) } },
    ],
    ["version 3 with accessibility", { ...version4, schemaVersion: 3 }],
    [
      "version 3 with accessibility limitations",
      { ...version3, limitations: ["accessibility_not_captured"] },
    ],
    ["version 4 without accessibility", { ...version3, schemaVersion: 4 }],
    ["an extra accessibility field", accessible({ landmarks: {} })],
    [
      "an unknown role",
      accessible({ roles: { ...accessibility.roles, generic: 1 } }),
    ],
    [
      "a generic widget that is not interactive",
      accessible({
        genericWidgets: { ...accessibility.genericWidgets, image: 1 },
      }),
    ],
    [
      "an unknown name source",
      accessible({
        names: {
          ...accessibility.names,
          sources: { ...accessibility.names.sources, title: 1 },
        },
      }),
    ],
    [
      "an unnamed example with a name",
      accessible({
        names: {
          ...accessibility.names,
          examples: [{ role: "link", element: "a", box: null, name: "Home" }],
        },
      }),
    ],
    [
      "more than 20 unnamed examples",
      accessible({
        names: {
          ...accessibility.names,
          examples: many(21, () => accessibility.names.examples[0]),
        },
      }),
    ],
    [
      "five heading levels",
      accessible({ headings: { levels: [0, 0, 0, 0, 0], skipped: 0 } }),
    ],
    ...[0.5, 21.5, 2.325].map((ratio): [string, unknown] => [
      `the ratio ${String(ratio)}`,
      accessible({
        contrast: {
          ...accessibility.contrast,
          examples: [{ ...contrastExample, ratio }],
        },
      }),
    ]),
    [
      "a contrast color that is not #rrggbb",
      accessible({
        contrast: {
          ...accessibility.contrast,
          examples: [{ ...contrastExample, color: "rgb(0, 0, 0)" }],
        },
      }),
    ],
    [
      "a background color in uppercase",
      accessible({
        contrast: {
          ...accessibility.contrast,
          examples: [{ ...contrastExample, background: "#FFFFFF" }],
        },
      }),
    ],
    [
      "a small target without a box",
      accessible({
        targets: {
          ...accessibility.targets,
          examples: [{ role: "button", element: "button", box: null }],
        },
      }),
    ],
    ["version 2 without a layout", { ...blueprint, schemaVersion: 2 }],
    ["version 2 with tokens", { ...version3, schemaVersion: 2 }],
    ["version 3 without tokens", { ...version2, schemaVersion: 3 }],
    [
      "version 2 with truncated tokens",
      { ...version2, limitations: ["tokens_truncated"] },
    ],
    ["an extra token list", tokenized({ fonts: [] })],
    [
      "an unknown palette role",
      tokenized({ colors: { ...tokens.colors, accent: [] } }),
    ],
    [
      "more than 16 colors of a role",
      tokenized({
        colors: {
          ...tokens.colors,
          border: many(17, () => tokens.colors.text[0]),
        },
      }),
    ],
    [
      "a text style used by an unknown element",
      tokenized({ typography: [{ ...textStyle, usedBy: ["div"] }] }),
    ],
    [
      "a text style without letter spacing",
      tokenized({
        typography: [
          {
            fontFamily: "a",
            fontSize: "b",
            fontWeight: "c",
            lineHeight: "d",
            elements: 1,
            usedBy: [],
          },
        ],
      }),
    ],
    [
      "more than 12 text styles",
      tokenized({ typography: many(13, () => textStyle) }),
    ],
    [
      "more than 16 spacing steps",
      tokenized({ spacing: many(17, () => tokens.spacing[0]) }),
    ],
    [
      "more than 12 radii",
      tokenized({ radii: many(13, () => tokens.radii[0]) }),
    ],
    [
      "more than 8 border widths",
      tokenized({ borderWidths: many(9, () => tokens.borderWidths[0]) }),
    ],
    [
      "more than 8 shadows",
      tokenized({ shadows: many(9, () => tokens.shadows[0]) }),
    ],
    [
      "a shadow used by no element",
      tokenized({ shadows: [{ value: "none", elements: 0 }] }),
    ],
    [
      "more than 100 custom properties",
      tokenized({
        customProperties: many(101, (index) => ({
          name: `--p${String(index)}`,
          value: "1",
        })),
      }),
    ],
    ...["brand", "--", "--a b", "--é", `--${"x".repeat(99)}`].map(
      (name): [string, unknown] => [
        `the custom property name ${name}`,
        tokenized({ customProperties: [{ name, value: "1" }] }),
      ],
    ),
    [
      "a custom property value beyond 200 characters",
      tokenized({
        customProperties: [{ name: "--a", value: "x".repeat(201) }],
      }),
    ],
    ["version 1 with a layout", { ...version2, schemaVersion: 1 }],
    [
      "version 1 with a truncated layout",
      { ...blueprint, limitations: ["layout_truncated"] },
    ],
    ["an extra field", { ...blueprint, extra: true }],
    ["an extra layout field", laidOut({ grid: [] })],
    ["a page of no width", laidOut({ page: { ...layout.page, width: 0 } })],
    [
      "a page beyond the coordinate bound",
      laidOut({ page: { ...layout.page, height: 100_000_001 } }),
    ],
    [
      "a region that is not a landmark",
      laidOut({
        regions: [{ ...layout.regions[0], element: "article" }],
      }),
    ],
    [
      "more than 30 regions",
      laidOut({
        regions: Array.from({ length: 31 }, () => layout.regions[0]),
      }),
    ],
    [
      "a fractional coordinate",
      laidOut({
        regions: [{ ...layout.regions[0], box: { ...box, x: 0.5 } }],
      }),
    ],
    [
      "a coordinate beyond the bound",
      laidOut({
        regions: [{ ...layout.regions[0], box: { ...box, y: -100_000_001 } }],
      }),
    ],
    [
      "a negative size",
      laidOut({
        regions: [{ ...layout.regions[0], box: { ...box, width: -1 } }],
      }),
    ],
    [
      "an unknown display count",
      laidOut({ display: { ...layout.display, contents: 1 } }),
    ],
    [
      "a missing position count",
      laidOut({ positioned: { relative: 0, absolute: 0, fixed: 0 } }),
    ],
    [
      "a container that is neither flex nor grid",
      laidOut({ containers: [{ ...flex, display: "block" }] }),
    ],
    [
      "a flex container with grid tracks",
      laidOut({ containers: [{ ...flex, columns: 2 }] }),
    ],
    [
      "a grid container with a flex direction",
      laidOut({ containers: [{ ...grid, direction: "row" }] }),
    ],
    [
      "more than 20 containers",
      laidOut({ containers: Array.from({ length: 21 }, () => grid) }),
    ],
    [
      "more than 12 spacing values",
      laidOut({
        spacing: {
          ...layout.spacing,
          gap: Array.from({ length: 13 }, (_, index) => ({
            value: `${String(index + 1)}px`,
            uses: 1,
          })),
        },
      }),
    ],
    [
      "a spacing value never used",
      laidOut({
        spacing: { ...layout.spacing, margin: [{ value: "8px", uses: 0 }] },
      }),
    ],
    [
      "a breakpoint of another feature",
      laidOut({
        breakpoints: [{ feature: "min-height", width: "600px", conditions: 1 }],
      }),
    ],
    ...[
      "0px",
      "0768px",
      "768.10px",
      "768.12345px",
      "100000px",
      "768",
      "50vw",
    ].map((width): [string, unknown] => [
      `the breakpoint width ${width}`,
      laidOut({
        breakpoints: [{ feature: "min-width", width, conditions: 1 }],
      }),
    ]),
    [
      "more than 20 breakpoints",
      laidOut({
        breakpoints: Array.from({ length: 21 }, (_, index) => ({
          feature: "min-width",
          width: `${String(index + 1)}px`,
          conditions: 1,
        })),
      }),
    ],
    [
      "a heading level of 7",
      {
        ...blueprint,
        structure: {
          ...blueprint.structure,
          headings: [{ level: 7, text: "" }],
        },
      },
    ],
    [
      "an unknown landmark",
      {
        ...blueprint,
        structure: {
          ...blueprint.structure,
          landmarks: {
            ...blueprint.structure.landmarks,
            elements: { ...blueprint.structure.landmarks.elements, div: 1 },
          },
        },
      },
    ],
    ["an unknown limitation", { ...blueprint, limitations: ["maybe"] }],
    [
      "another state",
      { ...blueprint, coverage: { ...blueprint.coverage, states: ["hover"] } },
    ],
  ])("rejects %s", (_description, value) => {
    expect(blueprintBody.safeParse(value).success).toBe(false);
  });

  it("rejects an unknown query parameter", () => {
    expect(blueprintQuery.safeParse({ snapshot: "s" }).success).toBe(false);
  });
});

describe("job contract", () => {
  const job = {
    id: "j",
    projectId: "p",
    sessionId: "s",
    kind: "scan",
    profile: "custom",
    viewports: ["mobile", "1440x900"],
    section: null,
    state: "partial",
    stage: "capturing",
    targetUrl: "https://a.example/app",
    createdAt: "2026-11-30T12:00:00.000Z",
    startedAt: "2026-11-30T12:00:01.000Z",
    finishedAt: "2026-11-30T12:00:09.000Z",
    result: {
      captures: [
        {
          viewport: "mobile",
          url: "https://a.example/app",
          status: 200,
          blockedRequests: 0,
          blockedOrigins: [],
          snapshotId: "sn",
          blueprintId: null,
        },
      ],
    },
    error: null,
    limitations: ["blueprint_not_derived", "viewport_failed"],
  };
  const capture = job.result.captures[0];

  it("accepts the documented shapes", () => {
    expect(jobBody.safeParse(job).success).toBe(true);
    expect(
      jobBody.safeParse({
        ...job,
        state: "queued",
        stage: null,
        startedAt: null,
        finishedAt: null,
        result: null,
        limitations: [],
      }).success,
    ).toBe(true);
    expect(jobListBody.safeParse({ jobs: [job] }).success).toBe(true);
    expect(
      jobBody.safeParse({
        ...job,
        section: ".card",
        state: "failed",
        result: null,
        error: "section_not_found",
        limitations: [],
      }).success,
    ).toBe(true);
    expect(
      jobBody.safeParse({
        ...job,
        state: "failed",
        result: null,
        error: "invalid_section",
        limitations: [],
      }).success,
    ).toBe(true);
    expect(
      scanRequest.safeParse({
        projectId: "p",
        sessionId: "s",
        url: "u",
        section: "main .card",
      }).success,
    ).toBe(true);
    expect(captureRequest.safeParse({}).success).toBe(true);
    expect(captureRequest.safeParse({ section: "main" }).success).toBe(true);
    expect(captureRequest.safeParse({ section: "a".repeat(300) }).success).toBe(
      true,
    );
    expect(
      scanRequest.safeParse({ projectId: "p", sessionId: "s", url: "u" })
        .success,
    ).toBe(true);
    expect(
      scanRequest.safeParse({
        projectId: "p",
        sessionId: "s",
        url: "u",
        profile: "deep",
      }).success,
    ).toBe(true);
    expect(
      scanRequest.safeParse({
        projectId: "p",
        sessionId: "s",
        url: "u",
        viewports: ["desktop", "1440x900"],
      }).success,
    ).toBe(true);
    expect(
      jobBody.safeParse({
        ...job,
        profile: "deep",
        viewports: ["mobile", "tablet", "desktop"],
        result: {
          captures: [capture, { ...capture, viewport: "desktop" }],
        },
      }).success,
    ).toBe(true);
    expect(
      jobBody.safeParse({
        ...job,
        result: { captures: [{ ...capture, viewport: "3840x2160" }] },
      }).success,
    ).toBe(true);
  });

  it.each([
    ["an unknown state", jobBody, { ...job, state: "planning" }],
    ["an unknown stage", jobBody, { ...job, stage: "finalizing" }],
    ["an unknown error", jobBody, { ...job, error: "oops" }],
    ["the retired profile", jobBody, { ...job, profile: "basic" }],
    ["no viewports", jobBody, { ...job, viewports: [] }],
    [
      "more than three viewports",
      jobBody,
      { ...job, viewports: ["mobile", "tablet", "desktop", "1440x900"] },
    ],
    ["a size with a capital X", jobBody, { ...job, viewports: ["1440X900"] }],
    [
      "a size with a leading zero",
      jobBody,
      { ...job, viewports: ["0390x844"] },
    ],
    ["page content", jobBody, { ...job, content: "<p>" }],
    [
      "a result with page content",
      jobBody,
      { ...job, result: { ...job.result, html: "<p>" } },
    ],
    [
      "a capture with page content",
      jobBody,
      { ...job, result: { captures: [{ ...capture, html: "<p>" }] } },
    ],
    [
      "a result without captures",
      jobBody,
      { ...job, result: { captures: [] } },
    ],
    [
      "more captures than viewports",
      jobBody,
      { ...job, result: { captures: [capture, capture, capture, capture] } },
    ],
    [
      "a capture at an unknown viewport",
      jobBody,
      { ...job, result: { captures: [{ ...capture, viewport: "watch" }] } },
    ],
    [
      "a single capture's fields without captures",
      jobBody,
      { ...job, result: { ...capture } },
    ],
    [
      "a limitation that makes nothing partial",
      jobBody,
      { ...job, limitations: ["frames_not_captured"] },
    ],
    [
      "a scan at a viewport longer than any",
      scanRequest,
      { projectId: "p", sessionId: "s", url: "u", viewports: ["x".repeat(21)] },
    ],
    [
      "a scan at more than ten viewports",
      scanRequest,
      {
        projectId: "p",
        sessionId: "s",
        url: "u",
        viewports: Array.from({ length: 11 }, () => "mobile"),
      },
    ],
    [
      "a scan with viewports that are not text",
      scanRequest,
      { projectId: "p", sessionId: "s", url: "u", viewports: [390] },
    ],
    ["a scan without a session", scanRequest, { projectId: "p", url: "u" }],
    [
      "a scan with an empty section",
      scanRequest,
      { projectId: "p", sessionId: "s", url: "u", section: "" },
    ],
    ["a job without its section", jobBody, { ...job, section: undefined }],
    ["a capture of a blank section", captureRequest, { section: "  " }],
    [
      "a capture of a section with a line break",
      captureRequest,
      { section: "main\n.card" },
    ],
    [
      "a capture of a section with a DEL",
      captureRequest,
      { section: "main\u007f" },
    ],
    [
      "a capture of a section over 300 characters",
      captureRequest,
      { section: "a".repeat(301) },
    ],
    [
      // 151 code points, 302 UTF-16 units.
      "a capture of a section over 300 units of astral characters",
      captureRequest,
      { section: "\u{1F600}".repeat(151) },
    ],
    ["a capture of a section that is not text", captureRequest, { section: 1 }],
    ["a capture with an unknown field", captureRequest, { depth: 2 }],
    [
      "a scan with an unknown field",
      scanRequest,
      { projectId: "p", sessionId: "s", url: "u", depth: 2 },
    ],
  ])("rejects %s", (_description, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});

describe("events contract", () => {
  it("takes exactly one project identifier", () => {
    expect(eventsQuery.safeParse({ projectId: "p" }).success).toBe(true);
    expect(eventsQuery.safeParse({}).success).toBe(false);
    expect(
      eventsQuery.safeParse({ projectId: "p", lastEventId: "1" }).success,
    ).toBe(false);
  });
});

describe("service status contract", () => {
  const status = {
    status: "ok",
    instanceId: "i",
    version: "1.0.0",
    schemaVersion: 7,
    capabilities: {
      scanProfiles: ["quick", "deep", "custom"],
      profileViewports: {
        quick: ["desktop"],
        deep: ["mobile", "tablet", "desktop"],
      },
      evidenceKinds: ["screenshot", "dom", "css"],
      blueprintSchemaVersions: [1, 2],
      viewports: ["mobile", "tablet", "desktop"],
      events: false,
    },
    limits: {
      openSessions: 4,
      sessionIdleSeconds: 900,
      runningJobs: 2,
      waitingJobs: 20,
      jobSeconds: 120,
      viewportsPerScan: 3,
      customViewport: {
        minWidth: 320,
        maxWidth: 3840,
        minHeight: 320,
        maxHeight: 2160,
      },
      screenshotBytes: 1,
      domBytes: 1,
      cssBytes: 1,
      blueprintBytes: 1,
    },
    usage: {
      projects: 1,
      snapshots: 2,
      artifactFiles: 3,
      artifactBytes: 4,
      databaseBytes: 5,
    },
  };

  it("accepts the documented shape", () => {
    expect(serviceStatusBody.safeParse(status).success).toBe(true);
  });

  it.each([
    ["a data directory", { ...status, dataDirectory: "/home/x" }],
    ["a token", { ...status, token: "t" }],
    [
      "a zero limit",
      { ...status, limits: { ...status.limits, runningJobs: 0 } },
    ],
    [
      "a profile's viewport given by size",
      {
        ...status,
        capabilities: {
          ...status.capabilities,
          profileViewports: { quick: ["1440x900"], deep: [] },
        },
      },
    ],
    [
      "custom bounds without a maximum",
      {
        ...status,
        limits: {
          ...status.limits,
          customViewport: { minWidth: 320, minHeight: 320, maxHeight: 2160 },
        },
      },
    ],
    [
      "an unknown evidence kind",
      {
        ...status,
        capabilities: { ...status.capabilities, evidenceKinds: ["video"] },
      },
    ],
  ])("rejects %s", (_description, value) => {
    expect(serviceStatusBody.safeParse(value).success).toBe(false);
  });
});
