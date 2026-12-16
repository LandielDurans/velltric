import { ScopeOrigin, type UrlParser } from "../../workspace/index.js";
import {
  type AccessibilityValues,
  type BlueprintLimitation,
  blueprintLimits,
  blueprintSchemaVersion,
  type BlueprintV9,
  type FormFieldKind,
  formFieldKinds,
  type LandmarkElement,
  landmarkElements,
  type LandmarkRole,
  landmarkRoles,
  notCovered,
  type StyleSampleElement,
  styleSampleElements,
  type MotionValues,
  type StyleValues,
  type TokenValues,
  type UsageCount,
} from "./blueprint.js";
import {
  type AccessibleNode,
  deriveAccessibility,
} from "./derive-accessibility.js";
import { deriveComponents } from "./derive-components.js";
import { boxOf, deriveLayout, type LaidOutElement } from "./derive-layout.js";
import { deriveMotion, type RunningCapture } from "./derive-motion.js";
import { deriveStates, type StatesCapture } from "./derive-states.js";
import { deriveTokens } from "./derive-tokens.js";
import { deriveNetwork, type NetworkCapture } from "./derive-network.js";
import {
  cut,
  type DomNode,
  redactSecrets,
  sanitizeUrl,
  strippedUrl,
} from "./sanitize.js";
import type { CaptureLimitation, EvidenceKind, Viewport } from "./snapshot.js";

/**
 * Computed styles of one rendered element, its box and its parent, as the
 * browser reports them, and whether it holds text of its own.
 */
export interface StyledElement
  extends
    StyleValues,
    LaidOutElement,
    TokenValues,
    AccessibilityValues,
    MotionValues {
  /** Whether it holds a text node with more than whitespace. */
  readonly ownText: boolean;
  /** Its `class` attribute, as read; empty when it has none. */
  readonly classes: string;
}

/** What a blueprint is derived from: one snapshot and what it observed. */
export interface BlueprintSource {
  readonly id: string;
  readonly projectId: string;
  readonly referenceId: string | null;
  /** The page URL as the snapshot stores it. */
  readonly url: string;
  readonly viewport: Viewport;
  /** The size of the page's scrollable area, in CSS pixels. */
  readonly pageSize: { readonly width: number; readonly height: number };
  readonly capturedAt: string;
  /** The main document, unsanitized: every value taken from it is sanitized. */
  readonly document: DomNode;
  /** Computed styles, boxes and parents of rendered elements, in document order. */
  readonly styles: readonly StyledElement[];
  /**
   * The style sheets the CSS evidence holds, in document order, each
   * sanitized as its own text with the media it applies to, absent when it
   * applies to every medium; or `undefined` when they were too large to
   * sanitize.
   */
  readonly css:
    readonly { readonly text: string; readonly media?: string }[] | undefined;
  /**
   * The accessibility tree's nodes of `accessibilityRoles`, joined to the
   * elements, in document order; `undefined` when it was not read.
   */
  readonly accessibility: readonly AccessibleNode[] | undefined;
  /**
   * What forcing the states on the interactive elements showed, joined to
   * the elements; `undefined` when the states were not captured.
   */
  readonly states: StatesCapture | undefined;
  /**
   * The animations the browser was running on the elements, joined to
   * them; `undefined` when they were not read.
   */
  readonly running: RunningCapture | undefined;
  /**
   * The requests the page made from its navigation to its capture, those of
   * the whole page even for a section; `undefined` when they were not read.
   */
  readonly network: NetworkCapture | undefined;
  /**
   * The section the capture was restricted to, absent for the whole page:
   * its element, one of `document`'s by identity, the selector as recorded,
   * how many elements matched, its box and the elements it is within (see
   * `RawSection.ancestors`). The structure is then counted within the
   * element only; the styles, accessibility nodes and states are already
   * the section's.
   */
  readonly section?: {
    readonly element: DomNode;
    readonly selector: string;
    readonly matches: number;
    readonly box: LaidOutElement["box"];
    readonly ancestors: readonly StyledElement[] | undefined;
  };
  readonly limitations: readonly CaptureLimitation[];
  readonly snapshotId: string;
  readonly evidence: readonly {
    readonly id: string;
    readonly kind: EvidenceKind;
    readonly sha256: string;
  }[];
  readonly producer: { readonly name: string; readonly version: string };
  readonly derivedAt: string;
}

