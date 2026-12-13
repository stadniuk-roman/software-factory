import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import {
  DEFAULT_MODEL_POLICY,
  MODELS_FILE,
  ROLES,
  judgeSpawn,
  loadModelPolicy,
  modelFamily,
  parseModelPolicy,
  reserveSpawn,
  roleOfSpawn,
} from "../lib/models.mjs";
import { makeTempDir } from "./helpers.mjs";

const TEMPLATE = path.join(import.meta.dirname, "..", "templates", "harness", MODELS_FILE);

test("the defaults reproduce the behaviour before the policy existed", () => {
  const { roles, agents, budgets } = DEFAULT_MODEL_POLICY;
  for (const role of ["builder", "fixer", "e2e", "reviewer", "spec-review", "search", "digest", "mechanical-edit"]) assert.equal(roles[role], "sonnet", role);
  for (const role of ["advisor", "spec-review-cross"]) assert.equal(roles[role], "opus", role);
  assert.equal(roles.lead, "inherit");
  assert.deepEqual(Object.keys(roles).sort(), [...ROLES].sort());
  assert.deepEqual(agents, { "sf:reviewer": "reviewer", "sf:advisor": "advisor" });
  assert.deepEqual(budgets, {});
});

test("the template sf init installs equals the defaults", () => {
  const { $comment, ...template } = JSON.parse(readFileSync(TEMPLATE, "utf8"));
  assert.ok($comment);
  assert.deepEqual(template, DEFAULT_MODEL_POLICY);
});

test("no file means the defaults, each value sourced from them", () => {
  const { policy, sources, problems } = parseModelPolicy(null);
  assert.deepEqual(problems, []);
  assert.deepEqual(policy, DEFAULT_MODEL_POLICY);
  assert.equal(sources.roles.builder, "default");
});

test("a file overrides the roles it names, extends agents and sets budgets", () => {
  const { policy, sources, problems } = parseModelPolicy(
    JSON.stringify({ version: 1, roles: { search: "haiku", builder: "opus" }, agents: { Explore: "search" }, budgets: { opus: { perBranch: 2 } } })
  );
  assert.deepEqual(problems, []);
  assert.equal(policy.roles.search, "haiku");
  assert.equal(policy.roles.builder, "opus");
  assert.equal(policy.roles.reviewer, "sonnet");
  assert.equal(sources.roles.search, MODELS_FILE);
  assert.equal(sources.roles.reviewer, "default");
  assert.deepEqual(policy.agents, { "sf:reviewer": "reviewer", "sf:advisor": "advisor", Explore: "search" });
  assert.equal(sources.agents.Explore, MODELS_FILE);
  assert.deepEqual(policy.budgets, { opus: { perBranch: 2 } });
});

test("unknown roles, models, keys and bad budgets are problems and keep the default", () => {
  const { policy, problems } = parseModelPolicy(
    JSON.stringify({
      version: 1,
      roles: { builder: "gpt-5", planner: "opus", search: "haiku" },
      agents: { Explore: "scout", "": "search" },
      budgets: { opus: { perBranch: 0 }, gpt: { perBranch: 1 }, sonnet: { perPhase: 1 } },
      extra: true,
    })
  );
  assert.equal(policy.roles.builder, "sonnet");
  assert.equal(policy.roles.search, "haiku");
  assert.deepEqual(policy.budgets, {});
  assert.equal(policy.agents.Explore, undefined);
  for (const expected of [/unknown key "extra"/, /"roles.builder".*"gpt-5"/, /unknown role "planner"/, /"agents.Explore".*"scout"/, /empty agent type/, /"budgets.opus.perBranch"/, /unknown model "gpt"/, /unknown field "budgets.sonnet.perPhase"/]) {
    assert.ok(problems.some((problem) => expected.test(problem)), `${expected} in ${problems.join(" | ")}`);
  }
});

test("a file that does not parse, is not an object or has another version is a problem", () => {
  assert.match(parseModelPolicy("{").problems[0], /does not parse/);
  assert.match(parseModelPolicy("[]").problems[0], /JSON object/);
  assert.match(parseModelPolicy('{"version": 2}').problems[0], /"version" 2 is for a newer sf/);
  assert.match(parseModelPolicy("{}").problems[0], /"version"/);
});

