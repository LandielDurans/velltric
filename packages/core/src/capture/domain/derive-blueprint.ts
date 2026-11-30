import { ScopeOrigin, type UrlParser } from "../../workspace/index.js";
import {
  type Blueprint,
  type BlueprintLimitation,
  blueprintLimits,
  blueprintSchemaVersion,
  type FormFieldKind,
  formFieldKinds,
  type LandmarkElement,
  landmarkElements,
  type LandmarkRole,
  landmarkRoles,
  notCovered,
  type StyleSampleElement,
  styleSampleElements,
  type StyleValues,
  type UsageCount,
} from "./blueprint.js";
import {
  type DomNode,
  redactedUrl,
  redactSecrets,
  sanitizeUrl,
} from "./sanitize.js";
import type { CaptureLimitation, EvidenceKind, Viewport } from "./snapshot.js";

/** Computed styles of one rendered element, as the browser reports them. */
export interface StyledElement extends StyleValues {
  /** As the browser reports it: uppercase for HTML. */
  readonly name: string;
}

/** What a blueprint is derived from: one snapshot and what it observed. */
export interface BlueprintSource {
  readonly id: string;
  readonly projectId: string;
  readonly referenceId: string | null;
  /** The page URL as the snapshot stores it. */
  readonly url: string;
  readonly viewport: Viewport;
  readonly capturedAt: string;
  /** The main document, unsanitized: every value taken from it is sanitized. */
  readonly document: DomNode;
  /** Computed styles of rendered elements, in document order. */
  readonly styles: readonly StyledElement[];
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

/** Characters of raw text read for a value, beyond its limit: a secret cut
 * at the end of what is read must lie past what is kept. */
const readAhead = 1024;

/** At most `limit` UTF-16 units, never splitting a surrogate pair. */
function cut(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  const code = text.charCodeAt(limit);
  return text.slice(0, code >= 0xdc00 && code <= 0xdfff ? limit - 1 : limit);
}

/** Whitespace collapsed, secrets redacted, then cut to `limit`. */
function cleanText(raw: string, limit: number): string {
  return cut(redactSecrets(raw.replace(/[ \t\n\f\r]+/g, " ").trim()), limit);
}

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
 * Resolves a sanitized link target against `base` as browsers do for `http`
 * and `https`: its origin and path, `"nonHttp"` for another scheme or a
 * redacted URL, `"unknown"` when it cannot be parsed.
 */
function resolveLink(
  target: string,
  base: Location,
  urlParser: UrlParser,
): Location | "nonHttp" | "unknown" {
  if (target === redactedUrl) {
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
    if (lower === base.scheme && !rest.startsWith("//")) {
      // "http:page" is relative to a base of the same scheme.
      return { ...base, path: resolvedPath(base.path, rest) };
    }
    absolute = slashed;
  } else if (slashed.startsWith("//")) {
    absolute = `${base.scheme}:${slashed}`;
  } else {
    return { ...base, path: resolvedPath(base.path, slashed) };
  }

  return locate(urlParser, absolute) ?? "unknown";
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

/** A relative reference resolved against a base path. */
function resolvedPath(basePath: string, reference: string): string {
  if (reference === "") {
    return basePath;
  }
  if (reference.startsWith("/")) {
    return withoutDotSegments(reference);
  }
  const directory = basePath.slice(0, basePath.lastIndexOf("/") + 1);
  return withoutDotSegments(`${directory}${reference}`);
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
// Elements whose subtrees are not HTML: their names mean something else.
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
  | { readonly close: OpenHeading | "title" | "hidden" };

/**
 * Derives a reference blueprint from one snapshot: the structure of its main
 * document and the computed styles of its rendered elements. Pure: every
 * value taken from the page is sanitized as evidence is (URLs lose
 * credentials, query string and fragment; texts have their secrets
 * redacted) and bounded by `blueprintLimits`. The tree is walked without
 * recursion, and the work is linear in the document and the styles.
 */
export function deriveBlueprint(
  source: BlueprintSource,
  urlParser: UrlParser,
): Blueprint {
  const limitations = new Set<BlueprintLimitation>(source.limitations);
  const pageUrl = sanitizeUrl(source.url);
  const page = locate(urlParser, pageUrl) ?? nowhere;
  let linkBase: Location = page;

  let title: string | undefined;
  let titleText = "";
  let language: string | undefined;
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

  const pending: Task[] = [{ node: source.document, foreign: false }];
  for (let task = pending.pop(); task !== undefined; task = pending.pop()) {
    if ("close" in task) {
      if (task.close === "title") {
        inTitle = false;
        title ??= cleanText(titleText, blueprintLimits.titleLength);
      } else if (task.close === "hidden") {
        hiddenDepth -= 1;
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
      if (
        inTitle &&
        titleText.length < textLimit(blueprintLimits.titleLength)
      ) {
        titleText += node.value.slice(
          0,
          textLimit(blueprintLimits.titleLength),
        );
      }
      for (const heading of openHeadings) {
        if (heading.text.length < textLimit(blueprintLimits.headingLength)) {
          heading.text += node.value.slice(
            0,
            textLimit(blueprintLimits.headingLength),
          );
        }
      }
      continue;
    }
    if (node.kind !== "element" && node.kind !== "document") {
      continue;
    }

    let childForeign = foreign;
    if (node.kind === "element") {
      const name = htmlName(node);
      if (foreignRoots.has(name)) {
        childForeign = true;
      }

      if (!foreign) {
        if (hiddenContent.has(name)) {
          hiddenDepth += 1;
          pending.push({ close: "hidden" });
        }
        if (name === "HTML" && language === undefined) {
          language = cleanText(
            attribute(node, "lang") ?? "",
            blueprintLimits.languageLength,
          );
        }
        if (name === "TITLE" && title === undefined && !inTitle) {
          inTitle = true;
          titleText = "";
          pending.push({ close: "title" });
        }
        if (name === "BASE" && linkBase === page) {
          const href = attribute(node, "href");
          if (href !== undefined) {
            const resolved = resolveLink(sanitizeUrl(href), page, urlParser);
            // Relative links resolve against the base, on whatever origin it
            // has; one that is not http makes them leave the page's origin.
            linkBase = typeof resolved === "string" ? nowhere : resolved;
          }
        }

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
          links.total += 1;
          const link = resolveLink(sanitizeUrl(href), linkBase, urlParser);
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
              (fieldKinds.has(type) && type !== "select" && type !== "textarea"
                ? type
                : "text") as FormFieldKind
            ] += 1;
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

  // Styles: how many rendered elements use each value.
  const styles =
    source.styles.length > blueprintLimits.styledElements
      ? source.styles.slice(0, blueprintLimits.styledElements)
      : source.styles;
  if (styles !== source.styles) {
    limitations.add("styles_truncated");
  }
  const value = (raw: string) =>
    cleanText(
      cut(raw, textLimit(blueprintLimits.styleValueLength)),
      blueprintLimits.styleValueLength,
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

    // HTML elements only: their names are uppercase, unlike SVG's `a`.
    const sample = element.name.toLowerCase();
    if (
      sampleElements.has(sample) &&
      element.name === element.name.toUpperCase() &&
      !samples.has(sample as StyleSampleElement)
    ) {
      samples.set(sample as StyleSampleElement, clean);
    }
  }

  return {
    schemaVersion: blueprintSchemaVersion,
    kind: "reference",
    id: source.id,
    projectId: source.projectId,
    referenceId: source.referenceId,
    revision: 1,
    target: {
      url: pageUrl,
      title: title ?? "",
      language: language ?? "",
      viewport: {
        width: source.viewport.width,
        height: source.viewport.height,
      },
      capturedAt: source.capturedAt,
      state: "default",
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
    coverage: {
      pages: 1,
      viewports: [
        { width: source.viewport.width, height: source.viewport.height },
      ],
      states: ["default"],
      notCovered: [...notCovered],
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
