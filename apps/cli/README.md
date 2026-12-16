# @velltric/cli

The `velltric` command. It talks to the local daemon through `@velltric/client` and never starts the daemon itself.

```sh
pnpm run build
node apps/daemon/dist/main.js &          # start the daemon first
node apps/cli/dist/main.js project create "Checkout redesign"
node apps/cli/dist/main.js project list
```

The package declares a `velltric` binary for a future installation. The packages are not published, so run the entry point with `node` for now.

## Commands

| Command                                                                                                               | Does                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `velltric status`                                                                                                     | Shows whether the daemon answers, with its version, instance and port, then what it can do and its limits                |
| `velltric project create <name>`                                                                                      | Creates a project                                                                                                        |
| `velltric project list`                                                                                               | Lists projects, unordered                                                                                                |
| `velltric project get <id>`                                                                                           | Shows a project                                                                                                          |
| `velltric reference add [--primary] <projectId> <url>`                                                                | Registers a reference, complementary unless `--primary`; it grants no scope and is not contacted                         |
| `velltric reference list <projectId>`                                                                                 | Lists the references of a project as `<id>  <role>  <url>`                                                               |
| `velltric scope grant [--path-prefix <prefix>] [--allow-private-network] <projectId> <origin>`                        | Grants navigation within an exact origin and path prefix, after you type the host name                                   |
| `velltric scope list <projectId>`                                                                                     | Lists the grants of a project as `<id>  <origin><prefix>  <network>`                                                     |
| `velltric scope revoke <projectId> <grantId>`                                                                         | Revokes a grant, after you type its identifier                                                                           |
| `velltric scope check <projectId> <url>`                                                                              | Shows whether navigating to the URL is allowed, with the checked addresses, or why not                                   |
| `velltric session open <projectId>`                                                                                   | Opens a headless browser session for the project                                                                         |
| `velltric session list <projectId>`                                                                                   | Lists the open sessions of the project                                                                                   |
| `velltric session navigate <sessionId> <url>`                                                                         | Loads a URL within the granted scope; prints the final URL, status, blocked requests and their origins                   |
| `velltric session close <sessionId>`                                                                                  | Closes a session                                                                                                         |
| `velltric capture <sessionId> [--section <selector>]`                                                                 | Captures the page loaded in a session, or the section given, and prints the snapshot with its evidence and its blueprint |
| `velltric snapshot list <projectId>`                                                                                  | Lists the newest snapshots as `<id> <time> <url> complete                                                                | partial` |
| `velltric snapshot get <snapshotId>`                                                                                  | Shows a snapshot, its evidence and its limitations                                                                       |
| `velltric evidence get <evidenceId> --output <file>`                                                                  | Writes the sanitized content to a new file; it never prints it and never replaces a file                                 |
| `velltric blueprint get <projectId> [--snapshot <id>] [--viewport <viewport>] [--markdown]`                           | Prints the project's newest blueprint, or that of the snapshot, as JSON or Markdown                                      |
| `velltric scan <projectId> <sessionId> <url> [--profile <name>] [--viewports <list>] [--section <selector>] [--wait]` | Starts a scan and prints the queued job; with `--wait`, waits until it ends                                              |
| `velltric job get <jobId>`                                                                                            | Shows a job: its state, stage, result or error                                                                           |
| `velltric job cancel <jobId>`                                                                                         | Cancels a queued job, or stops a running one before its next step                                                        |
| `velltric job list <projectId>`                                                                                       | Lists the newest jobs of a project                                                                                       |
| `velltric project delete <projectId>`                                                                                 | Deletes a project and everything stored for it, after you type its name                                                  |
| `velltric snapshot delete <snapshotId>`                                                                               | Deletes a snapshot with its evidence and blueprint, after you type its identifier                                        |

Global options:

- `--data-dir <path>` selects the data directory, with the same rules as the daemon (then `VELLTRIC_DATA_DIR`, then the platform default).
- `--json` prints exactly the API response body. Every JSON output escapes DEL, C1 control characters, bidirectional formatting characters and line separators as `\uXXXX`, besides what JSON escapes, so page text cannot drive or reorder the terminal.
- `blueprint get` prints JSON either way, indented by default and compact with `--json`: a blueprint's titles, headings and paths are untrusted page data. With `--markdown` it prints the daemon's Markdown summary instead, whose page texts are escaped for Markdown, with control and direction characters also escaped for the terminal; it cannot be combined with `--json`.

`status` reads the service status, which takes the daemon's token: unlike the daemon's token-free health check, it fails with 5 when the recorded token is not the running daemon's.

## Deleting

