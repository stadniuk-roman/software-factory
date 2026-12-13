// The agent model policy (docs/decisions/0005-agent-model-policy.md). Zero dependencies.
//
// harness.models.json maps each agent role to a model alias. sf hook pretool judges every Agent call against it,
// sf hook session puts it in the agent's context, sf models prints it. These defaults are the only place in sf that
// names a model for a role.

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, renameSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";

export const MODELS_FILE = "harness.models.json";
const FORMAT_VERSION = 1;

export const ROLES = Object.freeze([
  "lead",
  "builder",
  "fixer",
  "e2e",
  "reviewer",
  "advisor",
  "spec-review",
  "spec-review-cross",
  "search",
  "digest",
  "mechanical-edit",
]);
const MODEL_ALIASES = Object.freeze(["haiku", "sonnet", "opus", "fable"]);
const ROLE_ALIASES = Object.freeze([...MODEL_ALIASES, "inherit"]);
// Spawn aliases whose model changes with the account or over time: they can only stand for "the parent's model".
const MOVING_ALIASES = Object.freeze(["best", "default", "opusplan"]);
const SOURCE_DEFAULT = "default";

function deepFreeze(value) {
  for (const child of Object.values(value)) if (child && typeof child === "object") deepFreeze(child);
  return Object.freeze(value);
}

export const DEFAULT_MODEL_POLICY = deepFreeze({
  version: FORMAT_VERSION,
  roles: {
    lead: "inherit",
    builder: "sonnet",
    fixer: "sonnet",
    e2e: "sonnet",
    reviewer: "sonnet",
    advisor: "opus",
    "spec-review": "sonnet",
    "spec-review-cross": "opus",
    search: "sonnet",
    digest: "sonnet",
    "mechanical-edit": "sonnet",
  },
  agents: { "sf:reviewer": "reviewer", "sf:advisor": "advisor" },
  budgets: {},
  teammates: "allow",
});

const TEAMMATE_MODES = Object.freeze(["allow", "ask", "deny"]);

// What sf init --models writes (ADR 0006). default is the file as installed.
export const MODEL_PRESETS = deepFreeze({
  default: {},
  economy: {
    roles: { search: "haiku", digest: "haiku", "mechanical-edit": "haiku" },
    // Explore is Claude Code's read-only search agent: the search role holds it to that role's model.
    agents: { Explore: "search" },
    budgets: { opus: { perBranch: 3 } },
  },
});

// sf init --teams: whether agent teams are on (the settings env) and how the hook treats a teammate spawn.
export const TEAM_MODES = deepFreeze({ off: null, ask: "ask", on: "allow" });

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const quoted = (value) => JSON.stringify(value);

function defaultSources(policy) {
  return {
    roles: Object.fromEntries(Object.keys(policy.roles).map((role) => [role, SOURCE_DEFAULT])),
    agents: Object.fromEntries(Object.keys(policy.agents).map((type) => [type, SOURCE_DEFAULT])),
    budgets: {},
    teammates: SOURCE_DEFAULT,
  };
}

function parseRoles(raw, policy, sources, problems) {
  for (const [role, model] of Object.entries(raw)) {
    if (!ROLES.includes(role)) problems.push(`unknown role "${role}" (roles: ${ROLES.join(", ")})`);
    else if (!ROLE_ALIASES.includes(model)) problems.push(`"roles.${role}" is ${quoted(model)}; use one of ${ROLE_ALIASES.join(", ")}`);
    else {
      policy.roles[role] = model;
      sources.roles[role] = MODELS_FILE;
    }
  }
}

function parseAgents(raw, policy, sources, problems) {
  for (const [type, role] of Object.entries(raw)) {
    if (type.trim() === "") problems.push('"agents" has an empty agent type');
    else if (!ROLES.includes(role)) problems.push(`"agents.${type}" is ${quoted(role)}, not a role (roles: ${ROLES.join(", ")})`);
    else if (role === "lead") problems.push(`"agents.${type}" is "lead", the main session; map the agent type to the role of its job`);
    else {
      policy.agents[type] = role;
      sources.agents[type] = MODELS_FILE;
    }
  }
}

