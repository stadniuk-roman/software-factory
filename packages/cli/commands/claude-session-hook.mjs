#!/usr/bin/env node
// Claude Code SessionStart hook (wired in .claude/settings.json). Zero dependencies.
//
// Puts the resolved model policy (harness.models.json, ADR 0005) in the agent's context, so spawns name the right
// model without a Bash call each, and warns when the session runs on another model than the lead role: no hook can
// enforce the main session's model. Never blocks: any failure still exits 0 with what it could say.

import { readFileSync } from "node:fs";
import { isatty } from "node:tty";

function readHookInput() {
  if (isatty(0)) return {};
  try {
    const parsed = JSON.parse(readFileSync(0, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function contextFor(hookInput, { loadModelPolicy, modelFamily, roleTable, MODELS_FILE }) {
  const root = process.env.CLAUDE_PROJECT_DIR || (typeof hookInput.cwd === "string" ? hookInput.cwd : "") || process.cwd();
  const { policy, problems } = loadModelPolicy(root);
  const agentTypes = Object.entries(policy.agents).map(([type, role]) => `${type} → ${role}`).join(", ");
  const lines = [
    `Model policy (${MODELS_FILE}; sf models shows where each value comes from):`,
    roleTable(policy),
    `Every Agent call passes model: the model of its role. A subagent_type mapped to a role takes that role (${agentTypes}); ` +
      "any other spawn puts [role: <role>] in its description. A teammate's prompt also has a line model: <alias>. " +
      "A spawn without a role names haiku, sonnet, opus or fable. " +
      "sf hook pretool blocks a spawn that does not follow the policy.",
  ];
  const budgets = Object.entries(policy.budgets).map(([model, { perBranch }]) => `${model} ${perBranch} per branch`);
  if (budgets.length > 0) lines.push(`Spawn budgets: ${budgets.join(", ")}.`);
  const teamRule = {
    allow: "Prefer background subagents (no name); start an agent team only when builders must agree on a contract while both write code.",
    ask: "Teammates are \"ask\": prefer background subagents (no name); a teammate spawn needs [team: <reason>] in its description and the human's approval.",
    deny: "Teammates are \"deny\": spawn background subagents (no name), never an agent team.",
  }[policy.teammates];
  lines.push(teamRule);
  lines.push("The lead (main session) delegates build work to builder subagents and edits at most about 20 lines itself per plan step (per PR without a plan); the feature skill has the rule. A builder or teammate builds its own task and does not re-delegate.");
  const lead = policy.roles.lead;
  const family = modelFamily(hookInput.model);
  if (lead !== "inherit" && family !== null && family !== lead) {
    lines.push(
      `Warning: this session runs on "${hookInput.model}", but the lead role in ${MODELS_FILE} is "${lead}". ` +
        `Tell the human at the start of your reply; they switch with /model ${lead}.`
    );
  }
  if (problems.length > 0) lines.push(`${MODELS_FILE} has problems; the defaults stand in for the invalid keys:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  return lines.join("\n");
}

const hookInput = readHookInput();
let additionalContext;
try {
  additionalContext = contextFor(hookInput, await import("../lib/models.mjs"));
} catch (err) {
  additionalContext = `sf hook session could not read the model policy (${err.message}). Run sf models check.`;
}
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
process.exit(0);