/**
 * Characters of collapsed text read for a value beyond its limit: a secret
 * cut at the end of what is read lies past what is kept, or is long enough
 * to be redacted as a run.
 */
const readAhead = 1024;

/**
 * `text` followed by `raw` with every run of ASCII whitespace collapsed to
 * one space and control characters left out, read only until the result is
 * `maximum` long. Collapsing while reading keeps what is read bounded by
 * what is kept, whatever padding a page adds.
 */
function appendCollapsed(text: string, raw: string, maximum: number): string {
  if (text.length >= maximum) {
    return text;
  }
  const kept: string[] = [];
  let length = text.length;
  let space = text.endsWith(" ");
  for (let index = 0; index < raw.length && length < maximum; index += 1) {
    const code = raw.charCodeAt(index);
    if (
      code === 32 ||
      code === 9 ||
      code === 10 ||
      code === 12 ||
      code === 13
    ) {
      if (!space) {
        kept.push(" ");
        length += 1;
        space = true;
      }
    } else if (code > 31 && (code < 127 || code > 159)) {
      kept.push(raw.charAt(index));
      length += 1;
      space = false;
    }
  }
  return text + kept.join("");
}

/** Collapsed text with its secrets redacted, then cut to `limit`. */
function cleanText(collapsed: string, limit: number): string {
  return cut(redactSecrets(collapsed.trim()), limit);
}

/** Raw page text read, collapsed, redacted and cut to `limit`. */
const pageText = (raw: string, limit: number) =>
  cleanText(appendCollapsed("", raw, limit + readAhead), limit);

const htmlName = (node: DomNode & { kind: "element" }) =>
  node.name.toUpperCase();

function attribute(
  node: DomNode & { kind: "element" },
  name: string,
): string | undefined {
  // A browser keeps the first of attributes that differ only in case.
  return node.attributes.find(([key]) => key.toLowerCase() === name)?.[1];
}

/** Removes `.` and `..` segments from an absolute path. */
function withoutDotSegments(path: string): string {
  const output: string[] = [];
  const segments = path.split("/").slice(1);
  segments.forEach((segment, index) => {
    const last = index === segments.length - 1;
    if (segment === "." || segment === "..") {
      if (segment === "..") {
        output.pop();
      }
      if (last) {
        output.push("");
      }
    } else {
      output.push(segment);
    }
  });
  return `/${output.join("/")}`;
}

/** Where a URL points: its normalized origin ("" if none), scheme and path. */
interface Location {
  readonly origin: string;
  readonly scheme: string;
  readonly path: string;
}

const nowhere: Location = { origin: "", scheme: "", path: "/" };

/**
 * Resolves a link target, stripped as `strippedUrl` does, against `base` as
 * browsers do for `http` and `https`: its origin and path, `"nonHttp"` for
 * another scheme or one that carries content or code, `"unknown"` when it
 * cannot be resolved. Relative targets are resolved by the URL parser too, so
 * paths are encoded and their dot segments removed as browsers do.
 */
