// `sf` command words -> module name in ./commands. A one-word key must never be the first word of a two-word key,
// or it would shadow it (guarded by test/dispatcher.test.mjs).
export const COMMANDS = new Map(Object.entries({
  verify: "verify",
  init: "init",
  "check docs": "check-docs",
  "check arch": "check-arch",
  "check gates": "check-gates",
  "check intake": "check-intake",
  "check risk": "check-risk",
  "check drift": "check-drift",
  "check specs": "check-specs",
  "scan-secrets": "scan-secrets",
  metrics: "agent-metrics",
  models: "models",
  "git-hooks": "git-hooks",
  "hook pretool": "claude-pretool-hook",
  "hook stop": "claude-stop-hook",
  "hook session": "claude-session-hook",
  "hook prompt": "claude-prompt-hook",
}));

export function resolveCommand(argv) {
  const [first, second, ...rest] = argv;
  const twoWordKey = `${first} ${second}`;
  if (COMMANDS.has(twoWordKey)) return { moduleName: COMMANDS.get(twoWordKey), forwardedArgs: rest };
  if (COMMANDS.has(first)) return { moduleName: COMMANDS.get(first), forwardedArgs: second === undefined ? rest : [second, ...rest] };
  return { moduleName: null, forwardedArgs: [] };
}

const BASE = { value: "git ref", gitRef: true };
const PATH_VALUE = { value: "path" };

// Usage text and accepted options. git-hooks and the "hook" commands read their own arguments.
export const COMMAND_HELP = {
  verify: {
    summary: "run the commands table in docs/TESTING.md",
    details:
      "--base <git ref> is the branch the work started from (default origin/main). A --base with no merge base\n" +
      "exits 2, also with --strict or --full.",
    usage: "[--strict] [--summary-file <path>] [--skip <scope>]... [--force] [--keep-going] [--full] [--base <git ref>]",
    options: { strict: {}, "summary-file": PATH_VALUE, skip: { value: "scope", multiple: true }, force: {}, "keep-going": {}, full: {}, base: BASE },
  },
  init: {
    summary: "install or update the harness in a repository",
    details:
      "--models default|economy picks the model policy written to a new harness.models.json (economy: haiku for search,\n" +
      "digest and mechanical-edit, Explore mapped to search, at most 3 opus spawns per branch). --teams ask|off|on (default ask on a first install) turns agent teams on in a new\n" +
      ".claude/settings.json and sets teammates to ask or allow; off leaves them off; an update reads the mode from the kept files. In a terminal, a first install asks for both; a kept file\n" +
      "is never rewritten, sf init prints what to change in it instead.",
    usage: "[dir] [--name <name>] [--description <text>] [--update] [--force] [--git-hooks] [--runner <prefix>] [--models <preset>] [--teams <mode>]",
    options: { name: { value: "name" }, description: { value: "text" }, runner: { value: "prefix" }, models: { value: "preset" }, teams: { value: "mode" }, update: {}, force: {}, "git-hooks": {} },
    maxPositionals: 1,
  },
  "check docs": { summary: "check the docs tree, links and policy files", usage: "" },
  "check arch": { summary: "check the import rules of arch.config.json", usage: "" },
  "check gates": { summary: "find changes that lower a quality gate", usage: "[--base <git ref>] [--event <path>]", options: { base: BASE, event: PATH_VALUE } },
  "check intake": { summary: "check the pull request description and size", usage: "[--base <git ref>] [--event <path>]", options: { base: BASE, event: PATH_VALUE } },
  "check risk": { summary: "print the risk tier of the branch", usage: "[--base <git ref>] [--summary-file <path>]", options: { base: BASE, "summary-file": PATH_VALUE } },
  "check drift": { summary: "warn when structure changes without docs", usage: "[--base <git ref>]", options: { base: BASE } },
  "check specs": { summary: "check that done acceptance criteria have tests", usage: "[--lifecycle]", options: { lifecycle: {} } },
  "scan-secrets": { summary: "block credentials in added lines", usage: "--staged | --diff <base>", options: { staged: {}, diff: { value: "base", gitRef: true } } },
  metrics: {
    summary: "report on commits, pull requests and CI runs",
    usage: "[--days <n>] [--by-domain] [--json] [--no-gh]",
    options: { days: { value: "n" }, "by-domain": {}, json: {}, "no-gh": {} },
  },
  models: {
    summary: "print the agent model policy (harness.models.json)",
    details: "check validates harness.models.json and exits 1 on problems. --role <role> prints the model alias of one role.",
    usage: "[check] [--role <role>]",
    options: { role: { value: "role" } },
    maxPositionals: 1,
  },
  "git-hooks": { summary: "run a git hook (installed by init --git-hooks)", usage: "pre-commit | commit-msg <file> | pre-push <remote> <url>" },
  "hook pretool": { summary: "Claude Code PreToolUse guard (reads stdin; exit 2 blocks)", usage: "" },
  "hook stop": { summary: "Claude Code Stop hook (reads stdin; exit 2 blocks)", usage: "" },
  "hook session": { summary: "Claude Code SessionStart hook (model policy into the context; never blocks)", usage: "" },
  "hook prompt": { summary: "Claude Code UserPromptSubmit hook (reminder on a bare status word; never blocks)", usage: "" },
};

export const usageLine = (command) => `sf ${command} ${COMMAND_HELP[command].usage}`.trimEnd();

export const isGroup = (word) => [...COMMANDS.keys()].some((key) => key.startsWith(`${word} `));

export function commandList(group) {
  const names = [...COMMANDS.keys()].filter((key) => !group || key.startsWith(`${group} `));
  const width = Math.max(...names.map((name) => name.length));
  return names.map((name) => `  ${name.padEnd(width)}  ${COMMAND_HELP[name].summary}`).join("\n");
}
