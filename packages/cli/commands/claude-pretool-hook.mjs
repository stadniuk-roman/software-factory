#!/usr/bin/env node
// Claude Code PreToolUse hook (wired in .claude/settings.json). Zero dependencies.
//
// Checks each Bash command and each file read or write against
// harness.guard.json (scripts/lib/policy.mjs):
//   deny  → exit 2: Claude Code blocks the call and shows the agent stderr
//   ask   → permissionDecision "ask": the human confirms the call
//   allow → silent exit 0: the normal permission rules still apply
// Fails closed: unreadable input, a tool_input that is not an object, an
// internal error or a policy result without a known decision blocks the call.
// An invalid harness.guard.json (or one for a newer sf) applies its valid keys
// and the defaults, and every call that would be allowed asks instead.
// The policy module is imported inside the check, because a module that fails
// to load would otherwise exit 1, which Claude Code treats as non-blocking;
// "onFailure": "block" in settings.json also blocks when the hook cannot run
// (Claude Code v2.1.295+). A command, path or glob longer than 64 KB is not
// checked; the human confirms it.
//
// Glob is not hooked: it lists file names, not contents, and the
// permissions.deny Read rules cover its path. A Grep glob is checked as the
// files it may read.

import { readFileSync, existsSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

// tool → [policy kind, tool_input field holding the path].
const PATH_TOOLS = {
  Read: ["read", "file_path"],
  Grep: ["read", "path"],
  Edit: ["write", "file_path"],
  MultiEdit: ["write", "file_path"],
  Write: ["write", "file_path"],
  NotebookEdit: ["write", "notebook_path"],
};

const DECISIONS = ["allow", "ask", "deny"];
const MAX_INPUT_LENGTH = 65536;
const OVERSIZED_COMMAND_MESSAGE =
  `The command is longer than 64 KB (${MAX_INPUT_LENGTH} characters), too long for the guardrail check to inspect. ` +
  "Split it into smaller commands or a script file, or confirm it with the human.";
const OVERSIZED_PATH_MESSAGE =
  `The path or glob is longer than 64 KB (${MAX_INPUT_LENGTH} characters), too long for the guardrail check to inspect. ` +
  "Use a shorter path, or confirm it with the human.";
const MALFORMED_TOOL_INPUT_MESSAGE =
  "sf hook pretool: tool_input is not an object, so the call is blocked. Retry the call with its parameters as an object.";

function block(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

function ask(message) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: message },
    })
  );
  process.exit(0);
}

function readHookInput() {
  let parsed = null;
  try {
    parsed = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    parsed = null;
  }
  const isObject = parsed && typeof parsed === "object" && !Array.isArray(parsed);
  if (isObject && (parsed.cwd === undefined || typeof parsed.cwd === "string")) return parsed;
  return block(
    "sf hook pretool: could not read the hook input, so the call is blocked. Retry; if it persists, check the PreToolUse hook in .claude/settings.json."
  );
}

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// A field that is absent means the tool has nothing for the policy to check
// (Grep without a path or glob searches the cwd). A Grep glob is read
// relative to the Grep path, or the cwd. A field present with a non-string
// value goes to evaluate, which denies malformed calls.
function actionFor(toolName, toolInput) {
  const pathTool = PATH_TOOLS[toolName];
  if (toolName !== "Bash" && !pathTool) return null;
  if (!isPlainObject(toolInput)) return block(MALFORMED_TOOL_INPUT_MESSAGE);
  if (toolName === "Bash") return toolInput.command === undefined ? null : { kind: "command", value: toolInput.command };
  const [kind, field] = pathTool;
  const glob = toolName === "Grep" ? toolInput.glob : undefined;
  if (glob !== undefined) return { kind, value: toolInput[field] ?? ".", glob };
  return toolInput[field] === undefined ? null : { kind, value: toolInput[field] };
}

const isOversized = (value) => typeof value === "string" && value.length > MAX_INPUT_LENGTH;

// symbolic-ref also works on an unborn branch (no commits yet); detached HEAD → null. The full ref name: --short prints
// heads/main when a tag is also called main.
function currentBranch(cwd) {
  const res = spawnSync("git", ["symbolic-ref", "-q", "HEAD"], { cwd, encoding: "utf8", timeout: GIT_LOOKUP_TIMEOUT_MS });
  const head = res.status === 0 ? res.stdout.trim() : "";
  return head.startsWith("refs/heads/") ? head.slice("refs/heads/".length) : null;
}

