// sf init --models and --teams (ADR 0006): what a new install writes, and what a kept file gets instead.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MODEL_POLICY } from "../lib/models.mjs";
import { withAgentTeams } from "../lib/scaffold.mjs";
import { SF_BIN, makeTempDir, readFile, runNode, writeFile } from "./helpers.mjs";

const NAMED = ["--name", "Acme", "--description", "Does things"];
const init = (dir, args = []) => runNode(SF_BIN, { cwd: dir, args: ["init", ...NAMED, ...args] });

function installed(args = []) {
  const dir = makeTempDir();
  writeFile(dir, "pnpm-lock.yaml", "");
  const res = init(dir, args);
  assert.equal(res.status, 0, res.output);
  return { dir, res };
}

const models = (dir) => {
  const { $comment, ...policy } = JSON.parse(readFile(dir, "harness.models.json"));
  return policy;
};
const settings = (dir) => JSON.parse(readFile(dir, ".claude/settings.json"));

test("a plain install turns teams on with teammates asked, keeps the default models, and hooks both names of the spawn tool", () => {
  const { dir } = installed();
  assert.deepEqual(settings(dir).env, { CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1" });
  assert.deepEqual(models(dir), { ...DEFAULT_MODEL_POLICY, teammates: "ask" });
  const matcher = settings(dir).hooks.PreToolUse[0].matcher.split("|");
  for (const tool of ["Agent", "Task"]) assert.ok(matcher.includes(tool), tool);
});

test("--models economy puts read-only and mechanical roles on haiku and caps opus", () => {
  const { dir } = installed(["--models", "economy"]);
  const policy = models(dir);
  for (const role of ["search", "digest", "mechanical-edit"]) assert.equal(policy.roles[role], "haiku", role);
  assert.equal(policy.roles.builder, "sonnet");
  assert.deepEqual(policy.budgets, { opus: { perBranch: 3 } });
  assert.deepEqual(policy.agents, { "sf:reviewer": "reviewer", "sf:advisor": "advisor", Explore: "search" });
  assert.equal(runNode(SF_BIN, { cwd: dir, args: ["models", "check"] }).status, 0);
});

test("--teams on and ask turn agent teams on and set how teammates are spawned; off leaves teams off", () => {
  for (const [mode, teammates] of [["on", "allow"], ["ask", "ask"]]) {
    const { dir } = installed(["--teams", mode]);
    assert.deepEqual(settings(dir).env, { CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1" }, mode);
    assert.equal(models(dir).teammates, teammates, mode);
  }
  const { dir } = installed(["--teams", "off"]);
  assert.equal(settings(dir).env, undefined);
  assert.equal(models(dir).teammates, "allow");
});

test("a fresh --teams ask install makes the hook ask for a teammate, and economy enforces haiku", () => {
  const { dir } = installed(["--models", "economy", "--teams", "ask"]);
  const hook = (toolInput) => runNode(SF_BIN, { cwd: dir, args: ["hook", "pretool"], input: JSON.stringify({ tool_name: "Agent", tool_input: toolInput, cwd: dir, session_id: "s" }), env: { CLAUDE_PROJECT_DIR: dir } });
  const asked = hook({ name: "api", description: "[role: builder] [team: contract unsettled] cart", model: "sonnet", prompt: "model: sonnet\nBuild." });
  assert.equal(JSON.parse(asked.stdout).hookSpecificOutput.permissionDecision, "ask");
  assert.match(hook({ description: "[role: search] callers", model: "sonnet" }).stderr, /role "search" runs on "haiku"/);
});

test("--teams on keeps the settings valid when the template uses CRLF line endings", () => {
  const settings = '{\r\n  "hooks": {}\r\n}\r\n';
  assert.deepEqual(JSON.parse(withAgentTeams(settings)), { env: { CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1" }, hooks: {} });
});

test("--models and --teams refuse other values", () => {
  for (const args of [["--models", "cheap"], ["--teams", "maybe"]]) {
    const res = init(makeTempDir(), args);
    assert.equal(res.status, 2, args.join(" "));
    assert.match(res.stderr, /--(models|teams) takes/);
  }
});

test("--update with --models and --teams prints notes for the kept files too", () => {
  const { dir } = installed();
  const { stdout } = init(dir, ["--update", "--models", "economy", "--teams", "on"]);
  assert.match(stdout, /harness\.models\.json: set "search", "digest" and "mechanical-edit" to "haiku"/);
  assert.match(stdout, /harness\.models\.json: set "teammates": "allow"/);
});

test("on kept files --models and --teams print what to change and write nothing", () => {
  const { dir } = installed(["--teams", "off"]);
  const before = [readFile(dir, "harness.models.json"), readFile(dir, ".claude/settings.json")];
  const { stdout, status } = init(dir, ["--models", "economy", "--teams", "ask"]);
  assert.equal(status, 0);
  assert.deepEqual([readFile(dir, "harness.models.json"), readFile(dir, ".claude/settings.json")], before);
  assert.match(stdout, /harness\.models\.json: set "search", "digest" and "mechanical-edit" to "haiku"/);
  assert.match(stdout, /harness\.models\.json: set .*"agents": \{ "Explore": "search" \}/);
  assert.match(stdout, /harness\.models\.json: set "teammates": "ask"/);
  assert.match(stdout, /\.claude\/settings\.json: add "env": \{ "CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS": "1" \}/);
});

test("--update after a plain install reports nothing differing, and --update keeps teams off for a repo installed with --teams off", () => {
  for (const args of [[], ["--teams", "off"], ["--teams", "on"]]) {
    const { dir } = installed(args);
    const { stdout } = init(dir, ["--update"]);
    assert.doesNotMatch(stdout, /differ from the current template/, args.join(" "));
  }
});
