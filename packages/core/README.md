# @velltric/core

Domain and application logic for Velltric. This package has no runtime dependencies and must stay independent of transports, databases, browser automation, UI frameworks and platform APIs (ADR-001).

The independence is enforced, not only documented:

- `tsconfig.base.json` compiles with `types: []` and without DOM libraries, so Node.js and browser globals do not type-check.
- `eslint.config.js` rejects imports of `node:*` modules and of infrastructure or UI packages from `packages/core/src`.

## Layout

Code is grouped by logical module (ADR-002) and, inside a module, by layer. A folder is added only when an implementation needs it.

```text
src/
  index.ts              package entry point
  workspace/
    index.ts            public surface of the Workspace module
    domain/             entities and value objects
    application/        use cases and the ports they need
  capture/
    index.ts            public surface of the Capture module
    domain/
    application/
  jobs/
    index.ts            public surface of the Jobs module
    domain/
    application/
```

Three modules exist: Workspace, Capture and Jobs, each with a domain layer and an application layer. Capture uses Workspace, and Jobs uses both, only through their public surfaces; jobs are a cross-cutting capability that coordinates the others. The application layer defines the ports it needs; `@velltric/infrastructure` implements them.

## Workspace: Project

`Project` is the isolated unit of work. The implemented rules are:

- A project has a logical identity that is assigned once and supplied from outside the domain.
- A project identifier is a UUID version 7 (RFC 9562). `ProjectId` accepts only the canonical lowercase textual form of a UUID v7. Any other value is rejected, including uppercase forms and other UUID versions. Values are not normalized.
- Accepting lowercase only is a project rule: RFC 9562 allows any letter case. The RFC 9562 variant is enforced together with the version, so the first digit of the fourth group must be `8`, `9`, `a` or `b`.
- The core never generates identifiers. It obtains them through the `ProjectIdSource` port, and it reads no timestamp and no ordering from them.
- The identity never depends on mutable attributes. Projects may share a display name, and renaming keeps the identity.
- Two `Project` instances denote the same project when their identities are equal.
- `ProjectName` trims surrounding whitespace and rejects blank names. No length, character-set or uniqueness rule applies.

## Workspace: project use cases

The application layer creates, reads and lists projects. Each use case is a function that receives its ports as explicit arguments and returns domain objects.

| Use case        | Input          | Result                                                                       |
| --------------- | -------------- | ---------------------------------------------------------------------------- |
| `createProject` | A display name | The new project, stored under an identifier taken from the identifier source |
| `getProject`    | A `ProjectId`  | The project with that identifier                                             |
| `listProjects`  | None           | Every stored project, with no ordering or pagination guarantee               |

Failures are thrown, never reported through a fabricated value:

| Error                      | Raised when                                                       |
| -------------------------- | ----------------------------------------------------------------- |
| `WorkspaceValidationError` | An input cannot become a valid domain value                       |
| `ProjectNotFoundError`     | `getProject` finds no project with the identifier                 |
| `DuplicateProjectIdError`  | The store already holds a project with the identifier being added |

`ProjectNotFoundError` and `DuplicateProjectIdError` are separate types and are not validation errors. Both carry the identifier as `projectId` and keep it out of their message.

### Ports

The Workspace module owns the ports its use cases need. They are expressed only in domain types. Their behavioral contracts are documented next to their definitions, in `src/workspace/application/project-id-source.ts` and `src/workspace/application/project-store.ts`, so that a future adapter can be tested against them. In summary:

`ProjectIdSource` supplies the identifier of each new project:

- Every call returns a `ProjectId`.
- A source never returns the same identifier twice.

`ProjectStore` holds projects:

- `add` stores a project. When a project with the same identifier is already stored, it fails with `DuplicateProjectIdError` and never overwrites.
- `findById` returns the project with the given identifier, or `undefined` when there is none.
- `list` returns every stored project exactly once, as a snapshot, in an unspecified order.

### Known limitations

- The use cases perform no authorization. They are not exposed through any transport and must not be until authorization exists.
- The ports are implemented in `@velltric/infrastructure` (`SqliteWorkspaceDatabase`, the identifier sources and `WhatwgUrlParser`). The core does not depend on that package.
- Nothing wires the use cases to those implementations yet.
- Ports and use cases are synchronous, because the SQLite driver chosen in ADR-008 is synchronous. The exceptions are `HostResolver`, which resolves names, and the `grantScope` and `checkScope` use cases that use it.
- Listing is unbounded: it returns every stored project.

## Workspace: references

A `Reference` is an application observed for a project: its entry URL and its role. Registering one records what will be observed. It grants no navigation scope and never contacts the URL.

- `ReferenceId` has the same rules as `ProjectId`: a canonical lowercase UUID version 7, supplied through the `ReferenceIdSource` port.
- `ReferenceRole` is `primary` or `complementary`. A project has at most one primary reference.
- `ReferenceUrl` must be:
  - absolute `http` or `https`, with a host;
  - without user name, password, query string or fragment;
  - at most 2048 characters long.

  It is normalized (scheme and host in lowercase, default port removed, path kept), and a rejected URL is never echoed in an error message.