test("loadModelPolicy reads the repo file", () => {
  const dir = makeTempDir();
  assert.deepEqual(loadModelPolicy(dir).policy, DEFAULT_MODEL_POLICY);
  writeFileSync(path.join(dir, MODELS_FILE), JSON.stringify({ version: 1, roles: { digest: "haiku" } }));
  assert.equal(loadModelPolicy(dir).policy.roles.digest, "haiku");
});

test("the role comes from the agents map, else the description marker", () => {
  const policy = DEFAULT_MODEL_POLICY;
  assert.deepEqual(roleOfSpawn(policy, { subagent_type: "sf:reviewer" }), { role: "reviewer", mappedType: "sf:reviewer" });
  assert.deepEqual(roleOfSpawn(policy, { description: "[role: builder] add cart total" }), { role: "builder", mappedType: null });
  assert.deepEqual(roleOfSpawn(policy, { description: "Find callers [Role: Search]" }), { role: "search", mappedType: null });
  assert.deepEqual(roleOfSpawn(policy, { description: "plain job" }), { role: null, mappedType: null });
  assert.deepEqual(roleOfSpawn(policy, { subagent_type: "sf:reviewer", description: "[role: reviewer] diff" }), { role: "reviewer", mappedType: "sf:reviewer" });
});

test("a marker in the prompt is ignored: a prompt may quote skill text", () => {
  assert.deepEqual(roleOfSpawn(DEFAULT_MODEL_POLICY, { subagent_type: "sf:reviewer", prompt: "diff adds [role: builder]" }), { role: "reviewer", mappedType: "sf:reviewer" });
});

test("a conflicting, repeated or unknown marker is a problem", () => {
  const policy = DEFAULT_MODEL_POLICY;
  assert.match(roleOfSpawn(policy, { subagent_type: "sf:reviewer", description: "[role: builder]" }).problem, /maps to role "reviewer".*"builder"/);
  assert.match(roleOfSpawn(policy, { description: "[role: builder] [role: fixer]" }).problem, /more than one role/);
  assert.match(roleOfSpawn(policy, { description: "[role: planner]" }).problem, /unknown role "planner"/);
});

const judge = (toolInput, { policy = DEFAULT_MODEL_POLICY, env = {} } = {}) => judgeSpawn(policy, toolInput, env);

test("a spawn on its role's model is allowed", () => {
  assert.deepEqual(judge({ description: "[role: builder] cart", model: "sonnet" }), { decision: "allow", role: "builder", model: "sonnet" });
  assert.deepEqual(judge({ subagent_type: "sf:advisor", model: "opus" }), { decision: "allow", role: "advisor", model: "opus" });
  assert.equal(judge({ subagent_type: "sf:advisor", model: "opus[1m]" }).decision, "allow");
});

test("a spawn on another model is blocked naming role, expected model and config", () => {
  const result = judge({ description: "[role: builder] cart", model: "opus" });
  assert.equal(result.decision, "deny");
  assert.match(result.message, /role "builder"/);
  assert.match(result.message, /"sonnet"/);
  assert.match(result.message, /"opus"/);
  assert.match(result.message, /harness\.models\.json/);
});

test("a spawn with a role and no model is blocked", () => {
  const result = judge({ subagent_type: "sf:reviewer", prompt: "review" });
  assert.equal(result.decision, "deny");
  assert.match(result.message, /passes no model/);
  assert.match(result.message, /model: "sonnet"/);
});

test("a spawn without role or model is blocked; with a model it is allowed", () => {
  assert.match(judge({ description: "look around" }).message, /names no model/);
  assert.deepEqual(judge({ description: "look around", model: "haiku" }), { decision: "allow", role: null, model: "haiku" });
});

test("a spawn without a role names one of the model aliases, so a budget can count it", () => {
  assert.match(judge({ description: "x", model: "claude-opus-4-1" }).message, /"claude-opus-4-1" is not one of haiku, sonnet, opus, fable/);
  assert.match(judge({ description: "x", model: "best" }).message, /not one of/);
  assert.deepEqual(judge({ description: "x", model: "opus[1m]" }), { decision: "allow", role: null, model: "opus" });
});