function parseBudgets(raw, policy, sources, problems) {
  for (const [model, budget] of Object.entries(raw)) {
    if (!MODEL_ALIASES.includes(model)) {
      problems.push(`"budgets" names unknown model "${model}"; use one of ${MODEL_ALIASES.join(", ")}`);
      continue;
    }
    if (!isPlainObject(budget)) {
      problems.push(`"budgets.${model}" must be an object such as { "perBranch": 2 }`);
      continue;
    }
    for (const [field, value] of Object.entries(budget)) {
      if (field !== "perBranch") problems.push(`unknown field "budgets.${model}.${field}" (only perBranch)`);
      else if (!Number.isInteger(value) || value < 1) problems.push(`"budgets.${model}.perBranch" must be a positive integer`);
      else {
        policy.budgets[model] = { perBranch: value };
        sources.budgets[model] = MODELS_FILE;
      }
    }
  }
}

const SECTIONS = { roles: parseRoles, agents: parseAgents, budgets: parseBudgets };

// Parses the text of harness.models.json (null means no file: the defaults). An invalid key keeps its default and is
// reported; text that does not parse is ignored. Returns fresh copies callers may change.
export function parseModelPolicy(text) {
  const policy = structuredClone(DEFAULT_MODEL_POLICY);
  const sources = defaultSources(policy);
  const problems = [];
  if (text === null) return { policy, sources, problems };
  let raw;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ""));
  } catch (err) {
    return { policy, sources, problems: [`${MODELS_FILE} does not parse as JSON (${err.message})`] };
  }
  if (!isPlainObject(raw)) return { policy, sources, problems: [`${MODELS_FILE} must hold a JSON object`] };
  if (raw.version !== FORMAT_VERSION) {
    const newer = Number.isInteger(raw.version) && raw.version > FORMAT_VERSION;
    problems.push(newer ? `"version" ${raw.version} is for a newer sf; this sf reads version ${FORMAT_VERSION}` : `"version" must be ${FORMAT_VERSION}`);
  }
  for (const key of Object.keys(raw)) {
    if (!["$comment", "version", "teammates", ...Object.keys(SECTIONS)].includes(key)) problems.push(`unknown key "${key}"`);
  }
  if ("teammates" in raw) {
    if (TEAMMATE_MODES.includes(raw.teammates)) {
      policy.teammates = raw.teammates;
      sources.teammates = MODELS_FILE;
    } else {
      // A typo such as "Deny" must not fall back to allow: the human decides until the file is fixed.
      policy.teammates = "ask";
      sources.teammates = MODELS_FILE;
      problems.push(`"teammates" is ${quoted(raw.teammates)}; use allow, ask or deny (ask applies until it is fixed)`);
    }
  }
  for (const [section, parse] of Object.entries(SECTIONS)) {
    if (!(section in raw)) continue;
    if (isPlainObject(raw[section])) parse(raw[section], policy, sources, problems);
    else problems.push(`"${section}" must be an object`);
  }
  return { policy, sources, problems };
}

export function loadModelPolicy(root) {
  const file = path.join(root, MODELS_FILE);
  return parseModelPolicy(existsSync(file) ? readFileSync(file, "utf8") : null);
}

const MARKER = /\[role:\s*([^\]\s]*)\s*\]/gi;

