#!/usr/bin/env node
// Dispatches `sf <command> [subcommand] [...args]` to a command module in ../commands.
// Each command module is a standalone script that reads process.argv and process.cwd() (the factory repo root).
// Imports stay free of dependencies, so that a hook always reaches its own fail-closed code.
import { readFileSync } from "node:fs";
import path from "node:path";
import { isatty } from "node:tty";
import { pathToFileURL } from "node:url";
import { COMMANDS, COMMAND_HELP, commandList, isGroup, resolveCommand, usageLine } from "../command-table.mjs";

const HELP_WORDS = ["--help", "-h"];

const overview = () =>
  `usage: sf <command> [options]\n\n${commandList()}\n\n` +
  "sf <command> --help shows the options. sf --version prints the version.\n" +
  "Exit codes: 0 ok or skipped, 1 findings, 2 usage or environment error (hooks: 2 blocks).";
const groupHelp = (group) => `usage: sf ${group} <subcommand>\n\n${commandList(group)}`;
const commandHelp = (command) => {
  const { summary, details } = COMMAND_HELP[command];
  return [`usage: ${usageLine(command)}`, summary, details].filter(Boolean).join("\n\n");
};
const version = () => JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8")).version;

function print(text, status = 0) {
  (status === 0 ? console.log : console.error)(text);
  process.exitCode = status;
}

// A hook call must never turn into help and exit 0, so a hook command shows it only to a person at a terminal.
// isatty, not process.stdin: creating that stream makes fd 0 non-blocking and the hook's own read can then fail.
// After the hook name, git-hooks gets git's own arguments.
function asksForHelp(command, args) {
  const isHelp = (argument) => HELP_WORDS.includes(argument);
  if (command.startsWith("hook ")) return args.some(isHelp) && isatty(0);
  if (command === "git-hooks") return isHelp(args[0]);
  const terminator = args.indexOf("--");
  return args.slice(0, terminator === -1 ? args.length : terminator).some(isHelp);
}

async function main(argv) {
  const [first, second] = argv;
  if (first === undefined) return print(overview(), 2);
  if (first === "--version") return print(version());
  if (first === "help" || HELP_WORDS.includes(first)) {
    const topic = argv.slice(1).join(" ");
    if (COMMANDS.has(topic)) return print(commandHelp(topic));
    if (isGroup(topic)) return print(groupHelp(topic));
    if (topic === "") return print(overview());
    return print(`sf: unknown command "${topic}".\n${overview()}`, 2);
  }

  const { moduleName, forwardedArgs } = resolveCommand(argv);
  if (!moduleName) {
    if (!isGroup(first)) return print(`sf: unknown command "${first}".\n${overview()}`, 2);
    if (second === undefined) return print(groupHelp(first), 2);
    if (HELP_WORDS.includes(second)) return print(groupHelp(first));
    return print(`sf: unknown command "${first} ${second}".\n${groupHelp(first)}`, 2);
  }

  const command = COMMANDS.has(`${first} ${second}`) ? `${first} ${second}` : first;
  if (asksForHelp(command, forwardedArgs)) return print(commandHelp(command));

  const modulePath = path.join(import.meta.dirname, "..", "commands", `${moduleName}.mjs`);
  process.argv = [process.argv[0], modulePath, ...forwardedArgs];
  await import(pathToFileURL(modulePath).href);
}

await main(process.argv.slice(2));