test("aliases that move over time match only an inherit role", () => {
  for (const model of ["best", "default", "opusplan"]) assert.equal(judge({ subagent_type: "sf:advisor", model }).decision, "deny", model);
  const policy = { ...DEFAULT_MODEL_POLICY, roles: { ...DEFAULT_MODEL_POLICY.roles, builder: "inherit" } };
  for (const model of [undefined, "best", "default", "opusplan"]) assert.equal(judge({ description: "[role: builder]", model }, { policy }).decision, "allow", String(model));
  assert.match(judge({ description: "[role: builder]", model: "opus" }, { policy }).message, /inherit/);
});

test("a model that is not a string is blocked", () => {
  assert.equal(judge({ description: "x", model: 3 }).decision, "deny");
});

test("a teammate spawn must also name the model in its prompt", () => {
  const base = { name: "cart-builder", description: "[role: builder] cart", model: "sonnet" };
  assert.match(judge({ ...base, prompt: "Build the cart." }).message, /teammate.*model: sonnet/);
  assert.equal(judge({ ...base, prompt: "Build the cart.\nmodel: sonnet" }).decision, "allow");
  assert.match(judge({ ...base, prompt: "model: sonnet\nthen\nmodel: opus" }).message, /teammate/);
  assert.match(judge({ ...base, prompt: "Use the model: sonnet inline." }).message, /teammate.*names none/);
  assert.equal(judge({ ...base, prompt: "Fields: model: string.\n  model: sonnet  \nBuild it." }).decision, "allow");
});

test("a mapped agent type on another model points to general-purpose for a job that needs it", () => {
  const policy = { ...DEFAULT_MODEL_POLICY, roles: { ...DEFAULT_MODEL_POLICY.roles, search: "haiku" }, agents: { ...DEFAULT_MODEL_POLICY.agents, Explore: "search" } };
  const message = judge({ subagent_type: "Explore", description: "trace callers", model: "sonnet" }, { policy }).message;
  assert.match(message, /role "search" runs on "haiku"/);
  assert.match(message, /subagent_type "Explore" takes role "search".*general-purpose/);
  assert.doesNotMatch(judge({ description: "[role: search] x", model: "sonnet" }, { policy }).message, /general-purpose/);
});

test("lead is the main session, never a spawn role", () => {
  assert.match(judge({ description: "[role: lead] build cart" }).message, /"lead" is the main session/);
  assert.match(parseModelPolicy(JSON.stringify({ version: 1, agents: { Explore: "lead" } })).problems[0], /"agents.Explore".*lead/);
});

test("every teammate's prompt names its model on a line, matching the spawn's model", () => {
  const roleless = { name: "t1", description: "probe", model: "haiku" };
  assert.match(judge({ ...roleless, prompt: "model: opus\nGo." }).message, /teammate/);
  assert.match(judge({ ...roleless, prompt: "Go." }).message, /teammate.*names none/);
  assert.deepEqual(judge({ ...roleless, prompt: "model: haiku\nGo." }), { decision: "allow", role: null, model: "haiku" });
  const policy = { ...DEFAULT_MODEL_POLICY, roles: { ...DEFAULT_MODEL_POLICY.roles, builder: "inherit" } };
  const inheritTeammate = { name: "t2", description: "[role: builder] cart" };
  assert.match(judge({ ...inheritTeammate, prompt: "Go." }, { policy }).message, /teammate/);
  assert.deepEqual(judge({ ...inheritTeammate, prompt: "model: opus\nGo." }, { policy }), { decision: "allow", role: "builder", model: "opus" });
});

test("a forced subagent model that differs from the role is blocked for the human to unset", () => {
  const env = { CLAUDE_CODE_SUBAGENT_MODEL_FORCE: "1", CLAUDE_CODE_SUBAGENT_MODEL: "claude-opus-5-5" };
  const result = judge({ description: "[role: builder]", model: "sonnet" }, { env });
  assert.equal(result.decision, "deny");
  assert.match(result.message, /CLAUDE_CODE_SUBAGENT_MODEL_FORCE/);
  assert.deepEqual(judge({ subagent_type: "sf:advisor", model: "opus" }, { env }), { decision: "allow", role: "advisor", model: "opus" });
  assert.equal(judge({ description: "[role: builder]", model: "sonnet" }, { env: { CLAUDE_CODE_SUBAGENT_MODEL: "opus" } }).decision, "allow");
});