- The core has no URL API, so the `UrlParser` port splits text into `UrlParts`, and `ReferenceUrl.from` applies the rules to those parts.

| Use case         | Input                              | Result                                                |
| ---------------- | ---------------------------------- | ----------------------------------------------------- |
| `addReference`   | A `ProjectId`, URL text and a role | The new reference                                     |
| `listReferences` | A `ProjectId`                      | That project's references only, in no specified order |

- **Missing project:** both use cases fail with `ProjectNotFoundError`.
- **Second primary reference:** fails with `PrimaryReferenceExistsError`, raised by the `ReferenceStore` as one step with the insertion.
- **Duplicate identifier:** fails with `DuplicateReferenceIdError`.

The URL is validated first, so an invalid URL has no effect. The contracts of `ReferenceStore`, `ReferenceIdSource` and `UrlParser` are documented next to their definitions.

## Workspace: authorized scope

A `ScopeGrant` authorizes navigation, for one project, within one exact origin and path prefix. Nothing is reachable without a grant. The rules are recorded in ADR-012.

- `ScopeGrantId` has the same rules as `ProjectId`, supplied through the `ScopeGrantIdSource` port.
- `ScopeOrigin` is scheme (`http` or `https`), host and port, normalized like reference URLs. A grant's origin text may have no path other than `/`, no credentials, query string or fragment, no whitespace or backslash, and no trailing dot in the host, checked on the text as written. There are no wildcards.
- `ScopePathPrefix` starts with `/`, is made of URL path characters and percent escapes, has no empty, `.` or `..` segment, and loses a trailing slash. It covers a path on segment boundaries: `/app` covers `/app` and `/app/x`, not `/apples`. Below a prefix other than `/`, a path with an ambiguous segment (`%2F`, `%5C`, a backslash, or `.` or `..` hidden behind percent-encoding or a `;` parameter) is never covered, and a prefix with such a segment is refused.
- `classifyHost` and `classifyAddress` sort destinations into `public`, `private` (allowed only by a grant with `allowPrivateNetwork`) and `always_denied` (never allowed). IPv6 forms that embed an IPv4 address take its class.

| Use case           | Input                                                     | Result                                |
| ------------------ | --------------------------------------------------------- | ------------------------------------- |
| `grantScope`       | A `ProjectId`, origin text, optional prefix, private flag | The new grant                         |
| `listScopeGrants`  | A `ProjectId`                                             | That project's grants only, unordered |
| `revokeScopeGrant` | A `ProjectId` and a `ScopeGrantId`                        | Nothing; the grant is deleted         |
| `checkScope`       | A `ProjectId` and URL text                                | A `ScopeDecision`                     |

- **Granting** validates the origin and prefix, checks the project, then applies the destination policy: an always-denied destination, a private one without the flag, or a name that does not resolve fail with `ScopeGrantRefusedError`, whose `reason` is `always_denied_destination`, `private_network_not_allowed` or `unresolvable_host`. An identical grant fails with `ScopeGrantExistsError`.
- **Revoking** a grant that is not in the project fails with `ScopeGrantNotFoundError`.
- **Checking** returns `{ allowed: true, reason: "granted", addresses }` or `{ allowed: false, reason }`. It denies, in this order, an invalid URL, a trailing dot, an always-denied literal, a URL no grant covers, and a destination that no covering grant allows. The order of the grants never matters. The query string and fragment are ignored.
- **Resolution.** A host that is not an IP literal or a `localhost` name is resolved through the `HostResolver` port, only after a grant matches when checking. Every resolved address must be allowed; an answer that is not an address is never allowed. The returned addresses are those checked (loopback for `localhost` names), so navigation can connect only to them.
- A missing project fails with `ProjectNotFoundError`. No error message repeats a URL or origin.

The use cases cannot tell who calls them. Only the daemon's admin credential and the CLI's confirmation keep agents from granting scope; see ADR-012 for the residual risks.

## Capture: browser sessions and navigation

A session is an isolated browser, with one tab, for one project. `SessionManager` holds the open sessions in memory; nothing is persisted.

