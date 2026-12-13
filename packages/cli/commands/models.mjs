// sf models [check] [--role <role>]
// Prints the resolved agent model policy: the defaults merged with harness.models.json (ADR 0005).
//   sf models               the table of roles, agent types and budgets, with the source of each value
//   sf models --role <r>    one model alias, for scripts and skills
//   sf models check         validates harness.models.json
// Exit codes: 0 ok, 1 the file has problems (check), 2 usage error.
import { existsSync } from "node:fs";
import path from "node:path";
import { MODELS_FILE, ROLES, loadModelPolicy, roleTable } from "../lib/models.mjs";
import { failUsage, readCommandLine } from "./command-line.mjs";

const { values, positionals } = readCommandLine("models");
const [subcommand] = positionals;
if (subcommand !== undefined && subcommand !== "check") failUsage("models", `unknown subcommand "${subcommand}".`);
if (subcommand === "check" && values.role !== undefined) failUsage("models", "check takes no --role.");

const root = process.cwd();
const hasFile = existsSync(path.join(root, MODELS_FILE));
const { policy, sources, problems } = loadModelPolicy(root);
const problemLines = problems.map((problem) => `${MODELS_FILE}: ${problem}`);

if (subcommand === "check") {
  if (problems.length > 0) {
    console.error(problemLines.join("\n"));
    process.exit(1);
  }
  console.log(hasFile ? `${MODELS_FILE}: ok` : `no ${MODELS_FILE}: the defaults apply (sf init installs the file)`);
  process.exit(0);
}

if (values.role !== undefined) {
  if (!ROLES.includes(values.role)) failUsage("models", `unknown role "${values.role}" (roles: ${ROLES.join(", ")}).`);
  console.log(policy.roles[values.role]);
  if (problemLines.length > 0) console.error(problemLines.join("\n"));
  process.exit(0);
}

const agentLines = Object.entries(policy.agents).map(([type, role]) => `  ${type} → ${role}  ${sources.agents[type]}`);
const budgetLines = Object.entries(policy.budgets).map(([model, { perBranch }]) => `  ${model}: ${perBranch} per branch  ${sources.budgets[model]}`);
console.log(
  [
    `Model policy: the defaults${hasFile ? ` merged with ${MODELS_FILE}` : ` (no ${MODELS_FILE})`}`,
    "",
    roleTable(policy, sources),
    "",
    "Agent types:",
    ...agentLines,
    "",
    "Budgets:",
    ...(budgetLines.length > 0 ? budgetLines : ["  none"]),
    "",
    `Teammates: ${policy.teammates}  ${sources.teammates}`,
  ].join("\n")
);
if (problemLines.length > 0) {
  console.error(`\n${problemLines.join("\n")}\nThe defaults stand in for the invalid keys. Fix the file; sf models check exits 1 until then.`);
}
