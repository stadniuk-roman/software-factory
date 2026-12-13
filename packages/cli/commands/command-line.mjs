// Arguments and preconditions of the commands that are not hooks. A usage or environment error exits 2.
import { spawnSync } from "node:child_process";
import { parseCommandArgs, UsageError } from "../lib/cli.mjs";
import { COMMAND_HELP, usageLine } from "../command-table.mjs";

export function fail(command, message) {
  console.error(`sf ${command}: ${message}`);
  process.exit(2);
}

export const failUsage = (command, message) => fail(command, `${message}\nusage: ${usageLine(command)}`);

export function readCommandLine(command) {
  try {
    return parseCommandArgs(process.argv.slice(2), COMMAND_HELP[command]);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    return failUsage(command, err.message);
  }
}

export function requireGitRepository(command) {
  const res = spawnSync("git", ["rev-parse", "--git-dir"], { encoding: "utf8" });
  if (res.error) fail(command, `git cannot be run (${res.error.message}). Install git and retry.`);
  if (res.status !== 0) fail(command, "not inside a git repository. Run it from the repository root.");
}