- `SessionId` has the same rules as `ProjectId`, supplied through the `SessionIdSource` port.
- At most `sessionLimit` (4) sessions are open at once, counting those still starting (`SessionLimitReachedError`). `expireIdle` closes sessions unused for `sessionIdleTimeout` (15 minutes) and not busy, using the `Clock` port. `closeAll` ends every session.
- Calls on one session run one at a time. Calls accepted before `close` finish before the browser stops; later ones fail with `SessionNotFoundError`.
- **Navigation.** `navigate` checks the URL with `checkScope` before the browser is touched; a denial fails with `NavigationBlockedError` and its reason. After the page loads, the final URL and every redirect hop are checked with `matchScope`; a page reached outside the scope is cleared and the navigation fails the same way. A network failure or timeout is `NavigationFailedError`. The result is the final URL without query string or fragment, the HTTP status, whether a redirect happened, and how many requests the scope refused.
- **The `Browser` port.** `open` receives a `ScopeGate` built by the core for the session's project: `checkUrl` and `checkConnection` give scope decisions (with the addresses to connect to) for a full URL and for a host and port, and `covers` tells whether a grant covers a URL without resolving it. The gate reads the current grants each time, so a revocation applies to the next connection or request, and it denies instead of throwing. The browser adapter must send every connection through the gate and check every request with `covers`. `BrowserUnavailableError` reports a missing browser.

Workspace offers the two functions the gate needs: `matchScope`, the grants covering a URL without resolution, and `checkScopeConnection`, the decision for a tunnel to a host and port, where a grant of an `http` or `https` origin with that host and port counts and the path prefix does not.

## Capture: snapshots and sanitized evidence

`SessionManager.capture` observes the page loaded in a session as it is, in the session's call queue, and stores a `Snapshot` (page URL without query string, viewport, time, completeness, limitations) with up to three `Evidence` records: `screenshot` (PNG), `dom` (HTML) and `css`.

- The page must still be covered by the scope (`CaptureNotInScopeError` otherwise); nothing is stored then.
- The `Browser` port's `capture` collects a `RawCapture` without running code in the page; it is untrusted and is sanitized here before anything is stored.
- `sanitizeDocument` rebuilds HTML from the structured document and starts it with `evidencePolicy`, a content security policy under which the opened evidence fetches nothing, submits no form and runs nothing. It removes comments, the content of scripts, `noscript` and text areas, inline event handlers, `nonce`, `integrity` and `srcdoc`, script sources, `base` targets, the sources of frames and objects, SVG animation values, and input values other than buttons. It empties attributes and `meta` contents whose names suggest a secret, sanitizes URLs (credentials, query string and fragment removed; `javascript:`, `data:`, `blob:` and similar replaced), sanitizes `style` as CSS, escapes everything it writes, and drops elements and attributes whose names HTML cannot carry. It reports frames and canvases, which the evidence does not show.
- `sanitizeCss` reads CSS with a single-pass tokenizer that follows CSS Syntax Level 3 (line breaks normalized; comments, strings and escapes recognized together; names decoded and compared in ASCII lowercase; brackets, parentheses and braces matched as CSS matches them) and sanitizes the targets of `url(...)`, `src(...)`, `@import` and the strings of `image-set()`, and every other string a page could substitute into a URL: any string but those directly in the value of a text property such as `content` and those of attribute selectors. Inside a `style` element, every `<` and `&` is written as a CSS escape, since SVG and MathML read style content as markup. Attribute values containing `(` (SVG presentation attributes such as `fill`) are sanitized as CSS too.
- `redactSecrets` replaces e-mail addresses, JSON Web Tokens, runs of 32 or more hexadecimal digits, and runs of 32 or more base64 characters mixing digits and both letter cases with `[redacted]`. It is a heuristic.
- Each sanitization step is a single forward scan or a pattern without backtracking, and the document is serialized without recursion; tests sanitize several megabytes of hostile input, and a 100 000-level document, in well under a second each. Raw HTML or CSS over four times its evidence limit is not sanitized at all, and the page must be in scope both before and after collection.
- Evidence over its size limit (20 MB screenshot, 10 MB HTML or CSS) is not stored and makes the snapshot partial. Content is published to the `ArtifactStore` (by SHA-256) before the `SnapshotStore` records the snapshot and its evidence.
- `listSnapshots` (newest first, at most 100), `getSnapshot`, `getEvidence` and `readEvidence` read them back; `readEvidence` returns content that callers must present as untrusted data.

## Capture: reference blueprints

Each capture also derives a `Blueprint` (schema version 6, `kind: "reference"`), stored with the snapshot by `SnapshotStore.addSnapshot`; `CaptureResult.blueprint` is `undefined` when none could be derived, and the snapshot then records `blueprint_not_derived`. Schema version 2 (`BlueprintV2`) adds `layout` to the fields of version 1 (`BlueprintV1`), version 3 (`BlueprintV3`) adds `tokens`, version 4 (`BlueprintV4`) adds `accessibility`, version 5 (`BlueprintV5`) adds `components`, and version 6 (`BlueprintV6`) adds `states`; a blueprint stored as version 1 to 5 is read and returned as it is, never derived again (`blueprintSchemaVersions`).