function resolveLink(
  target: string | undefined,
  base: Location,
  urlParser: UrlParser,
): Location | "nonHttp" | "unknown" {
  if (target === undefined) {
    return "nonHttp";
  }
  // Browsers read backslashes as slashes in http and https URLs.
  const slashed = target.replace(/\\/g, "/");
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(slashed)?.[1];
  let absolute: string;

  if (scheme !== undefined) {
    const lower = scheme.toLowerCase();
    const rest = slashed.slice(scheme.length + 1);
    if (lower !== "http" && lower !== "https") {
      return "nonHttp";
    }
    // "http:page" is relative to a base of the same scheme.
    absolute =
      lower === base.scheme && !rest.startsWith("//")
        ? relativeTo(base, rest)
        : slashed;
  } else if (slashed.startsWith("//")) {
    absolute = `${base.scheme}:${slashed}`;
  } else {
    absolute = relativeTo(base, slashed);
  }

  return base.origin === "" && !/^[A-Za-z]+:\/\//.test(absolute)
    ? "unknown"
    : (locate(urlParser, absolute) ?? "unknown");
}

/** A relative reference written as an absolute URL on `base`'s origin. */
function relativeTo(base: Location, reference: string): string {
  if (reference === "") {
    return `${base.origin}${base.path}`;
  }
  if (reference.startsWith("/")) {
    return `${base.origin}${reference}`;
  }
  return `${base.origin}${base.path.slice(0, base.path.lastIndexOf("/") + 1)}${reference}`;
}

/** The location of an absolute URL, or `undefined` if it is not one. */
function locate(urlParser: UrlParser, url: string): Location | undefined {
  const parts = urlParser.parse(url);
  const origin = parts === undefined ? undefined : ScopeOrigin.ofUrl(parts);
  return parts === undefined || origin === undefined
    ? undefined
    : {
        origin: origin.value,
        scheme: parts.scheme.toLowerCase(),
        path: withoutDotSegments(parts.path),
      };
}

const zeroCounts = <K extends string>(keys: readonly K[]): Record<K, number> =>
  Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;

/** The `limit` most used values, most used first, then by value. */
function mostUsed(counts: Map<string, number>, limit: number): UsageCount[] {
  return [...counts]
    .toSorted(([a, countA], [b, countB]) =>
      countA === countB ? (a < b ? -1 : a > b ? 1 : 0) : countB - countA,
    )
    .slice(0, limit)
    .map(([value, elements]) => ({ value, elements }));
}

/**
 * Whether a sheet with this media applies on screen whatever the page's
 * state: with no media, an empty one, or a list with a query that is `all`
 * or `screen` alone, `only` before it or not.
 */
const appliesOnScreen = (media: string | undefined) =>
  media === undefined ||
  /^[ \t\n\r\f]*$/.test(media) ||
  media
    .split(",")
    .some((query) =>
      /^[ \t\n\r\f]*(?:only[ \t\n\r\f]+)?(?:all|screen)[ \t\n\r\f]*$/i.test(
        query,
      ),
    );

const transparent = (color: string) =>
  color === "transparent" || /^rgba\([^)]*,\s*0\)$/.test(color);

/** Elements whose content is not text a reader sees. */
const hiddenContent = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "TEXTAREA",
]);
// Elements whose subtrees are not HTML: their names mean something else,
// except inside an SVG `foreignObject`, whose content is HTML again.
const foreignRoots = new Set(["SVG", "MATH"]);
const buttonInputTypes = new Set(["submit", "reset", "button", "image"]);
const fieldKinds = new Set<string>(formFieldKinds);
const elementLandmarks = new Set<string>(landmarkElements);
const roleLandmarks = new Set<string>(landmarkRoles);
const sampleElements = new Set<string>(styleSampleElements);

interface OpenHeading {
  readonly level: number;
  text: string;
}

type Task =
  | { readonly node: DomNode; readonly foreign: boolean }
  | {
      readonly close: OpenHeading | "title" | "hidden" | "space" | "section";
    };

/**
 * Elements whose start and end separate words in headings and the title,
 * as browsers and screen readers show them; `br` does too. Inline elements
 * such as `span` and `em` do not.
 */
const blockElements: ReadonlySet<string> = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DD",
  "DIV",
  "DL",
  "DT",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "FORM",
  // A heading nested in another, as a script can build, is a block too.
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TD",
  "TH",
  "TR",
  "UL",
]);

