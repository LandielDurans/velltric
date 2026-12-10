# ADR-009 — Extensible data model

## Context

Future advanced engines should not require pervasive schema redesign.

## Decision or proposed direction

Use relational core and category-specific validated versioned JSON extensions. Separate evidence, knowledge and derived representations.

Decided for identifiers:

- A project identifier is a UUID version 7 (RFC 9562).
- The core never generates identifiers. It obtains them through a port. The generator is implemented outside the core (ADR-008).
- `ProjectId` accepts only the canonical lowercase textual form of a UUID v7. Any other value is rejected, including uppercase forms and other UUID versions. Values are not normalized.

The identifier format of entities other than projects remains undecided.

Decided for references:

- A reference identifier follows the same rules as a project identifier: a canonical lowercase UUID version 7, supplied through a port.
- A reference has the role `primary` or `complementary`; a project has at most one primary reference.
- A reference URL is absolute `http` or `https`, with a host, no user name or password, no query string and no fragment, at most 2048 characters, stored in normalized form. A URL is a mutable attribute, never an identity.
- The core does not parse URL text: a `UrlParser` port splits it into parts, and the domain applies the rules to them. The infrastructure uses the WHATWG URL parser, so normalization also includes its rewriting: punycode hosts, normalized IPv4 forms, resolved dot segments, backslashes as slashes, removed tabs and newlines, and percent-encoded non-ASCII paths. A trailing dot in a host is kept, so `example.com.` and `example.com` are different URLs; authorized scope (ADR-012) must take this into account.
- Registering a reference grants no scope and never contacts the URL.

Decided for snapshots and evidence (VLT-FND-012):

- Snapshot and evidence identifiers follow the project identifier rules: canonical lowercase UUID version 7, supplied through a port.
- A snapshot belongs to a project and records its page URL (without credentials, query string or fragment), viewport, capture time (ISO 8601, UTC), completeness and a list of known limitations. An evidence record belongs to one snapshot and its project, has a kind (`screenshot`, `dom` or `css`) with a fixed media type, a byte size and the SHA-256 of its content, which is its storage identity. Many records may refer to identical content.

Decided for blueprints (VLT-FND-013):