- `deriveBlueprint` is a pure function over the collected document, the computed styles, boxes and parents of rendered elements and whether each holds text of its own (`RawCapture.styles`, for `computedStyleProperties`), the size of the page, its sanitized style sheets, the nodes of its accessibility tree without their names (`RawCapture.accessibility`) and the snapshot's metadata. It walks the tree without recursion and is linear, apart from ranking containers; it is bounded by `blueprintLimits`.
- Every value taken from the page is sanitized as evidence is: URLs through `sanitizeUrl`, texts through `redactSecrets`, cut without splitting a surrogate pair. Texts are read with whitespace collapsed and control characters left out, so padding cannot push part of a secret past what is redacted; in headings and the title, a `br` element and the start and end of a block element (`div`, `p`, `li`, `section` and the like) separate words, as browsers show them, while inline elements such as `span` and `em` do not. Text inside `script`, `style`, `noscript`, `template` and `textarea` is ignored, and so are names inside SVG and MathML, except HTML inside an SVG `foreignObject`. The structure reflects the markup, including elements a stylesheet hides.
- Fields: `target` (URL, title, language, viewport, capture time, `state: "default"`); `structure` (headings, at most 200 of at most 200 characters; landmark elements, and the landmark roles written in `role` attributes, without the implicit roles of elements; links as total, same origin, other origin and not `http`, with at most 100 distinct same-origin paths resolved by the URL parser against the page or its first `base` with an `http` or `https` URL, which applies to every link as in browsers; images and those without `alt`; forms, field types as browsers read them, and buttons, never names or values); `style` (the 16 most used colors, 8 font families, 12 font sizes and 8 font weights by rendered element, and the computed values of `body` and the first `h1`, link and button, by HTML name: uppercase in HTML documents, lowercase in XHTML); `layout`, `tokens`, `accessibility` and `components` (below); `states` (below); `coverage` and `notCovered`; `limitations`, which add `headings_truncated`, `links_truncated`, `styles_truncated`, from version 2 `layout_truncated`, from version 3 `tokens_truncated`, from version 4 `accessibility_not_captured` and `accessibility_truncated` from version 5 `components_truncated` and in version 6 `states_not_captured` and `states_truncated` to the snapshot's; `provenance` (snapshot, evidence identifiers and digests, producer, derivation time).
- `layout`, derived by `deriveLayout` from the same rendered elements, holds bounded summaries, not a box for every element:
  - `page`: the width and height of the page's scrollable area, in whole CSS pixels rounded up, and `horizontalOverflow` when it is wider than the viewport.
  - `regions`: in document order, at most 30, every rendered `header`, `nav`, `main`, `aside`, `footer`, `section` and `form` element and the first rendered `h1`, by HTML name (a lowercase name in an HTML document is foreign, as in SVG), each with its box (`x`, `y`, `width`, `height`: whole CSS pixels in page coordinates, within `blueprintLimits.coordinate`), `display` and `position`.
  - `display` counts rendered elements by `display` (`displayValues`, then `other`), and `positioned` by `position` (`positionValues`: `relative`, `absolute`, `fixed`, `sticky`).
  - `containers`: the 20 largest flex and grid containers by area, then in document order, each with its element name, box, `display`, flex `direction` and `wrap` (`null` for a grid), the number of column and row tracks of its resolved grid templates (for a subgrid, the tracks it spans; `null` for flex), row and column gaps, `justify-content`, `align-items`, and how many rendered children it has, counted through elements that are not rendered themselves, such as those with `display: contents`.
  - `spacing`: the 12 most used margin, padding and gap values, each side counting once; `0px`, `0`, `auto` and `normal` add no space and are left out, gaps count only on flex and grid containers, and margins are computed values, so an `auto` margin appears in pixels.
  - `breakpoints`: the widths that the `@media` rules of the sanitized style sheets declare, read by `declaredBreakpoints`: each `min-width` and `max-width` feature, and each `width` compared in range syntax (`width >= 48em` declares a minimum), in `px`, `em` or `rem`, with how many conditions declare it. They are declared, not observed. At most 20 are kept, the most declared, then listed smallest first (`em` and `rem` as 16 pixels; at the same width, a maximum before a minimum). Numbers may have a sign or an exponent, as CSS allows, and keep at most four decimals; units are lowercase; other units, `calc()`, escaped names, the conditions of `@import`, and widths of zero or of 100 000 and more are not read. Each style sheet is read once, from its start, as CSS reads it: comments and strings hold no rule, `<!--` and `-->` are ignored, `@media` counts only where a statement starts, and at most 1 000 distinct widths are counted. Style sheets too large to sanitize are not read, which records `layout_truncated`, since their breakpoints are unknown; sanitized ones too large to store as evidence still are read.
  - No class names, identifiers or selectors, no boxes of other elements, no stacking order, transforms or overlap. A list cut at its bound records `layout_truncated`, and so does deriving from only the first 50 000 rendered elements. Every value taken from the page is sanitized and bounded as style values are; a container's element name is redacted as the page wrote it, then its ASCII letters are lowercased.