// The only commands judged by another repository's branch. Each must be the whole command as written: nothing is
// emulated. In any other form, a bare push after a directory change that may leave the session repository asks
// (lib/policy.mjs).
const TARGET_PATH = "(/[A-Za-z0-9._/-]+)";
const PUSH_TAIL = "push(?: -u| --set-upstream)?(?: [A-Za-z0-9_][A-Za-z0-9_.-]*(?: HEAD)?)?";
const OTHER_DIRECTORY_PUSHES = [
  new RegExp(`^cd ${TARGET_PATH} && git ${PUSH_TAIL}$`),
  new RegExp(`^git -C ${TARGET_PATH} ${PUSH_TAIL}$`),
];
const GIT_LOCATION_VARIABLES = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"];
const PUSH_REDIRECT_KEYS = "^(push\\.default|remote\\..*\\.(push|mirror))$";
const SAME_BRANCH_PUSH_DEFAULTS = ["simple", "current", "nothing"];
const GIT_LOOKUP_TIMEOUT_MS = 5000;
const REDIRECTABLE_PUSH_MESSAGE =
  "The target repository has a detached HEAD, or git config that can send this push to another branch " +
  "(push.default other than simple, current or nothing, remote.<name>.push or remote.<name>.mirror). " +
  "Confirm with the human which branches are pushed.";

function otherPushDirectory(command) {
  if (typeof command !== "string") return null;
  const directory = OTHER_DIRECTORY_PUSHES.map((shape) => shape.exec(command)?.[1]).find(Boolean);
  return directory && !directory.split("/").includes("..") ? directory : null;
}

// Exit status 1 is git's "no such ref or key".
function lookUpGit(directory, args, acceptedStatuses) {
  const res = spawnSync("git", args, { cwd: directory, encoding: "utf8", timeout: GIT_LOOKUP_TIMEOUT_MS });
  if (res.error || !acceptedStatuses.includes(res.status)) throw new Error(`git ${args[0]} failed`);
  return res;
}

function keepsPushOnCurrentBranch(configEntries) {
  const settings = configEntries.split("\0").filter(Boolean).map((entry) => entry.split("\n"));
  if (settings.some(([key]) => key !== "push.default")) return false;
  return settings.length === 0 || SAME_BRANCH_PUSH_DEFAULTS.includes(settings.at(-1)[1]);
}

// null means the command is not one of the shapes or its target cannot be looked up.
function otherPushTarget(command) {
  const directory = otherPushDirectory(command);
  if (!directory || GIT_LOCATION_VARIABLES.some((name) => process.env[name] !== undefined)) return null;
  try {
    if (!statSync(directory).isDirectory()) return null;
    const repositoryRoot = lookUpGit(directory, ["rev-parse", "--show-toplevel"], [0]).stdout.replace(/\n$/, "");
    // The full ref name: --short prints heads/main when a tag is also called main.
    const head = lookUpGit(directory, ["symbolic-ref", "-q", "HEAD"], [0, 1]).stdout.trim();
    const branch = head.startsWith("refs/heads/") ? head.slice("refs/heads/".length) : null;
    const config = lookUpGit(directory, ["config", "--includes", "-z", "--get-regexp", PUSH_REDIRECT_KEYS], [0, 1]).stdout;
    return { repositoryRoot, branch, isPredictable: branch !== null && keepsPushOnCurrentBranch(config) };
  } catch {
    return null;
  }
}

// Each policy's problems are kept with the file they come from: the session repository's, or a push target's.
function loadPolicyFile(repositoryRoot, { loadPolicy, POLICY_FILE }) {
  const { policy, problems } = loadPolicy(repositoryRoot);
  return { policy, invalidFiles: problems.length > 0 ? [{ file: path.join(repositoryRoot, POLICY_FILE), problems }] : [] };
}