`project delete` and `snapshot delete` connect with the admin credential, show what will be deleted, and ask you to type the project's name or the snapshot's identifier at an interactive terminal; without one, or with another answer, they exit with 3 and nothing is changed. A project with an open session or an unfinished job is refused with 5 (`project_in_use`). Evidence files that nothing else uses are removed after the deletion, or at the daemon's next start for files published in the last ten minutes.

## Scans

`scan --profile` chooses what to observe: `quick`, the default, observes `desktop`; `deep` observes `mobile`, `tablet` and `desktop`; `custom` observes the viewports of `--viewports`, which implies it. `--viewports mobile,1440x900` takes one to three names or sizes `WIDTHxHEIGHT`, observed narrowest first, each with its own snapshot and blueprint. Every profile runs the same basic analysis for now. An unknown profile, or a viewport that is neither a name nor a size, is a usage error (exit code 2); the daemon refuses sizes out of bounds, repeated or too many viewports, and a profile that does not take them. `--section <selector>`, on `scan` and on `capture`, observes only the first element a CSS selector of up to 300 characters matches in the page: its subtree's evidence and blueprint, a screenshot of its box, boxes kept in page coordinates. A selector the browser refuses fails with `invalid_section`, and one that matches nothing, or an element not rendered, with `section_not_found`; in a scan, such a viewport fails and the scan is partial, or failed when no viewport was captured. A snapshot and a job print their section, written safely for the terminal. `blueprint get` without `--snapshot` reads the newest blueprint of the whole page; read a section's by its snapshot. The job prints its profile and viewports, then one block for each viewport captured, and `blueprint get --viewport <viewport>` reads the newest blueprint taken at that viewport.

`scan --wait` opens the project's event stream before submitting the scan and follows the job by its events; it reads the job when no event came for 10 seconds, and every half second once the stream fails, ends or does not open within 5 seconds, so its result never depends on events. Then it prints the job. It exits with 0 when the job ended `completed` or `partial`, and with 5 when it `failed`, was `cancelled` or was `interrupted`, with the job's error code on standard error. After an hour, enough for a full queue on one session, it prints the job as it is and exits with 1. Without `--wait`, follow the job with `job get`.

## Granting scope

`scope grant` and `scope revoke` change where Velltric may navigate, so a person must confirm them:

- They run only when standard input and standard output are terminals; otherwise they exit with 3 and change nothing. There is no option to skip this.
- They print what will change on stderr and ask you to type the host name of the origin (an IPv6 host may be typed without brackets) or the grant identifier. Letter case and surrounding spaces are ignored. Any other answer, Ctrl+C or Ctrl+D at the prompt, or an origin that is not a URL exits with 3 and changes nothing. Only the scheme, host and port of the origin are shown, never credentials, a path or a query string; the daemon applies the full origin rules.
- Only then do they connect with the admin token from `daemon-admin.json`. The daemon refuses scope changes with the ordinary token, which is the one the MCP adapter uses.

`scope list` and `scope check` need no confirmation and use the ordinary token. `scope check` exits with 0 whether the URL is allowed or denied; use `--json` to read the decision. With `--json`, `scope revoke` prints nothing, because the API answers `204` without a body.

## Sessions

Sessions need the browser installed once (see `@velltric/infrastructure`). A blocked navigation exits with 5 and prints the scope reason with the code, for example `(navigation_blocked: no_matching_grant)`. With `--json`, `session close` prints nothing.

## Output

By default each project is printed as `<id>  <name>`. Errors go to stderr as one line: the message, followed by the error code in parentheses when the daemon returned one. The token is never printed.

| Exit code | Meaning                                                                         |
| --------- | ------------------------------------------------------------------------------- |
| 0         | Success                                                                         |
| 1         | Unexpected failure, such as a response that breaks the contract                 |
| 2         | Usage error: unknown command or option, missing argument                        |
| 3         | A scope change was not confirmed, or no interactive terminal was available      |
| 4         | No daemon running for the data directory, or the recorded daemon is unreachable |
| 5         | The daemon answered with an error                                               |

## Tests

- The program is tested with a scripted client, a scripted terminal and no network: every command, both output modes and every exit code, including refused and wrong confirmations.
- Process tests start the built daemon in a temporary directory and run the built CLI against it. They show that the CLI refuses to grant or revoke without a terminal, that the ordinary token cannot grant, and list and check a grant made with the admin connection. Another opens a session with the real browser and navigates a site on `127.0.0.1`: within the prefix, outside it, and through a redirect outside it. The confirmation in a real terminal is tested only with the scripted terminal.

## Limitations

- No interactive launcher, TUI or MCP adapter (ADR-007).
- The CLI does not start the daemon on demand.