- `tokens`, derived by `deriveTokens` from the same rendered elements and the sanitized style sheets, are the values the page uses, counted and grouped by what they style. They are observed, never named, merged or inferred:
  - `colors`: `text` (the `color` of each element), `background` (background colors, leaving out transparent ones and those of alpha zero) and `border` (the colors of the sides drawn with a nonzero width, transparent ones left out, each color once per element; a side whose style is `none` computes a width of zero). At most 16 of each, most used first. An opaque sRGB color, computed as `rgb(r, g, b)`, is written `#rrggbb` (`paletteColor`); one with transparency or in another color space is kept as computed. Similar shades are not merged.
  - `typography`: the 12 most used combinations of font family, size, weight, line height and letter spacing, with how many rendered elements use each and which of `textStyleElements` (`body`, `h1` to `h6`, `p`, `a`, `button`, `li` and `label`, by HTML name) use it.
  - `spacing`: one scale of the positive pixel values of margins, paddings and the gaps of flex and grid containers, each side counting once: the 16 most used, then smallest first. `layout.spacing` keeps its lists by kind.
  - `radii`: the 12 most used corner radii, square corners left out: as `border-radius` writes them: one radius when the four corners are equal, otherwise the four, top left first, with the vertical radii of elliptical corners after a slash, as in `8px / 4px`; a corner with a zero radius either way is square (`radiusValue`). `borderWidths`: the 8 most used nonzero border widths, each side counting once. `shadows`: the 8 most used `box-shadow` values, `none` left out.
  - `customProperties`: at most 100 custom properties that the sanitized style sheets declare on the root, read by `declaredCustomProperties` from the sheets that apply on screen whatever the page's state (no `media`, an empty one, or a list with `all` or `screen` alone, `only` before it or not; not a sheet for print, for a condition such as a dark scheme, or a disabled one, though breakpoints and evidence still read every sheet): in rules whose every selector is `:root`, `html` or `:host`, one of them `:root` or `html` (`:host` alone names no element of a document), at the top level of a sheet or inside valid `@layer` blocks (at most 64 layers deep, by nesting or dotted names), never inside `@media`, `@supports` or another at-rule, nor in a nested rule (`& {}` or an `@layer` inside `:root` is not read). They come in the order first declared, across the sheets in document order, each with the value that wins the cascade among these declarations: an important one over a normal one; then the later layer, a declaration outside a layer winning over that layer's sublayers and every layer, in the reverse order for important ones, with layers ordered across the sheets as `@layer` blocks and statements first name them; then `:root` over `html`; then the later one. Layers are ordered as the `@layer` statements and blocks read here, and `@import` rules with a layer, first name them; a layer first named inside `@media`, `@supports` or a nested rule is ordered when it is next named. The value is kept as written but without comments, `!important` or the space around it; `var()` is not resolved. A name is `--` then ASCII letters, digits, `-` or `_`, at most 100 characters; any other name is skipped, and so is one that redaction would change. Each sheet is tokenized as CSS does, in linear time: comments, strings and unquoted `url()` hold no rule, brackets nest so a closer ends only the block it closes, a declaration is dropped, as CSS drops it, when it holds a string broken by a line, a bad URL, a closer that matches no opener, or a `!` outside brackets other than that of a final `!important`, only CSS whitespace counts as space, a byte order mark at the start is skipped, `<!--` and `-->` are ignored before a top-level rule, and a qualified rule's selectors run up to its block. Escapes are not decoded, so a selector, layer or name written with them is skipped.
  - A list cut at its bound records `tokens_truncated`, and so do deriving from only the first 50 000 rendered elements and style sheets too large to sanitize, whose custom properties are unknown. Every value taken from the page is sanitized and bounded as style values are.