// The role of an Agent call: the agents map of its subagent_type, else a [role: <role>] marker in the description.
// Only the description is read, because a prompt may quote skill text or a diff that carries another marker.
export function roleOfSpawn(policy, toolInput) {
  const type = typeof toolInput.subagent_type === "string" ? toolInput.subagent_type : "";
  const typeRole = Object.hasOwn(policy.agents, type) ? policy.agents[type] : null;
  const description = typeof toolInput.description === "string" ? toolInput.description : "";
  const markers = [...new Set([...description.matchAll(MARKER)].map((match) => match[1].toLowerCase()))];
  if (markers.length > 1) return { problem: `the description names more than one role (${markers.join(", ")}); keep one [role: <role>] marker` };
  const markerRole = markers[0] ?? null;
  if (markerRole !== null && !ROLES.includes(markerRole)) return { problem: `the description marker names unknown role "${markerRole}" (roles: ${ROLES.join(", ")})` };
  if (typeRole && markerRole && typeRole !== markerRole) {
    return { problem: `subagent_type "${type}" maps to role "${typeRole}" in ${MODELS_FILE}, but the description marker says "${markerRole}"; drop the marker or fix it` };
  }
  return { role: typeRole ?? markerRole, mappedType: typeRole ? type : null };
}

// sonnet[1m] is Sonnet with a longer context: the same model for the policy.
const baseAlias = (model) => model.replace(/\[1m\]$/i, "").toLowerCase();

export function modelFamily(modelId) {
  if (typeof modelId !== "string") return null;
  const lowered = modelId.toLowerCase();
  return MODEL_ALIASES.find((alias) => lowered === alias || lowered.includes(`-${alias}`) || lowered.startsWith(`${alias}-`)) ?? null;
}

const deny = (message) => ({ decision: "deny", message });
const fixHint = (role, expected) => `Spawn it with model: "${expected}" (${MODELS_FILE}; sf models --role ${role} prints it).`;

// A line of its own, so prose such as "the field model: string" is not read as the teammate's model.
const TEAMMATE_MODEL = /^[ \t]*model:[ \t]*([A-Za-z]+(?:\[1m\])?)[ \t]*$/gim;

function forcedModel(env) {
  if (!["1", "true"].includes(String(env.CLAUDE_CODE_SUBAGENT_MODEL_FORCE ?? "").toLowerCase())) return null;
  return env.CLAUDE_CODE_SUBAGENT_MODEL ? env.CLAUDE_CODE_SUBAGENT_MODEL : null;
}

// The one model a teammate's prompt names on a line of its own: { model } or { problem }.
function teammateModel(toolInput, wanted) {
  const prompt = typeof toolInput.prompt === "string" ? toolInput.prompt : "";
  const named = [...new Set([...prompt.matchAll(TEAMMATE_MODEL)].map((match) => baseAlias(match[1])))];
  if (named.length === 1 && MODEL_ALIASES.includes(named[0])) return { model: named[0] };
  return {
    problem:
      `a teammate runs on the model its spawn prompt names, and this prompt ${named.length === 0 ? "names none" : `names ${named.join(", ")}`}. ` +
      `Write "model: ${wanted ?? "<alias>"}"${wanted ? "" : ` (${MODEL_ALIASES.join(", ")})`} once, on a line of its own`,
  };
}

// A named Agent call starts a teammate when agent teams are on, "unless the call is a fork or passes isolation on the
// call itself" (Claude Code docs, agent teams). Only a real isolation value exempts it from the teammates rule; every
// named spawn still names its model on a prompt line, since sf cannot tell which runs on the prompt's model.
const isNamedSpawn = (toolInput) => typeof toolInput.name === "string" && toolInput.name !== "";
const isTeammateSpawn = (toolInput) => isNamedSpawn(toolInput) && !(typeof toolInput.isolation === "string" && toolInput.isolation !== "");
const TEAM_MARKER = /\[team:\s*([^\]]*?)\s*\]/i;

