import { createInterface } from "node:readline/promises";

/** The terminal a person types into; replaced in tests. */
export interface Terminal {
  /** Whether standard input and output are both terminals. */
  readonly interactive: boolean;
  /** Writes the question to standard error and reads one line of input. */
  ask(question: string): Promise<string>;
}

export const processTerminal: Terminal = {
  // `isTTY` is undefined, not false, when the stream is not a terminal.
  interactive: process.stdin.isTTY && process.stdout.isTTY,
  ask: async (question) => {
    // Questions go to standard error, so standard output keeps only results.
    const reader = createInterface({
      input: process.stdin,
      output: process.stderr,
    });

    try {
      return await reader.question(question);
    } finally {
      reader.close();
    }
  },
};