function withTargetProtectedBranches(session, target, policyModule) {
  if (!existsSync(path.join(target.repositoryRoot, policyModule.POLICY_FILE))) return session;
  const { policy, invalidFiles } = loadPolicyFile(target.repositoryRoot, policyModule);
  return {
    policy: { ...session.policy, protectedBranches: [...new Set([...session.policy.protectedBranches, ...policy.protectedBranches])] },
    invalidFiles: [...session.invalidFiles, ...invalidFiles],
  };
}

// An invalid policy file fails closed without blocking the edit that fixes it: what the policy would allow asks.
const invalidPolicyMessage = (invalidFiles) =>
  invalidFiles
    .map(({ file, problems }) => `${file} ${problems.length === 1 ? "has a problem" : "has problems"}:\n${problems.map((problem) => `- ${problem}`).join("\n")}`)
    .join("\n") +
  "\nSo the guard asks the human for every call it would allow. Run sf check docs, then fix the file " +
  "(syntax: docs/SECURITY.md, Guardrail policy).";

// Agent calls (Task is its old name) are judged by harness.models.json (lib/models.mjs, ADR 0005), fail closed.
async function judgeSpawnCall({ tool_input: toolInput, cwd: inputCwd, session_id: sessionId }) {
  if (!isPlainObject(toolInput)) block(MALFORMED_TOOL_INPUT_MESSAGE);
  let result;
  try {
    const root = process.env.CLAUDE_PROJECT_DIR || inputCwd || process.cwd();
    const { judgeSpawnInRepo } = await import("../lib/models.mjs");
    result = judgeSpawnInRepo({ root, cwd: inputCwd || root, sessionId, toolInput });
  } catch (err) {
    block(`sf hook pretool: the model policy check failed (${err.message}), so the call is blocked. Run sf models check, then retry.`);
  }
  if (result?.decision === "deny") block(result.message);
  if (result?.decision === "ask") ask(result.message);
  if (result?.decision !== "allow") block("sf hook pretool: the model policy returned no decision, so the call is blocked.");
  process.exit(0);
}

const hookInput = readHookInput();
if (hookInput.tool_name === "Agent" || hookInput.tool_name === "Task") await judgeSpawnCall(hookInput);
const action = actionFor(hookInput.tool_name, hookInput.tool_input);
if (!action) process.exit(0);
if (action.kind === "command" && isOversized(action.value)) ask(OVERSIZED_COMMAND_MESSAGE);
if (action.kind !== "command" && (isOversized(action.value) || isOversized(action.glob))) ask(OVERSIZED_PATH_MESSAGE);

try {
  const root = process.env.CLAUDE_PROJECT_DIR || hookInput.cwd || process.cwd();
  const cwd = hookInput.cwd || root;
  const policyModule = await import("../lib/policy.mjs");
  const { evaluate, expandShellGlob } = policyModule;
  // Read for every command: the shell can spell git so that no text search finds it (g''it, \git).
  const isCommand = action.kind === "command" && typeof action.value === "string";
  const target = action.kind === "command" ? otherPushTarget(action.value) : null;
  const session = loadPolicyFile(root, policyModule);
  const { policy, invalidFiles } = target ? withTargetProtectedBranches(session, target, policyModule) : session;
  let result = evaluate(policy, action, {
    root,
    cwd,
    currentBranch: target ? target.branch : isCommand ? currentBranch(cwd) : null,
    pushTargetResolved: Boolean(target),
    pathExists: (p) => existsSync(path.resolve(cwd, p)),
    expandGlob: (glob, budget) => expandShellGlob(glob, cwd, budget),
  });
  if (target && !target.isPredictable && result?.decision === "allow") result = { decision: "ask", message: REDIRECTABLE_PUSH_MESSAGE };
  if (!DECISIONS.includes(result?.decision)) {
    throw new Error(`the policy returned no allow, ask or deny decision (got ${JSON.stringify(result?.decision) ?? "nothing"})`);
  }
  if (result.decision === "deny") block(`Blocked by harness guardrails:\n${result.message}`);
  if (invalidFiles.length > 0) ask([result.message, invalidPolicyMessage(invalidFiles)].filter(Boolean).join("\n"));
  if (result.decision === "ask") ask(result.message);
} catch (err) {
  block(
    `sf hook pretool: the policy check failed (${err.message}), so the call is blocked. ` +
      "Run sf check docs to validate harness.guard.json, then retry."
  );
}
process.exit(0);