- `accessibility`, derived by `deriveAccessibility`, is what Chromium's accessibility tree exposes, with estimated text contrast and target sizes: observations, not a conformance audit. It is `null` when the tree was not read (`accessibility_not_captured`). The browser adapter passes only the nodes of `accessibilityRoles`, joined to their elements, in document order (`AccessibleNode`: role, where the name came from or `null`, heading level, element name, position among the rendered elements); accessible names never reach the core.
  - `roles`: nodes by computed role: the landmarks `banner`, `navigation`, `main`, `complementary`, `contentinfo`, `region`, `form` and `search`; `heading`, `link`, `button` and `image`; the form controls (`formControlRoles`: `textbox`, `searchbox`, `checkbox`, `radio`, `combobox`, `listbox`, `slider`, `spinbutton`, `switch`); `dialog`, `list`, `table`, `tablist`, `tab`, `menu` and `menuitem`. `genericWidgets`: the interactive roles (`widgetRoles`: `link`, `button`, the form controls, `tab`, `menuitem`) on `div` and `span` elements.
  - `names`: for the roles that need a name (`namedRoles`: `link`, `button`, `image`, the form controls, `dialog`, `tab`), how many are named and unnamed by role, where the names came from (`nameSources`: `contents`, `attribute` for `aria-label`, `alt`, `title` or `value`, `related_element` for a `<label>`, `aria-labelledby` or a caption, `placeholder` alone, `other`), and the first 20 unnamed nodes with their role, element name and box, or `null` when the element has no box.
  - `headings`: headings by level from the tree, so `role="heading"` with `aria-level` counts (`levels`, 1 to 6, the last counting deeper levels too), and how many are more than one level below the heading before them, the first excepted. `structure.headings` still lists them from the markup.
  - `contrast`: for each rendered element with a text node of its own that is visible and not fully transparent, the WCAG 2 contrast ratio (`contrastRatio`) of its color with the background behind it: its own background color if opaque, otherwise blended over its nearest rendered ancestor's, down to a white canvas. It is unknown, and counted as such, behind a background image or gradient of the element or of an ancestor whose background shows through, under an opacity below 1 of the element or an ancestor, inside SVG, whose text is painted with `fill` over sibling shapes, on a canvas painted dark (`darkCanvas`: the root's `color-scheme` or, when it is `normal`, the page's first `color-scheme` meta element supports `dark` but not `light`; a capture prefers light), or when a color is not computed as `rgb()` or `rgba()` (`parseColor`), the font size is not in pixels or the weight is not a number. Text is large at 24 pixels, or at 18.66 pixels with a weight of 700 or more (`isLargeText`); the thresholds are 4.5:1 and 3:1 (`contrastThresholds`). It gives how many elements were checked and unknown, how many fall below by size, and the 20 lowest ratios below, with the element, box, text and background colors as `#rrggbb`, the ratio rounded down to two decimals, the font size and weight. Elements drawn over others that are not their ancestors are read against their ancestors.
  - `targets`: interactive nodes whose element's box is narrower or lower than 24 CSS pixels (`targetSize`), by role, links displayed `inline` apart, with the first 20 and their boxes. Nodes without a box are not counted, and the spacing exception is not checked.
  - Nodes beyond 50 000 (`blueprintLimits.accessibleNodes`), or deriving from only the first 50 000 rendered elements, record `accessibility_truncated`; examples are bounded, counts are complete. Element names are redacted as the page wrote them, then their ASCII letters are lowercased.
