#!/usr/bin/env node
import { processOutput } from "./output.js";
import { runCli } from "./program.js";

runCli(process.argv.slice(2), processOutput).then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    process.stderr.write("The command failed unexpectedly.\n");
    process.exitCode = 1;
  },
);