- A blueprint identifier follows the project identifier rules, supplied through a port.
- A reference blueprint (`kind: "reference"`, `schemaVersion: 1`, `revision: 1`; schema version 2 since VLT-ANL-003, 3 since VLT-ANL-004, 4 since VLT-ANL-005) is derived once from one snapshot, in the same capture call, and never rewritten; a snapshot has at most one. It is plain JSON with exactly the fields of its schema version, validated when written and when read; a consumer rejects any other version rather than guessing.
- It holds the target (page URL, title, language, viewport, capture time, default state); the structure of the main document (headings, landmark elements and roles, links by origin with at most 100 same-origin paths, images and those without `alt`, forms by field type and buttons, never field names or values); the most used computed colors, font families, sizes and weights of rendered elements, with the computed values of `body` and the first `h1`, link and button; its coverage (one page, one desktop viewport, the default state) and what it does not cover; limitations; and provenance (the snapshot, every evidence identifier with its SHA-256, the producer's name and version, the derivation time). Every list is bounded.
- Its reference is the project's registered reference on the page's origin whose path is the longest prefix of the page's path at a segment boundary, or none.
- Snapshots captured before this decision have no blueprint, and blueprints are not re-derived.

Decided for responsive viewports (VLT-ANL-001):

- Each viewport of a scan yields its own snapshot and blueprint; a blueprint still describes one page at one viewport, and its coverage names that viewport. A snapshot taken at `mobile` or `tablet` records the limitation `device_not_emulated`. Combining viewports is the composite blueprint of a later increment.
- A job's result is `{ captures }`: one capture for each viewport that stored a snapshot, in order, with its viewport, final URL, status, blocked requests and origins, snapshot and blueprint. A result stored before reads as one `desktop` capture; no migration is needed, since results are stored as JSON. The job records no list of the viewports it was asked for: a failed or cancelled one shows through `viewport_failed` or `viewport_cancelled`.

Decided for analysis profiles (VLT-ANL-002):

- A viewport is written as its name, or as its size `WIDTHxHEIGHT` when it has no name, in a job's plan, a capture's `viewport` and a blueprint query. A blueprint at a size keeps describing one page at one viewport; the Markdown title gives its size without a name.
- `device_not_emulated` is recorded for every snapshot narrower than the desktop width, 1280 pixels, named or not.
- A job records its plan: the viewports to observe, in order. A capture's viewport belongs to the plan, so a `partial` job shows which viewports have no capture.

Decided for layout and geometry (VLT-ANL-003):

- Blueprints derived from now on are of schema version 2, which adds `layout` and the limitation `layout_truncated`; nothing else changes shape. A blueprint stored as version 1 is read and returned as it is, never re-derived, and consumers accept both versions, told apart by `schemaVersion`.
- The layout holds bounded summaries a coding agent can rebuild a page from, not a page dump: the page's size and whether it overflows sideways; the landmark regions (`header`, `nav`, `main`, `aside`, `footer`, `section`, `form`) and the first `h1`, at most 30, each with its box in whole CSS pixels in page coordinates, its `display` and its `position`; how many rendered elements each `display` and `position` has; the 20 largest flex and grid containers by area, with their direction, wrap, track counts, gaps, alignment and number of children; the 12 most used margin, padding and gap values; and the 20 most declared `min-width` and `max-width` breakpoints of the captured style sheets, which are declared, not observed.
- It holds no class names, identifiers or selectors, no boxes of other elements, no stacking order, transforms or overlap. A list cut at its bound records `layout_truncated`.
- It is derived from the same browser snapshot as the rest of the blueprint, in every profile; it costs no other browser call.

Decided for design tokens (VLT-ANL-004):

- Blueprints derived from now on are of schema version 3, which adds `tokens` and the limitation `tokens_truncated`; `style` and `layout` keep their shape. Blueprints stored as version 1 or 2 are read and returned as they are, never re-derived, and consumers accept all three versions.
- Tokens are the values the page uses, counted and grouped by what they style, never named or inferred: the 16 most used text, background and border colors (a border's only where a side is drawn), opaque sRGB colors written as `#rrggbb` and the others kept as computed, similar shades not merged; the 12 most used text styles (font family, size, weight, line height and letter spacing), each with the elements among `body`, `h1` to `h6`, `p`, `a`, `button`, `li` and `label` that use it; one ascending scale of the 16 most used positive pixel margins, paddings and gaps; the 12 most used corner radii, 8 border widths and 8 box shadows.
- They also list at most 100 custom properties that the captured style sheets declare on the root, in rules whose selectors are `:root`, `html` or `:host`, with `:root` or `html` among them, at the top level or inside `@layer`, never inside `@media`, `@supports` or another at-rule, and only from sheets that apply on screen whatever the page's state (not for print, a condition such as a dark scheme, or disabled): their names, which the site chooses, are kept only when they are plain ASCII and unchanged by redaction, and each value is the one that wins the cascade among those declarations (importance, layer order, `:root` over `html`, then order across the sheets in document order), declared, not resolved.
- Out of scope: `@font-face`, `text-shadow`, opacity, `z-index`, transitions and animations. A list cut at its bound, or style sheets too large to read, records `tokens_truncated`.
- They are derived from the same browser snapshot, with ten more computed properties, in every profile; they cost no other browser call.

Decided for accessibility (VLT-ANL-005):

- Blueprints derived from now on are of schema version 4, which adds `accessibility` and the limitations `accessibility_not_captured` and `accessibility_truncated`; the other sections keep their shape. Blueprints stored as version 1, 2 or 3 are read and returned as they are, never re-derived, and consumers accept all four versions.
- Its source is one more browser call per capture, `Accessibility.getFullAXTree` for the main frame, read last and joined to the DOM snapshot's elements by their backend node identifiers; ignored nodes and nodes of elements the snapshot did not keep (shadow trees, frames) are left out. The call is skipped on a page of more than 50 000 elements, those of shadow trees included, where it takes seconds and tens of megabytes, and bounded to 10 seconds, or to the time the capture has left less one second, so that a slow tree never fails the capture. When it is skipped, fails, times out or gives a reply that cannot be read, `accessibility` is `null` and the blueprint records `accessibility_not_captured`. The tree is not stored as evidence.
- It holds counts, not names: nodes by computed role, for a fixed set of landmark, heading, link, button, image, form control, dialog, list, table, tab and menu roles; interactive roles given to `div` and `span` elements; for the roles that need a name, how many have one and how many do not, and where the names came from (contents, an attribute, a related element, a placeholder alone, another source); heading levels from the tree and how many headings skip a level. Accessible names, descriptions and values never leave the browser adapter.
- From the snapshot's styles, with four more computed properties (`background-image`, `opacity`, `visibility`, `color-scheme`) and whether an element holds text of its own, it estimates the contrast of each element's own text with the background behind it by the WCAG 2 formula: the nearest opaque background among the element and its ancestors, blending translucent ones, over a white canvas when none is opaque. A background image or gradient in the way, an opacity below 1, a color not read as sRGB, text inside SVG (painted with `fill` over sibling shapes), or a canvas painted dark makes it unknown, counted, never guessed. The canvas is dark when the color schemes the page supports, those of the root's `color-scheme` or, when it is `normal`, of the page's `color-scheme` meta element, include `dark` but not `light`; the capture prefers the light scheme. Thresholds are 4.5:1 and 3:1 for large text (24 px, or 18.66 px at weight 700 or more). It also counts interactive nodes whose box is smaller than 24 × 24 CSS pixels, inline links apart; the spacing exception is not checked.
- Up to 20 examples of each kind are listed (unnamed nodes and small targets in document order, contrast by lowest ratio) with their element name and box; counts are complete. Nodes beyond 50 000, or rendered elements beyond 50 000, record `accessibility_truncated`.
- Observations, not a conformance audit. Out of scope: keyboard navigation, focus order and traps, screen reader output, ARIA validity beyond names, motion and color vision. Every profile runs it; choosing analyses in `custom` waits for the first analysis that acts on the page.

Decided for components (VLT-ANL-006):

- Blueprints derived from now on are of schema version 5, which adds `components` and the limitation `components_truncated`; the other sections keep their shape. Blueprints stored as version 1 to 4 are read and returned as they are, never re-derived, and consumers accept all five versions.
- A component is a structure the page repeats, inferred from element names, not a component of the page's source. The shape of a rendered element is its name and the shapes of its rendered children, in order, with a run of children of the same shape counted once (`ul > (li+)`); SVG content is a leaf, so an icon's paths are not part of the shape. A shape is a component when it has at least two elements and at least three instances, and one of its instances lies outside every instance of a larger component: a card's tag list is part of the card. Shapes match exactly apart from repeated children, so a card with an extra badge is another shape; variants are not grouped.
- Each component records an identifier by rank (`component-1`, …, ranked by instances times elements, the elements of all their instances together, then by first instance), its root element and the role the accessibility tree gives every instance, when it was read and they agree; an outline of the root and its children by name, a repeated child marked `+`, at most 200 characters; how many instances, the least and most elements per instance, how many distinct parents hold them by display (grid, flex, other); the least and greatest instance width and height, and up to 5 instance boxes in document order; and the root's background color, text color, font size and weight, padding, border width, corner radius and shadow, each the value every instance shares or `null`. Class names shared by every root are kept as ADR-012 describes. No text, link, identifier or other attribute is recorded.
- At most 20 components are listed, with how many were found. More found than listed, or rendered elements beyond 50 000, record `components_truncated`. Shapes are interned in one pass over the rendered elements and coverage is checked in logarithmic time, so the derivation stays linear in the elements apart from that.
- They are derived from the same browser snapshot, plus each element's `class` attribute, in every profile; they cost no other browser call. Out of scope: states and interactions, variants across shapes, components across viewports, pages or references, invented names ("Card"), framework identity and source code, shadow trees and frames.

Decided for states (VLT-ANL-007):

- Blueprints derived from now on are of schema version 6, which adds `states` and the limitations `states_not_captured` and `states_truncated`; the other sections keep their shape, and `target.state` stays `default`. Blueprints stored as version 1 to 5 are read and returned as they are, never re-derived, and consumers accept all six versions.
- Two states: `hover`, and `focus` with `focus-visible`, as keyboard focus shows them. `:active` is left out: it lasts a click. The targets are the rendered interactive elements: links and areas with `href`, buttons, form fields but hidden inputs, `summary`, elements with `tabindex` or whose first `role` token is an interactive role, at most 500 in document order. A disabled control is hovered, not focused, and an interactive role alone does not make an element focusable. Hover is forced on every target and every element above it at once, as a pointer resting on each would be, which shows `.card:hover .title` and menus that open on hover; focus is forced on the focusable targets, with `focus-within` on them and on the elements above them.
- Each state records how many elements change, and groups of elements whose computed style it changes the same way: their element name, the role the accessibility tree gives them, when read, the component whose instance roots they are, how many, up to 5 boxes in document order, and each changed property with its value before and after. The properties are the visual ones: text, background and border colors, the background image with every URL left empty, border widths and radii as their shorthands, shadow, opacity, visibility, font weight, text decoration line and outline style, color and width. A border color counts only where a border is drawn, and an outline's color and width only where an outline is, so that a text color change that moves them through `currentcolor` does not show. Layout changes such as `display` are recorded only as revealed elements: those rendered in the state and not in the default, counted, with up to 5 boxes. No text, link or attribute is recorded. An element a state hides is not recorded, since its style can still be read, and a background image that changes only its URL shows no change, since URLs are left empty.
- Only what the state alone explains is recorded: each state is read between a read before it is forced and one after it is cleared, and an element counts only when those two agree and the one before agrees with the capture, so that an animation or a script that changes the page meanwhile does not show as a state. A revealed element is one rendered in neither of them.
- At most 30 groups per state are listed, by elements, then by first element, and no more than 32 KiB of them in JSON, so that the states keep the blueprint within its 256 KiB. More targets than 500, more groups than these bounds allow, or rendered elements beyond 50 000 record `states_truncated`. States that were not captured are `null` with `states_not_captured`, and the capture goes on.
- They are forced by the browser through the DevTools Protocol after every other read, in every profile, within the capture's remaining time (at most 10 seconds), on a page small enough for the accessibility tree; ADR-012 describes how. The default state is the page as captured: an element under the browser's pointer, which rests at the viewport's top left corner, already matches `:hover` there and shows no hover change. Out of scope: clicks, key presses and any other input event, menus and dialogs opened by a click, `:active`, `:checked`, `:disabled` and other states read from attributes, states across viewports, pages or references, animation timing, and screenshots of states.

Decided for sections as targets (VLT-ANL-008):

- Blueprints derived from now on are of schema version 7, which adds `target.section`: `null` for the whole page, or the selector the caller gave, how many elements matched and the box of the first, in page coordinates. A section blueprint lists `outside_section` in `coverage.notCovered`, and only it does. Blueprints stored as version 1 to 6 are read and returned as they are, never re-derived, and consumers accept all seven versions.
- A section is named by a CSS selector of 1 to 300 characters, matched by the browser against the main document only, neither frames nor shadow trees; the first match in document order is the section, and the number of matches is recorded so that an ambiguous selector shows. A selector the browser refuses fails with `invalid_section`; one that matches nothing, or whose first match has no box, an empty one or one wholly outside the page, with `section_not_found`. A direct capture then stores nothing; in a scan, the viewport fails, so a section hidden at one viewport makes the scan partial, and one found at none fails it.
- Scans, with any profile and at every viewport, and direct captures take the section; the snapshot and the job record it, its secrets redacted, or `null`. The workspace database, at schema version 8, adds a nullable `section` column to snapshots and jobs; those stored before are of the whole page.
- The blueprint observes only the section's subtree: its structure, styles, layout, tokens, accessibility, components and states. The URL, title, language, viewport, page size and sideways overflow stay the page's, and so do the breakpoints and custom properties, which come from the page's style sheets. Boxes stay in page coordinates. The contrast of the section's text is read against what it is drawn within: the backgrounds, opacity and SVG content of its ancestors, which are not observed themselves, and unknown when they cannot be listed. The screenshot is clipped to the section's box, in whole pixels and from the page's left and top edges at most, the HTML evidence is the subtree, and the CSS evidence stays whole.
- The newest blueprint of a project, with or without a viewport, is that of a snapshot of the whole page; a section's blueprint is read by its snapshot or identifier. Out of scope: several sections in one capture, sections inside frames or shadow trees, selectors by text or XPath, and a combined page and section blueprint.

## Consequences

Balances integrity and evolution; schema and revision handling required.

## Outstanding work

Identifier formats of entities other than projects, physical schema beyond projects, and category contracts pending.
