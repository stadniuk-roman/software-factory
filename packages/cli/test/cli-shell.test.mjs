import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parseCommandArgs } from "../lib/cli.mjs";
import { installGitHooks } from "../lib/scaffold.mjs";
import { COMMANDS, COMMAND_HELP, resolveCommand } from "../command-table.mjs";
import { GIT_TEST_OPTIONS, REPO_ROOT, SF_BIN, installedProject, makeTempDir, writeFile } from "./helpers.mjs";

const sf = (args, { cwd = makeTempDir(), input } = {}) => {
  const res = spawnSync(process.execPath, [SF_BIN, ...args], { cwd, input, encoding: "utf8", env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(cwd) }, timeout: 60_000 });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, output: res.stdout + res.stderr };
};
const VERSION = JSON.parse(readFileSync(path.join(REPO_ROOT, "packages", "cli", "package.json"), "utf8")).version;

test("--help, -h and help list every command and exit 0; no arguments lists them with exit 2", () => {
  for (const args of [["--help"], ["-h"], ["help"]]) {
    const res = sf(args);
    assert.equal(res.status, 0, res.output);
    for (const command of COMMANDS.keys()) assert.ok(res.stdout.includes(`  ${command}`), command);
  }
  const bare = sf([]);
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /usage: sf <command>/);
});

test("--version prints the package version", () => {
  const res = sf(["--version"]);
  assert.equal(res.status, 0, res.output);
  assert.equal(res.stdout, `${VERSION}\n`);
});

test("every command has help, and asking for it does not run the command", () => {
  assert.deepEqual(Object.keys(COMMAND_HELP).sort(), [...COMMANDS.keys()].sort());
  for (const command of COMMANDS.keys()) {
    const dir = makeTempDir();
    const asked = command.startsWith("hook ") ? [["help", ...command.split(" ")]] : [[...command.split(" "), "--help"], [...command.split(" "), "-h"]];
    for (const args of asked) {
      const res = sf(args, { cwd: dir });
      assert.equal(res.status, 0, `${args.join(" ")}: ${res.output}`);
      assert.ok(res.stdout.startsWith(`usage: sf ${command}`), res.output);
    }
    assert.deepEqual(readdirSync(dir), [], command);
  }
});

test("a group word lists its subcommands", () => {
  for (const [args, status] of [[["check"], 2], [["check", "--help"], 0], [["help", "check"], 0], [["check", "nope"], 2]]) {
    const res = sf(args);
    assert.equal(res.status, status, res.output);
    assert.match(res.output, /check docs/);
    assert.doesNotMatch(res.output, /scan-secrets/);
  }
});

test("a --help flag or other argument never lets a piped hook call skip the guard", () => {
  const dir = installedProject();
  const call = JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push --force origin main" }, cwd: dir });
  for (const extra of [[], ["--help"], ["-h"], ["--unknown", "word"]]) {
    const res = sf(["hook", "pretool", ...extra], { cwd: dir, input: call });
    assert.equal(res.status, 2, `${extra.join(" ")}: ${res.output}`);
    assert.match(res.stderr, /Blocked by harness guardrails/);
  }
  assert.equal(sf(["hook", "stop", "--unknown"], { cwd: dir, input: "{\"stop_hook_active\":true}" }).status, 0);
});

test("every command that is not a hook refuses an unknown flag with exit 2 and its usage", () => {
  for (const command of COMMANDS.keys()) {
    if (command === "git-hooks" || command.startsWith("hook ")) continue;
    const res = sf([...command.split(" "), "--bogus"]);
    assert.equal(res.status, 2, `${command}: ${res.output}`);
    assert.ok(res.stderr.startsWith(`sf ${command}: unknown option "--bogus".\nusage: sf ${command}`), res.stderr);
  }
});

test("init refuses --runner=<prefix>, which the guard would not recognise as --runner", () => {
  const dir = makeTempDir();
  const res = sf(["init", "--runner=pnpm exec"], { cwd: dir });
  assert.equal(res.status, 2, res.output);
  assert.deepEqual(readdirSync(dir), []);
});

test("commands that need git say so in one line outside a repository", () => {
  const dir = makeTempDir();
  writeFile(dir, "event.json", JSON.stringify({ pull_request: { body: "", labels: [] } }));
  for (const args of [["scan-secrets", "--staged"], ["scan-secrets", "--diff", "main"], ["check", "gates"], ["check", "risk"], ["check", "drift"], ["check", "intake", "--event", "event.json"], ["metrics", "--no-gh"]]) {
    const res = sf(args, { cwd: dir });
    assert.equal(res.status, 2, `${args.join(" ")}: ${res.output}`);
    const command = resolveCommand(args).moduleName === "agent-metrics" ? "metrics" : args[0] === "check" ? `check ${args[1]}` : args[0];
    assert.equal(res.stderr, `sf ${command}: not inside a git repository. Run it from the repository root.\n`);
  }
});

test("a bad base ref is reported without git's usage text", () => {
  const dir = makeTempDir();
  spawnSync("git", [...GIT_TEST_OPTIONS, "init", "-q"], { cwd: dir });
  for (const args of [["scan-secrets", "--diff", "nope"], ["check", "drift", "--base", "nope"], ["check", "risk", "--base", "nope"]]) {
    const res = sf(args, { cwd: dir });
    assert.equal(res.status, 2, res.output);
    assert.doesNotMatch(res.stderr, /usage: git|fatal:/, res.stderr);
  }
});