// allow → { decision, role, model, askTeammate? }, where model is the alias the subagent runs on (null when unknown)
// and askTeammate the reason a teammate gives when teammates is "ask"; deny → { decision, message }.
export function judgeSpawn(policy, toolInput, env = process.env) {
  const result = judgeModel(policy, toolInput, env);
  if (result.decision !== "allow" || !isTeammateSpawn(toolInput) || policy.teammates === "allow") return result;
  if (policy.teammates === "deny") {
    return deny(`Blocked by the model policy: teammates is "deny" in ${MODELS_FILE}, so no agent team is started. Spawn a background subagent instead (no name).`);
  }
  const description = typeof toolInput.description === "string" ? toolInput.description : "";
  const reason = description.match(TEAM_MARKER)?.[1] ?? "";
  if (reason.replace(/\s/g, "").length < 3) {
    return deny(
      `Blocked by the model policy: teammates is "ask" in ${MODELS_FILE}. A teammate is a full session; a background subagent (no name) costs less. ` +
        `If builders must agree on a contract while both write code, put [team: <reason>] in the description and the human decides.`
    );
  }
  return { ...result, askTeammate: reason };
}

function judgeModel(policy, toolInput, env) {
  const blocked = (problem) => deny(`Blocked by the model policy: ${problem}.`);
  const { role, problem, mappedType } = roleOfSpawn(policy, toolInput);
  if (problem) return blocked(problem);
  if (role === "lead") return blocked(`role "lead" is the main session, not a spawn; pick the role of the job (sf models lists them)`);
  const given = toolInput.model;
  if (given !== undefined && typeof given !== "string") return blocked(`the Agent call's model must be a string alias such as "sonnet"`);
  const model = given === undefined ? null : baseAlias(given);

  let named = null;
  if (isNamedSpawn(toolInput)) {
    const roleAlias = role ? policy.roles[role] : null;
    const teammate = teammateModel(toolInput, roleAlias && roleAlias !== "inherit" ? roleAlias : null);
    if (teammate.problem) return blocked(role ? `${teammate.problem} for role "${role}" (${MODELS_FILE})` : teammate.problem);
    named = teammate.model;
    if (model !== null && model !== named) return blocked(`the spawn passes "${given}", but the teammate's prompt names "${named}", which is the model it runs on; make them agree`);
  }

  if (role === null) {
    const effective = model ?? named;
    if (effective === null) {
      return blocked(
        `every Agent call names its model, and this one names no model. ` +
          `Put [role: <role>] in the description and pass that role's model (${MODELS_FILE}; sf models lists the roles), ` +
          `or pass the model this job needs`
      );
    }
    if (!MODEL_ALIASES.includes(effective)) {
      return blocked(`"${given}" is not one of ${MODEL_ALIASES.join(", ")}. Name the model of a spawn without a role by one of them, so its budget can count it`);
    }
    return withForcedModel({ decision: "allow", role, model: effective }, null, env);
  }

  const expected = policy.roles[role];
  if (expected === "inherit") {
    if (named !== null) return withForcedModel({ decision: "allow", role, model: named }, null, env);
    if (model === null || MOVING_ALIASES.includes(model)) return withForcedModel({ decision: "allow", role, model: null }, null, env);
    return blocked(`role "${role}" is "inherit" in ${MODELS_FILE}, so it runs on the parent's model, but the spawn passes "${given}". Pass no model`);
  }
  if (model === null) return deny(`Blocked by the model policy: role "${role}" runs on "${expected}", but the spawn passes no model. ${fixHint(role, expected)}`);
  if (model !== expected) {
    const otherJob = mappedType
      ? ` subagent_type "${mappedType}" takes role "${role}" from "agents"; a job that needs another model is a general-purpose spawn with that job's [role: <role>].`
      : "";
    return deny(`Blocked by the model policy: role "${role}" runs on "${expected}", but the spawn passes "${given}". ${fixHint(role, expected)}${otherJob}`);
  }
  return withForcedModel({ decision: "allow", role, model }, expected, env);
}

