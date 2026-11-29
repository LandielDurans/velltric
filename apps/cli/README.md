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

| Command                                                                                        | Does                                                                                             |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `velltric status`                                                                              | Shows whether the daemon answers, with its version, instance and port                            |
| `velltric project create <name>`                                                               | Creates a project                                                                                |
| `velltric project list`                                                                        | Lists projects, unordered                                                                        |
| `velltric project get <id>`                                                                    | Shows a project                                                                                  |
| `velltric reference add [--primary] <projectId> <url>`                                         | Registers a reference, complementary unless `--primary`; it grants no scope and is not contacted |
| `velltric reference list <projectId>`                                                          | Lists the references of a project as `<id>  <role>  <url>`                                       |
| `velltric scope grant [--path-prefix <prefix>] [--allow-private-network] <projectId> <origin>` | Grants navigation within an exact origin and path prefix, after you type the host name           |
| `velltric scope list <projectId>`                                                              | Lists the grants of a project as `<id>  <origin><prefix>  <network>`                             |
| `velltric scope revoke <projectId> <grantId>`                                                  | Revokes a grant, after you type its identifier                                                   |
| `velltric scope check <projectId> <url>`                                                       | Shows whether navigating to the URL is allowed, with the checked addresses, or why not           |

Global options:

- `--data-dir <path>` selects the data directory, with the same rules as the daemon (then `VELLTRIC_DATA_DIR`, then the platform default).
- `--json` prints exactly the API response body.

## Granting scope

`scope grant` and `scope revoke` change where Velltric may navigate, so a person must confirm them:

- They run only when standard input and standard output are terminals; otherwise they exit with 3 and change nothing. There is no option to skip this.
- They print what will change on stderr and ask you to type the host name of the origin (an IPv6 host may be typed without brackets) or the grant identifier. Letter case and surrounding spaces are ignored. Any other answer, Ctrl+C or Ctrl+D at the prompt, or an origin that is not a URL exits with 3 and changes nothing. Only the scheme, host and port of the origin are shown, never credentials, a path or a query string; the daemon applies the full origin rules.
- Only then do they connect with the admin token from `daemon-admin.json`. The daemon refuses scope changes with the ordinary token, which is the one the MCP adapter uses.

`scope list` and `scope check` need no confirmation and use the ordinary token. `scope check` exits with 0 whether the URL is allowed or denied; use `--json` to read the decision. With `--json`, `scope revoke` prints nothing, because the API answers `204` without a body.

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
- Process tests start the built daemon in a temporary directory and run the built CLI against it. They show that the CLI refuses to grant or revoke without a terminal, that the ordinary token cannot grant, and list and check a grant made with the admin connection. The confirmation in a real terminal is tested only with the scripted terminal.

## Limitations

- No interactive launcher, TUI or MCP adapter (ADR-007).
- The CLI does not start the daemon on demand.
