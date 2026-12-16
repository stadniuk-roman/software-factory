// The model policy in sf hook pretool and sf hook session, driven by recorded hook stdin (test/fixtures/model-policy).
// builder-without-model.json is the eval case of ADR 0005: a lead spawns a builder without a model and is blocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { GIT_TEST_OPTIONS, SF_BIN, installedProject, makeTempDir, runNode, writeFile } from "./helpers.mjs";

const FIXTURES = path.join(import.meta.dirname, "fixtures", "model-policy");

const recorded = (name, dir, change = (input) => input) =>
  JSON.stringify(change(JSON.parse(readFileSync(path.join(FIXTURES, `${name}.json`), "utf8").replaceAll("{{CWD}}", dir))));

const runHook = (words, dir, input, env = {}) => runNode(SF_BIN, { cwd: dir, args: words, input, env: { CLAUDE_PROJECT_DIR: dir, ...env } });
const pretool = (dir, input, env) => runHook(["hook", "pretool"], dir, input, env);
const session = (dir, input, env) => runHook(["hook", "session"], dir, input, env);

const withPolicy = (dir, policy) => writeFile(dir, "harness.models.json", JSON.stringify({ version: 1, ...policy }));

function gitRepository(branch = "feature") {
  const dir = installedProject();
  for (const args of [["init", "-q", "-b", branch], ["add", "-A"], ["commit", "-qm", "init"]]) {
    const res = spawnSync("git", [...GIT_TEST_OPTIONS, ...args], { cwd: dir, encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
  }
  return dir;
}

test("a builder spawned without a model is blocked (eval case)", () => {
  const dir = installedProject();
  const res = pretool(dir, recorded("builder-without-model", dir));
  assert.equal(res.status, 2, res.output);
  assert.match(res.stderr, /role "builder" runs on "sonnet", but the spawn passes no model/);
  assert.match(res.stderr, /harness\.models\.json/);
});

test("a builder spawned on another model is blocked", () => {
  const dir = installedProject();
  const res = pretool(dir, recorded("builder-wrong-model", dir));
  assert.equal(res.status, 2, res.output);
  assert.match(res.stderr, /role "builder" runs on "sonnet", but the spawn passes "opus"/);
});

test("a reviewer on the policy's model passes silently, whatever markers its prompt quotes", () => {
  const dir = installedProject();
  const res = pretool(dir, recorded("reviewer-on-policy", dir));
  assert.equal(res.status, 0, res.output);
  assert.equal(res.stdout, "");
});

test("one changed line in harness.models.json changes what a role must run on", () => {
  const dir = installedProject();
  withPolicy(dir, { roles: { builder: "opus" } });
  assert.equal(pretool(dir, recorded("builder-wrong-model", dir)).status, 0);
  assert.match(pretool(dir, recorded("reviewer-on-policy", dir, (input) => ({ ...input, tool_input: { ...input.tool_input, model: "haiku" } }))).stderr, /"reviewer" runs on "sonnet"/);
});

test("the Task alias of the Agent tool is judged too", () => {
  const dir = installedProject();
  assert.equal(pretool(dir, recorded("builder-without-model", dir, (input) => ({ ...input, tool_name: "Task" }))).status, 2);
});

test("an Agent call whose tool_input is not an object is blocked", () => {
  const dir = installedProject();
  const res = pretool(dir, recorded("builder-without-model", dir, (input) => ({ ...input, tool_input: "spawn" })));
  assert.equal(res.status, 2);
  assert.match(res.stderr, /tool_input is not an object/);
});

test("an Opus spawn past the branch budget is blocked; the count lives in the git directory", () => {
  const dir = gitRepository();
  withPolicy(dir, { budgets: { opus: { perBranch: 1 } } });
  assert.equal(pretool(dir, recorded("advisor-on-policy", dir)).status, 0);
  const res = pretool(dir, recorded("advisor-on-policy", dir));
  assert.equal(res.status, 2, res.output);
  assert.match(res.stderr, /branch "feature" has used its budget of 1 "opus" spawn per branch/);
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, ".git", "sf", "model-spawns.json"), "utf8")), { "branch:feature": { opus: 1 } });
  assert.equal(pretool(dir, recorded("reviewer-on-policy", dir)).status, 0, "sonnet has no budget");
});

test("the budget counts per branch from a subdirectory and fails closed on a corrupt state file", () => {
  const dir = gitRepository();
  withPolicy(dir, { budgets: { opus: { perBranch: 1 } } });
  writeFile(dir, "src/a.txt", "");
  const fromSubdirectory = recorded("advisor-on-policy", dir, (input) => ({ ...input, cwd: path.join(dir, "src") }));
  assert.equal(pretool(dir, fromSubdirectory).status, 0);
  assert.equal(pretool(dir, fromSubdirectory).status, 2);
  writeFile(dir, ".git/sf/model-spawns.json", "{");
  const res = pretool(dir, recorded("advisor-on-policy", dir));
  assert.equal(res.status, 2);
  assert.match(res.stderr, /model policy check failed.*does not parse/);
});

test("an invalid harness.models.json still counts the budget before it asks", () => {
  const dir = gitRepository();
  writeFile(dir, "harness.models.json", JSON.stringify({ version: 1, roles: { planner: "opus" }, budgets: { opus: { perBranch: 1 } } }));
  assert.equal(JSON.parse(pretool(dir, recorded("advisor-on-policy", dir)).stdout).hookSpecificOutput.permissionDecision, "ask");
  assert.equal(pretool(dir, recorded("advisor-on-policy", dir)).status, 2);
});

