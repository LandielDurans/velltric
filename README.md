# Velltric

Velltric is a local-first, AI-provider-independent system for observing authorized web interfaces, extracting reusable knowledge, supplying reconstruction specifications to external coding agents, and verifying observable fidelity.

> Every interface has a blueprint.

Official project documentation, code, technical contracts and collaboration artifacts use English. Internal planning discussions may use Portuguese.

## Reading order

1. [Vision](docs/product/VISION.md) and [Scope](docs/product/SCOPE.md)
2. [Architecture](docs/architecture/ARCHITECTURE.md) and [Domain model](docs/architecture/DOMAIN_MODEL.md)
3. [Decision register](docs/adr/README.md)
4. [Foundation contracts](docs/specifications/FOUNDATION_CONTRACTS.md)
5. [Engineering guidelines](docs/development/ENGINEERING.md) and [AGENTS.md](AGENTS.md)

## Try the Foundation

The Foundation observes one page of an application you are authorized to observe: a desktop capture with a screenshot, sanitized HTML and CSS, and a basic reference blueprint, all stored locally and readable by an agent through MCP.

1. Install and build, then install Playwright's headless Chromium once (Node.js 26 and pnpm are required; see [Engineering guidelines](docs/development/ENGINEERING.md)):

   ```sh
   pnpm install
   pnpm run build
   pnpm --filter @velltric/infrastructure exec playwright-core install chromium --only-shell
   ```

2. Start the daemon and leave it running:

   ```sh
   node apps/daemon/dist/main.js
   ```

3. Create a project and grant it the origin it may reach. Granting is your step: it asks for confirmation in a terminal, and no agent can do it.

   ```sh
   node apps/cli/dist/main.js project create "My app"
   node apps/cli/dist/main.js scope grant --path-prefix /app <projectId> https://app.example
   ```

   A development server on your machine, such as `http://localhost:3000`, is a private destination: grant it with `--allow-private-network`.

4. Register the MCP adapter in your agent's host, as `apps/mcp/README.md` shows. An agent then uses, in order:
   1. `velltric_status`, to learn what the service can do and its limits;
   2. `velltric_project_list` or `velltric_project_get`, to find the project, and optionally `velltric_reference_add`, so blueprints name the application they observe;
   3. `velltric_session_open` with the project;
   4. `velltric_scan` with the project, the session and a URL in the scope, followed with `velltric_job_get` until the job ends;
   5. `velltric_blueprint_get`, and `velltric_evidence_get` for the screenshot, HTML or CSS.

   The same steps are available from the command line:

   ```sh
   node apps/cli/dist/main.js session open <projectId>
   node apps/cli/dist/main.js scan --wait <projectId> <sessionId> https://app.example/app/home
   node apps/cli/dist/main.js blueprint get <projectId>
   ```

What the Foundation does not do:

- It observes one page in the state it loads in, at the desktop size (`scan --profile quick`, the default), at the mobile, tablet and desktop sizes (`--profile deep`), or at up to three sizes you choose (`--viewports mobile,1440x900`), with a blueprint for each: only the size is emulated, not the device; no other states, no interaction, no login. It can observe a single section of that page instead (`--section <selector>`), the first element a CSS selector matches; it does not follow links or crawl.
- It derives a basic blueprint, with the page's layout (regions, containers, spacing and declared breakpoints), design tokens (colors by role, text styles, a spacing scale, radii, borders, shadows and the custom properties declared on the root) and accessibility (what the browser's accessibility tree exposes: roles, names by role and source, heading levels; with estimated text contrast and small targets) components (the structures the page repeats, such as cards in a grid, inferred from element names, with their outline, sizes and shared styles) states (what hover and focus change on the interactive elements, and the elements they reveal, such as a menu shown on hover, forced by the browser without input events or scripts) and motion (the transitions and CSS animations the elements declare, with their timing, the keyframes they name, the animations running when the page was captured, Web Animations included, the most used durations and easings, and the style sheets' reduced-motion rules, read without playing or recording the page) and network (the requests the page made until it was captured, counted by type, status class and protocol with the bytes transferred, those the scope refused included, the origins it loaded from and its largest resources, without queries, headers, cookies or bodies), whatever the profile. The accessibility section is a set of observations, not a conformance audit, and records no accessible name; components are not the page's source components and record no text. Motion a script draws frame by frame, on a canvas or in a video, is not seen, and neither are the requests of workers. A complete Quick Scan, clicks and other interactions, component variants, a design system, keyboard and screen reader checks, and behavior come in later increments.
- It notifies only of job changes, through an event stream that `velltric scan --wait` follows; nothing else is pushed.
- It deletes nothing on its own: you delete a project or a snapshot with `velltric project delete` or `velltric snapshot delete`, which ask you to confirm, and `velltric status` shows how much is stored. No agent can delete.
- Secret redaction in captured text is a heuristic, and the screenshot is not altered.

## License

Velltric is licensed under the GNU Affero General
Public License v3.0 only (AGPL-3.0-only).

See the [LICENSE](LICENSE) file for details.
