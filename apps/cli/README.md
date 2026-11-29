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

| Command                                                | Does                                                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `velltric status`                                      | Shows whether the daemon answers, with its version, instance and port                            |
| `velltric project create <name>`                       | Creates a project                                                                                |
| `velltric project list`                                | Lists projects, unordered                                                                        |
| `velltric project get <id>`                            | Shows a project                                                                                  |
| `velltric reference add [--primary] <projectId> <url>` | Registers a reference, complementary unless `--primary`; it grants no scope and is not contacted |
| `velltric reference list <projectId>`                  | Lists the references of a project as `<id>  <role>  <url>`                                       |

Global options:

- `--data-dir <path>` selects the data directory, with the same rules as the daemon (then `VELLTRIC_DATA_DIR`, then the platform default).
- `--json` prints exactly the API response body.

## Output

By default each project is printed as `<id>  <name>`. Errors go to stderr as one line: the message, followed by the error code in parentheses when the daemon returned one. The token is never printed.

| Exit code | Meaning                                                                         |
| --------- | ------------------------------------------------------------------------------- |
| 0         | Success                                                                         |
| 1         | Unexpected failure, such as a response that breaks the contract                 |
| 2         | Usage error: unknown command or option, missing argument                        |
| 4         | No daemon running for the data directory, or the recorded daemon is unreachable |
| 5         | The daemon answered with an error                                               |

## Tests

- The program is tested with a scripted client and no network: every command, both output modes and every exit code.
- Process tests start the built daemon in a temporary directory and run the built CLI against it.

## Limitations

- No interactive launcher, TUI or MCP adapter (ADR-007).
- The CLI does not start the daemon on demand.