test("a forced subagent model that contradicts the role blocks the spawn", () => {
  const dir = installedProject();
  const env = { CLAUDE_CODE_SUBAGENT_MODEL_FORCE: "1", CLAUDE_CODE_SUBAGENT_MODEL: "opus" };
  const res = pretool(dir, recorded("reviewer-on-policy", dir), env);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /ask the human to unset CLAUDE_CODE_SUBAGENT_MODEL_FORCE/);
});

test("outside git the budget counts per session", () => {
  const dir = installedProject();
  const tmp = makeTempDir();
  withPolicy(dir, { budgets: { opus: { perBranch: 1 } } });
  const env = { TMPDIR: tmp };
  assert.equal(pretool(dir, recorded("advisor-on-policy", dir), env).status, 0);
  assert.equal(pretool(dir, recorded("advisor-on-policy", dir), env).status, 2);
  assert.equal(pretool(dir, recorded("advisor-on-policy", dir, (input) => ({ ...input, session_id: "another" })), env).status, 0);
});

test("an invalid harness.models.json asks the human for a spawn it would allow, and still blocks a wrong one", () => {
  const dir = installedProject();
  writeFile(dir, "harness.models.json", JSON.stringify({ version: 1, roles: { builder: "gpt-5" } }));
  const allowed = pretool(dir, recorded("reviewer-on-policy", dir));
  assert.equal(allowed.status, 0, allowed.output);
  const output = JSON.parse(allowed.stdout).hookSpecificOutput;
  assert.equal(output.permissionDecision, "ask");
  assert.match(output.permissionDecisionReason, /harness\.models\.json has a problem[\s\S]*gpt-5/);
  assert.equal(pretool(dir, recorded("builder-wrong-model", dir)).status, 2);
});

test("with teammates ask, a named spawn with a reason asks the human and shows the reason", () => {
  const dir = installedProject();
  withPolicy(dir, { teammates: "ask" });
  const spawn = recorded("builder-wrong-model", dir, (input) => ({
    ...input,
    tool_input: { ...input.tool_input, name: "cart-api", model: "sonnet", description: "[role: builder] [team: cart contract unsettled] cart", prompt: "model: sonnet\nBuild." },
  }));
  const output = JSON.parse(pretool(dir, spawn).stdout).hookSpecificOutput;
  assert.equal(output.permissionDecision, "ask");
  assert.match(output.permissionDecisionReason, /teammate "cart-api".*cart contract unsettled/);
});

test("with teammates ask, a short reason blocks, and the budget is counted before the question", () => {
  const dir = gitRepository();
  withPolicy(dir, { teammates: "ask", budgets: { sonnet: { perBranch: 1 } } });
  const teammate = (description) =>
    recorded("builder-wrong-model", dir, (input) => ({ ...input, tool_input: { ...input.tool_input, name: "cart-api", model: "sonnet", description, prompt: "model: sonnet\nBuild." } }));
  assert.equal(pretool(dir, teammate("[role: builder] [team: ok] cart")).status, 2);
  assert.equal(JSON.parse(pretool(dir, teammate("[role: builder] [team: contract unsettled] cart")).stdout).hookSpecificOutput.permissionDecision, "ask");
  const second = pretool(dir, teammate("[role: builder] [team: contract unsettled] cart"));
  assert.equal(second.status, 2);
  assert.match(second.stderr, /budget of 1 "sonnet"/);
});

test("sf hook session puts the role table in the agent's context", () => {
  const dir = installedProject();
  const res = session(dir, recorded("session-start", dir));
  assert.equal(res.status, 0, res.output);
  const output = JSON.parse(res.stdout).hookSpecificOutput;
  assert.equal(output.hookEventName, "SessionStart");
  assert.match(output.additionalContext, /builder\s+sonnet/);
  assert.match(output.additionalContext, /\[role: <role>\]/);
  assert.match(output.additionalContext, /Prefer background subagents/);
  assert.doesNotMatch(output.additionalContext, /lead role/);
});

test("sf hook session says the lead delegates build work, in every team mode", () => {
  const dir = installedProject();
  for (const teammates of ["allow", "ask", "deny"]) {
    withPolicy(dir, { teammates });
    const context = JSON.parse(session(dir, recorded("session-start", dir)).stdout).hookSpecificOutput.additionalContext;
    assert.match(context, /lead \(main session\) delegates build work to builder subagents/, teammates);
  }
});

test("sf hook session warns when the session runs on another model than the lead role", () => {
  const dir = installedProject();
  withPolicy(dir, { roles: { lead: "opus" } });
  const context = JSON.parse(session(dir, recorded("session-start", dir)).stdout).hookSpecificOutput.additionalContext;
  assert.match(context, /session runs on "claude-sonnet-5-5".*lead role.*"opus"/);
  withPolicy(dir, { roles: { lead: "sonnet" } });
  assert.doesNotMatch(JSON.parse(session(dir, recorded("session-start", dir)).stdout).hookSpecificOutput.additionalContext, /lead role/);
  const withoutModel = recorded("session-start", dir, ({ model, ...input }) => input);
  assert.doesNotMatch(JSON.parse(session(dir, withoutModel).stdout).hookSpecificOutput.additionalContext, /lead role/);
});

test("sf hook session never blocks: unreadable input and an invalid file still exit 0", () => {
  const dir = installedProject();
  writeFile(dir, "harness.models.json", "{");
  const res = session(dir, "not json");
  assert.equal(res.status, 0, res.output);
  assert.match(JSON.parse(res.stdout).hookSpecificOutput.additionalContext, /harness\.models\.json.*does not parse/);
  assert.equal(existsSync(path.join(dir, ".git")), false);
});