- `components`, derived by `deriveComponents`, are the structures the page repeats, inferred from element names: not components of its source. The browser adapter passes each rendered element's `class` attribute with its styles (`ComponentElement.classes`).
  - The shape of a rendered element is its name and the shapes of its rendered children, in order, a run of children of the same shape counted once (`ul > (li+)`); an `svg` element is a leaf, and elements inside it are never instances. Shapes are interned in one pass, last element first.
  - A shape is a component when it has at least two elements and at least three instances (`blueprintLimits.componentInstances`), and at least one instance lies outside every instance of a larger component; shapes are taken by size, largest first, then by first instance, and the subtrees of each kept one are marked in a Fenwick tree. Shapes match exactly apart from repeated children: a variant with an extra child is another shape.
  - `found` counts them; `items` lists at most 20 (`blueprintLimits.components`), ranked by instances times elements (the elements of all their instances together, SVG content included), then by first instance, each with `id` (`component-1`, …), `element`, `role` (the accessibility role every instance's root has, or `null`), `outline` (`article > (img, h3, p+)`, at most 200 characters, cut with `…`), `classes`, `instances`, `elements` (least and most elements per instance, SVG content included), `parents` (distinct parents by display: `grid`, `flex`, `other`), `width` and `height` (least and greatest), `boxes` (the first 5 instances) and `styles`: the root's background color and text color (as `#rrggbb` when opaque), font size and weight, padding and border width (as their shorthand, `sidesShorthand`), corner radius and shadow, each the value every instance shares or `null`.
  - `classes` holds the class names every instance's root has, in the first root's order, at most 3 (`blueprintLimits.componentClasses`): each a letter, then letters, digits, `-` or `_`, at most 32 characters (`className`), without a run of three digits, and unchanged by redaction. Redaction only acts on runs of 32 characters or more, so the digit rule does most of the filtering; a shorter token without three digits in a row, shared by every root, passes. No text, link, identifier or other attribute is recorded.
  - More components than listed, or deriving from only the first 50 000 rendered elements, record `components_truncated`.
- `states`, derived by `deriveStates`, are what forcing `hover` and `focus` (`elementStates`) on the page's interactive elements shows. The browser adapter forces them, as `RawCapture.states` (`StatesCapture`) describes, and passes each state's observation (`StateObservation`): the styled elements whose `stateProperties` differ from the default, with their values before and after, and the boxes of the elements rendered only in the state. The adapter keeps only what the state alone explains (see the infrastructure package).
  - `stateTarget` decides the targets, by element name and attributes: links and areas with `href`, buttons, form fields but hidden inputs, `summary` and elements with `tabindex` take focus; a disabled control and an element whose first `role` token is among `widgetRoles` are only hovered. At most 500 (`blueprintLimits.stateTargets`), in document order; `targets` and `focusable` count them.
  - Each state has `changed`, the elements whose visual properties change, and at most 30 `groups` (`blueprintLimits.stateGroups`) of elements that change the same way, ranked by elements, then by first element, no more than 32 KiB of them in JSON (`blueprintLimits.stateBytes`), so that the states keep the blueprint within its 256 KiB: `element`, `role` (the first known accessibility role of the element, or `null`), `component` (the listed component whose instance roots they are, from `deriveComponents`' `roots`, or `null`), `elements`, up to 5 `boxes` (`blueprintLimits.stateBoxes`) in document order, and `changes`, each a `property` of `stateChangeProperties` with its value `from` and `to`. Colors are written as the palette writes them, border widths and radii as their shorthands, and every `url(…)` of a background image is left empty; values are cleaned like every computed value and compared cleaned. A border color counts only when a border is drawn before or after, and an outline's color and width only when an outline is. An element a state hides is not recorded, and a background image that changes only its URL shows no change.
  - `revealed` counts the elements rendered only in the state, with up to 5 boxes in document order.
  - More targets or groups than listed, or groups past the bytes a state may take, or deriving from only the first 50 000 rendered elements, record `states_truncated`; states that were not captured are `null` with `states_not_captured`.
- `reportedOrigins` turns the origins a browser reports for refused requests into what a navigation lists: only `http` and `https` origins, lowercase, secrets redacted, distinct, at most `blockedOriginLimit` (10).
- `referenceId` is the project's reference on the page's origin whose path is the longest prefix of the page's path at a segment boundary, or `null`.
- `parseBlueprint` accepts exactly schema version 1 to 6 within its bounds: a version 1 blueprint without `layout`, `tokens`, `accessibility`, `components` or their limitations, a version 2 one without `tokens`, `accessibility`, `components` or their limitations, a version 3 one without `accessibility`, `components` or their limitations, a version 4 one without `components` or its limitation, a version 5 one without `states` or their limitations. Components are numbered by rank, list no more boxes than instances or 5, and count each parent once by display; state groups list their changes in order, each to another value, as many boxes as their elements or 5, and no more elements than changed. It raises `CaptureValidationError` (`invalid_blueprint`) otherwise; the capture validates what it derives, and refuses one over 256 KiB of JSON.
- `getProjectBlueprint` (the newest, or that of one of the project's snapshots, either at a viewport when one is given, a name or a size; `UnsupportedViewportError` for another) and `getBlueprint` read them back; `BlueprintNotFoundError` when there is none. Their texts are untrusted page data.
- `blueprintMarkdown` renders a blueprint as Markdown, for reading; it is never stored. It opens with a notice that its texts, element names, class names, custom property names, component outlines and layout, token, contrast and state values included, come from a page and are untrusted data, then has fixed sections: target, coverage (with what it does not cover and the limitations), structure (headings as a nested list, each at most one level below the one before it, landmarks, links, images and forms), style (colors, fonts, sizes, weights, samples), layout (page size and overflow, display and position counts, regions, containers, spacing and breakpoints; for a blueprint of schema version 1, a line saying it has none), design tokens (colors by role, text styles, the spacing scale, radii, border widths, shadows and custom properties; for a blueprint of schema version 1 or 2, a line saying it has none), accessibility (a line saying these are observations from Chromium's accessibility tree and not a conformance audit, then roles, ARIA widgets on generic elements, names, heading levels, contrast and targets with their examples; a line saying the tree was not read when it is `null`, and for a blueprint of schema version 1 to 3, a line saying it has none), components (a line saying they are inferred from structures the page repeats and are not components of its source, how many are listed and found, then each with its outline, counts, root element, role and classes, sizes, shared and differing styles and first boxes; for a blueprint of schema version 1 to 4, a line saying it has none), states (a line saying they were forced by the browser on the interactive elements, with no input event and no script, the targets, then for hover and focus how many elements changed, each group with its element, role, component, changes and first boxes, and the revealed elements; a line saying they were not captured when `null`, and for a blueprint of schema version 1 to 5, a line saying it has none) and provenance. Titles and headings go through `markdownText`, which collapses whitespace, escapes every ASCII punctuation character but `<` and `&` with a backslash, writes `<` and `&` as entities and puts a zero-width space in what GitHub-flavored Markdown would link on its own (`www.`, `://`, `@`); URLs, paths, language and style values go through `markdownCode`, a code span whose fence is longer than any run of backticks inside.

## Deletion

Deleting is the person's act; callers must have their authority (the daemon requires the admin token).

- `deleteProject` (Workspace) removes a project with everything every module stored for it, through generic ports: `ProjectActivity` says whether it is in use (`ProjectInUseError`, deleting nothing), `ProjectEraser` deletes in one transaction and returns the digests its evidence referred to, and `StorageReclaimer` releases them.
- `deleteSnapshot` (Capture) removes a snapshot with its evidence records and blueprint, then releases the content no remaining evidence refers to through `ArtifactStore.release`. Jobs that name it keep their record.
- `ArtifactStore` gains `release`, which never fails and keeps content published very recently, `sweep`, for the start, and `usage`. `ScanJobs.hasUnfinished` tells whether a project has a job queued or running.

## Jobs: scans

`ScanJobs` runs scans as jobs in the daemon's process and records every change of their state in a `JobStore`, so status outlives the process; the work itself does not resume.

- **Submission** (`submit`): `planScan` turns the profile and viewports into the job's plan (see below), the project must exist, the session must be open and belong to it (`SessionNotFoundError`), at most `jobLimits.queued` (20) jobs may wait (`JobQueueFullError`), and the URL must be covered by the scope (`NavigationBlockedError`), all before anything is queued. The job's `targetUrl` keeps no query string or fragment; the full URL lives only in memory while the job waits or runs.
- **Profiles and plans** (`planScan`): `quick`, the default, observes `desktop`; `deep` observes `mobile`, `tablet` and `desktop` (`profileViewports`); `custom`, implied when viewports are given, observes them. Another profile, `basic` included, raises `UnsupportedProfileError`; viewports with `quick` or `deep`, or none with `custom`, raise `InvalidScanPlanError`. A viewport is a name (`viewportNames`, `namedViewports`) or a size `WIDTHxHEIGHT` within `customViewportBounds` (320 to 3840 wide, 320 to 2160 high) that `parseViewport` reads and `viewportLabel` writes, a size with a name taking it. One to `maximumScanViewports` (3) distinct viewports run narrowest first, then shortest; others raise `UnsupportedViewportError`. The job records its plan in `viewports`. Every profile runs the same analysis so far.
- **A scan** observes the URL at each viewport of its plan through `SessionManager.scan`, which runs every step in one turn of the session's call queue: no other call on the session runs between them. For each viewport the page is cleared, resized (only the size, so a snapshot narrower than desktop records `device_not_emulated`), navigated to and captured; afterwards the page is cleared and the session renders at `desktop` again. A closed or lost session, or a lost browser, stops the viewports left, keeping the captures before it. Its result is `{ captures }`, one for each viewport captured, each holding its viewport as `viewportLabel` writes it, the final URL, the status (`null` without a response or outside 100 to 599), the blocked requests and their origins, and the snapshot and blueprint identifiers. A URL longer than `maximumJobUrlLength` (2048) once normalized is refused at submission with the scope reason `invalid_url`; a final URL that long fails its viewport with `url_too_long`, and the job when no viewport was captured.
- **States:** `queued`, `running` and `cancelling`, then exactly one of `completed`, `partial` (a snapshot was stored, but evidence was too large, no blueprint was derived, a viewport failed while another was captured, or a cancellation left viewports after a capture; `limitations` say which, with `viewport_failed` and `viewport_cancelled`), `failed` (an `error` code: `navigation_blocked`, `navigation_failed`, `capture_not_in_scope`, `capture_timeout`, `session_not_found`, `browser_unavailable`, `job_timeout`, `url_too_long` or `job_failed`), `cancelled` and `interrupted`. `transition` refuses any other change. `stage` is the step running, or the last one reached.
- **Limits** (`jobLimits`): at most 2 jobs run at once, one per session; a job running over 120 seconds for each of its viewports fails with `job_timeout`, while its step still ends within its own bounds and keeps what it stored, and its session stays busy until then.
- **Cancellation** (`cancel`): a queued job is cancelled at once; a running one becomes `cancelling` and stops before its next step, so no capture starts after cancellation was asked; one cancelled while capturing ends with the capture's outcome. A finished job raises `JobFinishedError`.
- **Recovery:** `recover` marks the jobs a previous process left `queued`, `running` or `cancelling` as `interrupted`; `stop` interrupts this process's jobs and starts no other, and a scan submitted while it stops is recorded `interrupted` at once. Jobs are never resumed.
- Time limits use a `Timer` port, and a store failure while a job runs does not stop the executor.
- **Events:** every change `ScanJobs` records, from submission to the final state, is then published to the optional `JobEvents` port; a publisher that fails is ignored. Events are notifications only: the `JobStore` stays authoritative.

## Provisional choices

These are internal modeling choices made to keep the slice usable. They are not public contracts and may change when the related decisions are taken.

| Choice                                                                                                           | Pending decision                    |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Use cases are plain functions that receive their ports as arguments                                              | Composition root design             |
| `createProject` takes the display name as text, while `getProject` takes a `ProjectId`                           | Public contracts (ADR-016)          |
| `WorkspaceValidationError` codes and the `ProjectNotFoundError` and `DuplicateProjectIdError` types are internal | Public error mapping (ADR-016)      |
| Package name `@velltric/core`, private and unpublished                                                           | Package publishing names (ADR-015)  |
| Module-first folder layout                                                                                       | Detailed dependency graph (ADR-002) |

Not implemented in this package: identifier generation, persistence, use cases for renaming, deleting or archiving projects, login, capture of page content, configuration and any public API representation.