/**
 * Derives a reference blueprint from one snapshot: the structure of its main
 * document, the computed styles of its rendered elements, their layout,
 * their design tokens, what its accessibility tree exposes, the
 * structures it repeats, what its interactive elements show when hovered
 * or focused, its motion, and the requests it made.
 * Pure: every value taken from the page is sanitized as evidence is (URLs
 * lose credentials, query string and fragment; texts have their secrets
 * redacted) and bounded by `blueprintLimits`. The tree is walked without
 * recursion, and the work is linear in the document, the styles and the
 * style sheets, apart from ranking flex and grid containers and checking
 * which repeated structures hold others.
 */
export function deriveBlueprint(
  source: BlueprintSource,
  urlParser: UrlParser,
): BlueprintV9 {
  const limitations = new Set<BlueprintLimitation>(source.limitations);
  // The origin is read before secrets are redacted: a host that looks like a
  // token must still match itself.
  const page = locate(urlParser, strippedUrl(source.url) ?? "") ?? nowhere;
  let baseHref: string | undefined;
  const hrefs: string[] = [];

  let title: string | undefined;
  let titleText = "";
  let language: string | undefined;
  // The first `color-scheme` meta element's content, which sets the canvas.
  let pageScheme: string | undefined;
  const headings: OpenHeading[] = [];
  const openHeadings: OpenHeading[] = [];
  let hiddenDepth = 0;
  let inTitle = false;
  const elements = zeroCounts(landmarkElements);
  const roles = zeroCounts(landmarkRoles);
  const links = { total: 0, sameOrigin: 0, otherOrigin: 0, nonHttp: 0 };
  const paths = new Set<string>();
  const images = { total: 0, withoutAlt: 0 };
  const forms = { total: 0, buttons: 0 };
  const fields = zeroCounts(formFieldKinds);
  const textLimit = (limit: number) => limit + readAhead;
  // The structure is counted inside the section only; the title, language,
  // color scheme and base are the page's wherever they are.
  const section = source.section?.element;
  let sectionDepth = section === undefined ? 1 : 0;

  /** A space in the open headings and the title, as a line break shows. */
  const separateWords = () => {
    if (inTitle) {
      titleText = appendCollapsed(
        titleText,
        " ",
        textLimit(blueprintLimits.titleLength),
      );
    }
    for (const heading of openHeadings) {
      heading.text = appendCollapsed(
        heading.text,
        " ",
        textLimit(blueprintLimits.headingLength),
      );
    }
  };

  const pending: Task[] = [{ node: source.document, foreign: false }];
  for (let task = pending.pop(); task !== undefined; task = pending.pop()) {
    if ("close" in task) {
      if (task.close === "title") {
        inTitle = false;
        title ??= cleanText(titleText, blueprintLimits.titleLength);
      } else if (task.close === "hidden") {
        hiddenDepth -= 1;
      } else if (task.close === "space") {
        separateWords();
      } else if (task.close === "section") {
        sectionDepth -= 1;
      } else {
        openHeadings.pop();
      }
      continue;
    }

    const { node, foreign } = task;
    if (node.kind === "text") {
      if (hiddenDepth > 0) {
        continue;
      }
      if (inTitle) {
        titleText = appendCollapsed(
          titleText,
          node.value,
          textLimit(blueprintLimits.titleLength),
        );
      }
      for (const heading of openHeadings) {
        heading.text = appendCollapsed(
          heading.text,
          node.value,
          textLimit(blueprintLimits.headingLength),
        );
      }
      continue;
    }
    if (node.kind !== "element" && node.kind !== "document") {
      continue;
    }

    let childForeign = foreign;
    if (node === section) {
      sectionDepth += 1;
      pending.push({ close: "section" });
    }
    if (node.kind === "element") {
      const name = htmlName(node);
      if (foreignRoots.has(name)) {
        childForeign = true;
      } else if (foreign && name === "FOREIGNOBJECT") {
        childForeign = false;
      }

      if (!foreign) {
        if (hiddenContent.has(name)) {
          hiddenDepth += 1;
          pending.push({ close: "hidden" });
        }
        if (
          name === "META" &&
          pageScheme === undefined &&
          attribute(node, "name")?.toLowerCase() === "color-scheme"
        ) {
          pageScheme = attribute(node, "content");
        }
        if (name === "HTML" && language === undefined) {
          language = pageText(
            attribute(node, "lang") ?? "",
            blueprintLimits.languageLength,
          );
        }
        if (name === "TITLE" && title === undefined && !inTitle) {
          inTitle = true;
          titleText = "";
          pending.push({ close: "title" });
        }
        if (name === "BASE") {
          baseHref ??= attribute(node, "href");
        }

        // Counted within the section only.
        if (sectionDepth > 0) {
          const level = /^H([1-6])$/.exec(name)?.[1];
          if (level !== undefined && hiddenDepth === 0) {
            const heading = { level: Number(level), text: "" };
            if (headings.length < blueprintLimits.headings) {
              headings.push(heading);
              openHeadings.push(heading);
              pending.push({ close: heading });
            } else {
              limitations.add("headings_truncated");
            }
          }

          if (hiddenDepth === 0 && (name === "BR" || blockElements.has(name))) {
            separateWords();
            if (name !== "BR" && name !== "HR") {
              pending.push({ close: "space" });
            }
          }

          const lower = name.toLowerCase();
          if (elementLandmarks.has(lower)) {
            elements[lower as LandmarkElement] += 1;
          }
          const role = attribute(node, "role")?.trim().toLowerCase();
          if (role !== undefined && roleLandmarks.has(role)) {
            roles[role as LandmarkRole] += 1;
          }

          const href = attribute(node, "href");
          if ((name === "A" || name === "AREA") && href !== undefined) {
            // Classified after the walk: the first base applies to every link,
            // wherever it is.
            hrefs.push(href);
          }

          if (name === "IMG") {
            images.total += 1;
            if (attribute(node, "alt") === undefined) {
              images.withoutAlt += 1;
            }
          }
          if (name === "FORM") {
            forms.total += 1;
          }
          if (name === "BUTTON") {
            forms.buttons += 1;
          }
          if (name === "SELECT" || name === "TEXTAREA") {
            fields[lower as FormFieldKind] += 1;
          }
          if (name === "INPUT") {
            // Browsers do not trim the type: " text " is an unknown type, a
            // text field.
            const type = (attribute(node, "type") ?? "text").toLowerCase();
            if (buttonInputTypes.has(type)) {
              forms.buttons += 1;
            } else {
              // An unknown type is a text field, as browsers render it.
              fields[
                (fieldKinds.has(type) &&
                type !== "select" &&
                type !== "textarea"
                  ? type
                  : "text") as FormFieldKind
              ] += 1;
            }
          }
        }
      }
    }

    for (let index = node.children.length - 1; index >= 0; index -= 1) {
      const child = node.children[index];
      if (child !== undefined) {
        pending.push({ node: child, foreign: childForeign });
      }
    }
  }

  // The first base with an http or https URL; browsers ignore one that
  // cannot be resolved or that carries content or code.
  const resolvedBase =
    baseHref === undefined
      ? undefined
      : resolveLink(strippedUrl(baseHref), page, urlParser);
  const linkBase =
    resolvedBase === undefined || typeof resolvedBase === "string"
      ? page
      : resolvedBase;
  for (const href of hrefs) {
    links.total += 1;
    const link = resolveLink(strippedUrl(href), linkBase, urlParser);
    if (link === "nonHttp") {
      links.nonHttp += 1;
    } else if (
      link === "unknown" ||
      page.origin === "" ||
      link.origin !== page.origin
    ) {
      links.otherOrigin += 1;
    } else {
      links.sameOrigin += 1;
      const path = cut(
        redactSecrets(link.path),
        blueprintLimits.linkPathLength,
      );
      if (!paths.has(path)) {
        if (paths.size < blueprintLimits.linkPaths) {
          paths.add(path);
        } else {
          limitations.add("links_truncated");
        }
      }
    }
  }

  // Styles: how many rendered elements use each value.
  const styles =
    source.styles.length > blueprintLimits.styledElements
      ? source.styles.slice(0, blueprintLimits.styledElements)
      : source.styles;
  if (styles !== source.styles) {
    // The layout and tokens are derived from the same elements.
    limitations.add("styles_truncated");
    limitations.add("layout_truncated");
    limitations.add("tokens_truncated");
  }
  // Elements share their computed values, so each distinct one is cleaned
  // once, however long it is.
  const cleaned = new Map<string, string>();
  const value = (raw: string) => {
    let clean = cleaned.get(raw);
    if (clean === undefined) {
      clean = pageText(raw, blueprintLimits.styleValueLength);
      cleaned.set(raw, clean);
    }
    return clean;
  };
  // HTML names are uppercase in an HTML document, where SVG's `a` is not; in
  // an XHTML document every name is lowercase. A section's body, if any, is
  // among the elements it is within.
  const htmlCase = [...styles, ...(source.section?.ancestors ?? [])].some(
    (element) => element.name === "BODY",
  );
  const colors = new Map<string, number>();
  const families = new Map<string, number>();
  const sizes = new Map<string, number>();
  const weights = new Map<string, number>();
  const add = (counts: Map<string, number>, key: string) =>
    counts.set(key, (counts.get(key) ?? 0) + 1);
  const samples = new Map<StyleSampleElement, StyleValues>();

  for (const element of styles) {
    const clean: StyleValues = {
      color: value(element.color),
      backgroundColor: value(element.backgroundColor),
      borderColor: value(element.borderColor),
      fontFamily: value(element.fontFamily),
      fontSize: value(element.fontSize),
      fontWeight: value(element.fontWeight),
      lineHeight: value(element.lineHeight),
    };
    add(colors, clean.color);
    if (!transparent(clean.backgroundColor)) {
      add(colors, clean.backgroundColor);
    }
    // A border color equal to the text color is usually the default.
    if (!transparent(clean.borderColor) && clean.borderColor !== clean.color) {
      add(colors, clean.borderColor);
    }
    add(families, clean.fontFamily);
    add(sizes, clean.fontSize);
    add(weights, clean.fontWeight);

    const sample = element.name.toLowerCase();
    if (
      sampleElements.has(sample) &&
      (!htmlCase || element.name === element.name.toUpperCase()) &&
      !samples.has(sample as StyleSampleElement)
    ) {
      samples.set(sample as StyleSampleElement, clean);
    }
  }

  const layout = deriveLayout({
    elements: styles,
    viewport: source.viewport,
    pageSize: source.pageSize,
    css: source.css?.map((sheet) => sheet.text),
    htmlCase,
    clean: value,
  });
  if (layout.truncated) {
    limitations.add("layout_truncated");
  }
  // Tokens are what the page shows on screen: a sheet for print, for a
  // condition such as a dark scheme, or disabled, declares none.
  const tokens = deriveTokens({
    elements: styles,
    css: source.css
      ?.filter((sheet) => appliesOnScreen(sheet.media))
      .map((sheet) => sheet.text),
    htmlCase,
    clean: value,
    cleanText: pageText,
  });
  if (tokens.truncated) {
    limitations.add("tokens_truncated");
  }
  const accessibility = deriveAccessibility({
    nodes: source.accessibility,
    elements: styles,
    ...(source.section === undefined
      ? {}
      : { context: source.section.ancestors }),
    pageScheme,
    clean: value,
  });
  if (accessibility.accessibility === null) {
    limitations.add("accessibility_not_captured");
  } else if (accessibility.truncated || styles !== source.styles) {
    // Contrast and targets are read from the same elements.
    limitations.add("accessibility_truncated");
  }
  const components = deriveComponents({
    elements: styles,
    nodes: source.accessibility,
    clean: value,
    // A section within SVG content is SVG content too.
    withinSvg:
      source.section?.ancestors?.some((element) => element.name === "svg") ??
      false,
  });
  if (components.truncated || styles !== source.styles) {
    limitations.add("components_truncated");
  }
  const states = deriveStates({
    states: source.states,
    elements: styles,
    nodes: source.accessibility,
    components: components.roots,
    clean: value,
  });
  if (states.states === null) {
    limitations.add("states_not_captured");
  } else if (states.truncated || styles !== source.styles) {
    limitations.add("states_truncated");
  }
  const motion = deriveMotion({
    elements: styles,
    running: source.running,
    css: source.css,
    components: components.roots,
    clean: value,
  });
  if (motion.motion.running === null) {
    limitations.add("running_animations_not_captured");
  }
  if (motion.truncated || styles !== source.styles) {
    limitations.add("motion_truncated");
  }
  const network = deriveNetwork({
    capture: source.network,
    page: page.origin,
    locate: (url) => locate(urlParser, strippedUrl(url) ?? ""),
  });
  if (network.network === null) {
    limitations.add("network_not_captured");
  }
  if (network.truncated) {
    limitations.add("network_truncated");
  }

  return {
    schemaVersion: blueprintSchemaVersion,
    kind: "reference",
    id: source.id,
    projectId: source.projectId,
    referenceId: source.referenceId,
    revision: 1,
    target: {
      url: sanitizeUrl(source.url),
      title: title ?? "",
      language: language ?? "",
      viewport: {
        width: source.viewport.width,
        height: source.viewport.height,
      },
      capturedAt: source.capturedAt,
      state: "default",
      section:
        source.section === undefined
          ? null
          : {
              selector: source.section.selector,
              // The section itself matches, whatever the browser counted.
              matches: Number.isSafeInteger(source.section.matches)
                ? Math.max(1, source.section.matches)
                : 1,
              box: boxOf(source.section.box),
            },
    },
    structure: {
      headings: headings.map((heading) => ({
        level: heading.level,
        text: cleanText(heading.text, blueprintLimits.headingLength),
      })),
      landmarks: { elements, roles },
      links: { ...links, sameOriginPaths: [...paths] },
      images,
      forms: { total: forms.total, fields, buttons: forms.buttons },
    },
    style: {
      colors: mostUsed(colors, blueprintLimits.colors),
      fontFamilies: mostUsed(families, blueprintLimits.fontFamilies),
      fontSizes: mostUsed(sizes, blueprintLimits.fontSizes),
      fontWeights: mostUsed(weights, blueprintLimits.fontWeights),
      samples: styleSampleElements.flatMap((element) => {
        const sample = samples.get(element);
        return sample === undefined ? [] : [{ element, ...sample }];
      }),
    },
    layout: layout.layout,
    tokens: tokens.tokens,
    accessibility: accessibility.accessibility,
    components: components.components,
    states: states.states,
    motion: motion.motion,
    network: network.network,
    coverage: {
      pages: 1,
      viewports: [
        { width: source.viewport.width, height: source.viewport.height },
      ],
      states: ["default"],
      notCovered: notCovered.filter(
        (entry) => source.section !== undefined || entry !== "outside_section",
      ),
    },
    limitations: [...limitations].toSorted(),
    provenance: {
      snapshotId: source.snapshotId,
      evidence: source.evidence.map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        sha256: entry.sha256,
      })),
      producer: {
        name: source.producer.name,
        version: source.producer.version,
      },
      derivedAt: source.derivedAt,
    },
  };
}