test("a git ref option never hands git a value it would read as an option", () => {
  for (const args of [["check", "gates", "--base"], ["check", "intake", "--base"], ["check", "risk", "--base"], ["check", "drift", "--base"], ["scan-secrets", "--diff"]]) {
    const res = sf([...args, "-x"]);
    assert.equal(res.status, 2, res.output);
    assert.match(res.stderr, /takes a branch or commit, got "-x"/);
  }
});

test("help for an unknown topic exits 2", () => {
  for (const topic of [["nope"], ["check", "nope"]]) {
    const res = sf(["help", ...topic]);
    assert.equal(res.status, 2, res.output);
    assert.ok(res.stderr.startsWith(`sf: unknown command "${topic.join(" ")}".`), res.stderr);
  }
});

test("metrics reports the value it got for --days", () => {
  const res = sf(["metrics", "--days", "-5"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /sf metrics: --days takes a whole number of days, 1 or more, got "-5"/);
});

test("init warns outside a git repository and not inside one", () => {
  const outside = makeTempDir();
  const warned = sf(["init", "--name", "x", "--description", "y"], { cwd: outside });
  assert.equal(warned.status, 0, warned.output);
  assert.match(warned.stderr, /not in a git repository/);
  const inside = makeTempDir();
  spawnSync("git", [...GIT_TEST_OPTIONS, "init", "-q"], { cwd: inside });
  const quiet = sf(["init", "--name", "x", "--description", "y"], { cwd: inside });
  assert.equal(quiet.status, 0, quiet.output);
  assert.doesNotMatch(quiet.output, /not in a git repository/);
});

// Files that invoke sf: what init writes, the plugin, this repo's own automation and the instructions people copy from.
const CALLER_ROOTS = ["packages/cli/templates", "plugin", ".github", ".claude/settings.json", "docs/TESTING.md", "AGENTS.md", "README.md", "packages/cli/README.md", "packages/cli/lib/scaffold.mjs", "packages/cli/commands/init.mjs"];
// An invocation: "sf" after a package runner or backtick, or the path of sf.mjs, then the words up to the end of the command.
const INVOCATION = /(?:(?:\{\{RUN\}\}|\$\{run\}|<run>|pnpm exec|npx --no-install) sf|`sf|sf\.mjs\\?"?)[ \t]+((?:"\$[^"\n]*"|\\"[^"\n]*?\\"|<[^<>\n]*>|\$\{[^}\n]*\}|[^`|&;)(,"'\n<>\\]|"[^"\n]*")+)/g;

function callerFiles(relative) {
  const full = path.join(REPO_ROOT, relative);
  if (!existsSync(full)) return [];
  if (!readdirSync(path.dirname(full), { withFileTypes: true }).find((entry) => entry.name === path.basename(full))?.isDirectory()) return [full];
  return readdirSync(full).flatMap((name) => callerFiles(path.join(relative, name)));
}

function installedHookStubs() {
  const repository = makeTempDir();
  spawnSync("git", [...GIT_TEST_OPTIONS, "init", "-q"], { cwd: repository });
  installGitHooks(repository, "pnpm exec");
  const directory = path.join(repository, ".git", "hooks");
  return new Map(["pre-commit", "commit-msg", "pre-push"].map((hook) => [hook, readFileSync(path.join(directory, hook), "utf8")]));
}
const HOOK_STUBS = installedHookStubs();

const shellWords = (text) => (text.match(/"[^"]*"|<[^>]*>|\S+/g) ?? []).map((word) => word.replace(/^"|"$/g, ""));

function problemWith(words) {
  const { moduleName, forwardedArgs } = resolveCommand(words);
  if (!moduleName) return "unknown command";
  const command = COMMANDS.has(`${words[0]} ${words[1]}`) ? `${words[0]} ${words[1]}` : words[0];
  if (command === "git-hooks") return forwardedArgs[0] === "<hook>" || HOOK_STUBS.has(forwardedArgs[0]) ? null : "unknown git hook";
  if (command.startsWith("hook ")) return null;
  try {
    parseCommandArgs(forwardedArgs, COMMAND_HELP[command]);
    return null;
  } catch (err) {
    return err.message;
  }
}

test("every sf invocation in templates, workflows, git hooks and plugin skills passes the strict parser", () => {
  const sources = CALLER_ROOTS.flatMap(callerFiles).map((file) => [path.relative(REPO_ROOT, file), readFileSync(file, "utf8")]);
  for (const [hook, stub] of HOOK_STUBS) sources.push([`git hook ${hook}`, stub]);
  const seen = [];
  const problems = [];
  for (const [source, text] of sources) {
    for (const [, tail] of text.matchAll(INVOCATION)) {
      const words = shellWords(tail.replace(/ #.*$/, "").trim().replace(/[.:]$/, ""));
      // Prose such as "sf ...", "sf --help" or "sf <command>", and source templates covered by the rendered hook stubs.
      if (words.length === 0 || /^(?:[$<-]|\.\.)/.test(words[0]) || (words[0] === "git-hooks" && (words.length === 1 || words[1].startsWith("${")))) continue;
      seen.push(words.join(" "));
      const problem = problemWith(words);
      if (problem) problems.push(`${source}: sf ${words.join(" ")}: ${problem}`);
    }
  }
  assert.deepEqual(problems, []);
  for (const expected of ["verify --strict --summary-file $GITHUB_STEP_SUMMARY", "check intake --base origin/<base> --event <file>", "scan-secrets --diff origin/$GITHUB_BASE_REF", "git-hooks pre-push $@", "hook pretool", "hook stop", "metrics --by-domain", "check specs --lifecycle"]) {
    assert.ok(seen.includes(expected), `${expected} was not found among:\n${seen.join("\n")}`);
  }
});