// CLAUDE_CODE_SUBAGENT_MODEL_FORCE makes the environment's model win over the spawn's: the agent cannot change it.
// expected is the role's alias, or null when any model satisfies the policy.
function withForcedModel(result, expected, env) {
  const forced = forcedModel(env);
  if (forced === null) return result;
  const family = modelFamily(forced);
  if (expected && family !== expected) {
    return deny(
      `Blocked by the model policy: CLAUDE_CODE_SUBAGENT_MODEL_FORCE runs every subagent on "${forced}", but role "${result.role}" ` +
        `runs on "${expected}" (${MODELS_FILE}). The agent cannot change this: ask the human to unset CLAUDE_CODE_SUBAGENT_MODEL_FORCE or change the policy.`
    );
  }
  return { ...result, model: family };
}

const LOCK_STALE_MS = 10_000;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function acquireLock(lock, waitMs) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      mkdirSync(lock);
      return;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
    // Renaming is atomic: of two spawns that find the same stale lock, only one takes it over.
    let stale = false;
    try {
      stale = Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS;
    } catch {}
    if (stale) {
      const removed = `${lock}.stale-${process.pid}-${Date.now()}`;
      try {
        renameSync(lock, removed);
        rmSync(removed, { recursive: true, force: true });
      } catch {}
      continue;
    }
    if (Date.now() >= deadline) throw new Error(`the budget lock ${lock} is held by another spawn; retry the call`);
    sleep(25);
  }
}