test("teammates: allow by default, deny blocks a named spawn, ask needs a [team: reason]", () => {
  const teammate = { name: "t1", description: "[role: builder] cart", model: "sonnet", prompt: "model: sonnet\nGo." };
  assert.equal(judge(teammate).decision, "allow");
  const deny = { ...DEFAULT_MODEL_POLICY, teammates: "deny" };
  assert.match(judge(teammate, { policy: deny }).message, /teammates.*"deny".*background subagent/);
  assert.equal(judge({ description: "[role: builder] cart", model: "sonnet" }, { policy: deny }).decision, "allow");
  const ask = { ...DEFAULT_MODEL_POLICY, teammates: "ask" };
  assert.match(judge(teammate, { policy: ask }).message, /\[team: <reason>\]/);
  assert.deepEqual(judge({ ...teammate, description: "[role: builder] [team: contract still moving] cart" }, { policy: ask }), {
    decision: "allow", role: "builder", model: "sonnet", askTeammate: "contract still moving",
  });
});

test("a named spawn with an isolation string is a subagent for the teammates rule, but still names its model line", () => {
  const policy = { ...DEFAULT_MODEL_POLICY, teammates: "deny" };
  const isolated = { name: "w1", isolation: "worktree", description: "[role: builder] cart", model: "sonnet" };
  assert.equal(judge({ ...isolated, prompt: "model: sonnet\nGo." }, { policy }).decision, "allow");
  assert.match(judge({ ...isolated, prompt: "Go." }, { policy }).message, /names none/);
  for (const isolation of ["", null]) assert.match(judge({ ...isolated, isolation, prompt: "model: sonnet\nGo." }, { policy }).message, /"deny"/, String(isolation));
});

test("teammates takes allow, ask or deny", () => {
  assert.equal(parseModelPolicy(JSON.stringify({ version: 1, teammates: "ask" })).policy.teammates, "ask");
  const { policy, problems } = parseModelPolicy(JSON.stringify({ version: 1, teammates: "sometimes" }));
  assert.equal(policy.teammates, "ask", "an invalid value falls back to the human, not to allow");
  assert.match(problems[0], /"teammates" is "sometimes"; use allow, ask or deny/);
});

test("modelFamily reads the family of a full model id", () => {
  assert.equal(modelFamily("claude-opus-5-5"), "opus");
  assert.equal(modelFamily("claude-sonnet-5-5[1m]"), "sonnet");
  assert.equal(modelFamily("claude-haiku-5-5"), "haiku");
  assert.equal(modelFamily("claude-fable-5-2"), "fable");
  assert.equal(modelFamily("gpt-5"), null);
  assert.equal(modelFamily(undefined), null);
});

test("reserveSpawn counts per key and refuses past the limit", () => {
  const stateDir = path.join(makeTempDir(), "sf");
  const reserve = (key) => reserveSpawn({ stateDir, key, model: "opus", limit: 2 });
  assert.deepEqual(reserve("branch:feat"), { allowed: true, count: 1 });
  assert.deepEqual(reserve("branch:feat"), { allowed: true, count: 2 });
  assert.deepEqual(reserve("branch:feat"), { allowed: false, count: 2 });
  assert.deepEqual(reserve("branch:other"), { allowed: true, count: 1 });
  assert.deepEqual(JSON.parse(readFileSync(path.join(stateDir, "model-spawns.json"), "utf8")), { "branch:feat": { opus: 2 }, "branch:other": { opus: 1 } });
});

test("reserveSpawn takes over a stale lock and refuses while a fresh one is held", () => {
  const stateDir = path.join(makeTempDir(), "sf");
  const lock = path.join(stateDir, "model-spawns.lock");
  mkdirSync(lock, { recursive: true });
  assert.throws(() => reserveSpawn({ stateDir, key: "k", model: "opus", limit: 1, waitMs: 50 }), /lock/);
  const old = new Date(Date.now() - 60_000);
  utimesSync(lock, old, old);
  assert.deepEqual(reserveSpawn({ stateDir, key: "k", model: "opus", limit: 1, waitMs: 50 }), { allowed: true, count: 1 });
  assert.equal(existsSync(lock), false);
});

test("reserveSpawn refuses a state file that does not parse instead of resetting the count", () => {
  const stateDir = path.join(makeTempDir(), "sf");
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(path.join(stateDir, "model-spawns.json"), "{");
  assert.throws(() => reserveSpawn({ stateDir, key: "k", model: "opus", limit: 3 }), /does not parse/);
  assert.equal(existsSync(path.join(stateDir, "model-spawns.lock")), false);
});