// Counts one spawn of `model` under `key` unless the count already reached `limit`.
export function reserveSpawn({ stateDir, key, model, limit, waitMs = 3000 }) {
  mkdirSync(stateDir, { recursive: true });
  const lock = path.join(stateDir, "model-spawns.lock");
  const file = path.join(stateDir, "model-spawns.json");
  acquireLock(lock, waitMs);
  try {
    let counts = {};
    if (existsSync(file)) {
      try {
        counts = JSON.parse(readFileSync(file, "utf8"));
      } catch {
        throw new Error(`the budget state ${file} does not parse; the human deletes it to start the counts over`);
      }
      if (!isPlainObject(counts)) throw new Error(`the budget state ${file} does not parse; the human deletes it to start the counts over`);
    }
    const count = Number.isInteger(counts[key]?.[model]) ? counts[key][model] : 0;
    if (count >= limit) return { allowed: false, count };
    counts[key] = { ...(isPlainObject(counts[key]) ? counts[key] : {}), [model]: count + 1 };
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(counts, null, 2)}\n`);
    renameSync(temporary, file);
    return { allowed: true, count: count + 1 };
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

const GIT_TIMEOUT_MS = 5000;

function git(cwd, args) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", timeout: GIT_TIMEOUT_MS });
  return res.status === 0 ? res.stdout.trim() : null;
}

// Per branch in <git common dir>/sf, shared by worktrees; per session when HEAD is detached or there is no git.
function budgetScope(cwd, root, sessionId) {
  const sessionKey = `session:${typeof sessionId === "string" && sessionId !== "" ? sessionId : "unknown"}`;
  const commonDir = git(cwd, ["rev-parse", "--git-common-dir"]);
  if (commonDir === null) {
    const rootHash = createHash("sha256").update(path.resolve(root)).digest("hex").slice(0, 16);
    return { stateDir: path.join(tmpdir(), `sf-model-spawns-${rootHash}`), key: sessionKey, label: "this session" };
  }
  const stateDir = path.join(path.resolve(cwd, commonDir), "sf");
  const head = git(cwd, ["symbolic-ref", "-q", "HEAD"]) ?? "";
  if (!head.startsWith("refs/heads/")) return { stateDir, key: sessionKey, label: "this session (detached HEAD)" };
  const branch = head.slice("refs/heads/".length);
  return { stateDir, key: `branch:${branch}`, label: `branch "${branch}"` };
}

const problemsMessage = (problems) =>
  `${MODELS_FILE} ${problems.length === 1 ? "has a problem" : "has problems"}:\n${problems.map((problem) => `- ${problem}`).join("\n")}\n` +
  `So every spawn the model policy would allow asks the human. Run sf models check, then fix the file.`;

// The hook's decision on one Agent call: { decision: "allow" | "ask" | "deny", message }.
export function judgeSpawnInRepo({ root, cwd = root, sessionId, toolInput, env = process.env }) {
  const { policy, problems } = loadModelPolicy(root);
  const result = judgeSpawn(policy, toolInput, env);
  if (result.decision === "deny") return { decision: "deny", message: `${result.message}\nPolicy: ${path.join(root, MODELS_FILE)}` };
  // Counted before asking: a human who approves does not switch the budget off. A spawn stopped later stays counted.
  const budget = result.model ? policy.budgets[result.model] : undefined;
  const scope = budget ? budgetScope(cwd, root, sessionId) : null;
  const allowed = budget ? reserveSpawn({ stateDir: scope.stateDir, key: scope.key, model: result.model, limit: budget.perBranch }).allowed : true;
  if (allowed) {
    const asks = [];
    if (result.askTeammate) {
      asks.push(
        `teammate "${toolInput.name}" asks to start an agent team: ${result.askTeammate}. teammates is "ask" in ${MODELS_FILE}; ` +
          "a background subagent costs less. Approve only when builders must agree on a contract while both write code."
      );
    }
    if (problems.length > 0) asks.push(problemsMessage(problems));
    return asks.length > 0 ? { decision: "ask", message: asks.join("\n") } : { decision: "allow" };
  }
  return {
    decision: "deny",
    message:
      `Blocked by the model policy: ${scope.label} has used its budget of ${budget.perBranch} "${result.model}" ` +
      `spawn${budget.perBranch === 1 ? "" : "s"} per branch (budgets in ${path.join(root, MODELS_FILE)}). ` +
      `Use a cheaper model where the role allows it, or ask the human to raise the budget.`,
  };
}

// The text of harness.models.json for a new install: the template with a preset and a team mode applied.
export function presetModelsText(templateText, { models = "default", teams = "off" } = {}) {
  const preset = MODEL_PRESETS[models];
  const teammates = TEAM_MODES[teams];
  if (Object.keys(preset).length === 0 && teammates === null) return templateText;
  const file = JSON.parse(templateText);
  file.roles = { ...file.roles, ...preset.roles };
  file.agents = { ...file.agents, ...preset.agents };
  file.budgets = { ...file.budgets, ...preset.budgets };
  if (teammates !== null) file.teammates = teammates;
  return `${JSON.stringify(file, null, 2)}\n`;
}

// What to change by hand in a kept harness.models.json for the same preset and team mode.
export function presetModelsNotes({ models = "default", teams = "off" } = {}) {
  const notes = [];
  const preset = MODEL_PRESETS[models];
  const byModel = Object.entries(preset.roles ?? {}).reduce((groups, [role, model]) => ({ ...groups, [model]: [...(groups[model] ?? []), `"${role}"`] }), {});
  const roleParts = Object.entries(byModel).map(([model, roles]) => `${roles.length > 1 ? `${roles.slice(0, -1).join(", ")} and ${roles.at(-1)}` : roles[0]} to "${model}"`);
  const asJson = (value) => JSON.stringify(value).replace(/([{:,])/g, "$1 ").replace(/}/g, " }");
  const objectParts = ["agents", "budgets"].filter((key) => Object.keys(preset[key] ?? {}).length > 0).map((key) => `"${key}": ${asJson(preset[key])}`);
  if (roleParts.length + objectParts.length > 0) notes.push(`set ${[...roleParts, ...objectParts].join(" and ")} (--models ${models})`);
  if (TEAM_MODES[teams] !== null) notes.push(`set "teammates": "${TEAM_MODES[teams]}" (--teams ${teams})`);
  return notes;
}

export function roleTable(policy, sources) {
  const width = Math.max(...ROLES.map((role) => role.length));
  return ROLES.map((role) => {
    const source = sources ? `  ${sources.roles[role]}` : "";
    return `${role.padEnd(width)}  ${policy.roles[role].padEnd(7)}${source}`.trimEnd();
  }).join("\n");
}
