// sf init [dir] [--name <name>] [--description <text>] [--update] [--force]
//         [--git-hooks] [--runner <prefix>]
// Installs the harness into a new or existing repo. A project's own files are never overwritten; a rerun only adds
// missing files; --update refreshes the managed workflows that are still untouched, and --force replaces edited ones after keeping a .bak.
// Exit codes: 0 done, 1 a file under .claude/ or .github/ was not written, 2 refused.
// Outside a git repository it installs and warns.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import {
  HARNESS_FILE,
  PACKAGE_NAME,
  RUNNER_PREFIX,
  installGitHooks,
  installScaffold,
  isHarnessStarterInstall,
  LEGACY_PACKAGE_NAME,
  legacyRegistryNotes,
  mergeNotesFor,
  pendingMergeNotes,
} from "../lib/scaffold.mjs";
import { Cancelled, createPrompter, createStyle } from "../lib/prompt.mjs";
import { proposeVersion1Guard } from "../lib/guard-migration.mjs";
import { MODEL_PRESETS, TEAM_MODES } from "../lib/models.mjs";
import { loadPolicy, POLICY_FILE } from "../lib/policy.mjs";
import { describeStaleReference, staleReferences } from "../lib/stale-references.mjs";
import { fail, readCommandLine } from "./command-line.mjs";

const CLI_ROOT = path.join(import.meta.dirname, "..");
const TEMPLATES_DIR = path.join(CLI_ROOT, "templates");
const VERSION = JSON.parse(readFileSync(path.join(CLI_ROOT, "package.json"), "utf8")).version;
const CALLS_REMOVED_COMMAND = [".github/workflows/doc-gardening.yml", ".github/workflows/evals.yml"];

const refuse = (message) => fail("init", message);

const { values: options, positionals } = readCommandLine("init");
const flags = { ...options, gitHooks: options["git-hooks"], target: path.resolve(positionals[0] ?? process.cwd()) };
const { target } = flags;

for (const [flag, choices] of [["models", Object.keys(MODEL_PRESETS)], ["teams", Object.keys(TEAM_MODES)]]) {
  if (flags[flag] !== undefined && !choices.includes(flags[flag])) refuse(`--${flag} takes ${choices.join(", ")}, got ${JSON.stringify(flags[flag])}.`);
}
if (flags.runner && !RUNNER_PREFIX.test(flags.runner)) refuse(`--runner takes a plain command prefix such as "pnpm exec", got ${JSON.stringify(flags.runner)}.`);
let nearest = target;
while (!existsSync(nearest)) nearest = path.dirname(nearest);
if (!statSync(nearest).isDirectory()) refuse(`${nearest} is not a directory.`);
if (isHarnessStarterInstall(target)) {
  refuse(`${target} looks like a harness-starter 3.x install, which sf 1.0 no longer migrates; migrate first with @stadniuk-roman/sf 0.9.x from GitHub Packages (needs a token). Nothing was changed.`);
}

let { name, description, models, teams } = flags;
const askOnce = process.stdin.isTTY && !flags.update && !existsSync(path.join(target, HARNESS_FILE));
async function choose(prompt, question, choices) {
  for (;;) {
    const answer = (await prompt.question(`${question} [${choices[0]}]: `)).trim() || choices[0];
    if (choices.includes(answer)) return answer;
    console.log(`  Answer one of: ${choices.join(", ")}.`);
  }
}
// A call that passes --name and --description is scripted: it gets no new questions. A file that exists is kept, so
// asking how to write it would only print notes.
const scripted = Boolean(flags.name && flags.description);
const askModels = askOnce && !scripted && !models && !existsSync(path.join(target, "harness.models.json"));
const askTeams = askOnce && !scripted && !teams && !existsSync(path.join(target, ".claude", "settings.json"));
// Guided: arrow-key menus, a preview and a confirm screen, and a colored summary. Scripted runs and piped output stay plain.
const guidedUpdate = Boolean(flags.update && process.stdin.isTTY && process.stdout.isTTY);
const guided = guidedUpdate || (askOnce && !scripted && Boolean(process.stdout.isTTY));
const ui = createStyle(guided ? process.stdout : {});

function groupedPaths(files) {
  if (files.length <= 3) return files.join(", ");
  const groups = [...new Set(files.map((file) => (file.includes("/") ? `${file.split("/")[0]}/` : file)))];
  return groups.length > 6 ? `${groups.slice(0, 6).join(", ")}, ...` : groups.join(", ");
}

const scaffold = (extra = {}) =>
  installScaffold({
    templatesDir: TEMPLATES_DIR,
    target,
    version: VERSION,
    name,
    description,
    runner: flags.runner,
    update: flags.update,
    force: flags.force,
    today: new Date().toISOString().slice(0, 10),
    models,
    teams,
    ...extra,
  });

async function askInstallQuestions(prompter) {
  name ||= await prompter.text("Project name", { initial: path.basename(target) });
  description ||= (await prompter.text("One-line project description")) || undefined;
  if (askModels) {
    models = await prompter.select("Models", [
      { value: "default", label: "default", hint: "today's models" },
      { value: "economy", label: "economy", hint: "haiku for search and digests, at most 3 opus spawns per branch" },
    ]);
  }
  if (askTeams) {
    teams = await prompter.select("Agent teams", [
      { value: "off", label: "off", hint: "no teammates" },
      { value: "ask", label: "ask", hint: "each teammate needs a reason and your approval" },
      { value: "on", label: "on", hint: "teammates start without asking" },
    ]);
  }
}

// The dry run makes the same choices the real run then makes, so the preview is what gets written.
function printPreview(preview) {
  const line = (marker, files, text) => {
    if (files.length > 0) console.log(`  ${marker} ${files.length} ${text} ${ui.dim(`(${groupedPaths(files)})`)}`);
  };
  console.log(`\n  ${ui.bold(guidedUpdate ? "Ready to update" : "Ready to install")}`);
  line(ui.green("+"), preview.copied, "file(s) added");
  line(ui.cyan("^"), preview.updated, "managed file(s) updated");
  line(ui.red("-"), preview.removed, "managed file(s) removed, no longer in the template");
  const editedFiles = (orphaned) => preview.edited.filter((entry) => entry.orphaned === orphaned).map(({ file }) => file);
  line(ui.yellow("!"), editedFiles(false), "edited locally, kept: --force replaces them and keeps a .bak");
  line(ui.yellow("!"), editedFiles(true), "edited locally and no longer in the template, kept: delete them yourself");
  line(ui.red("!"), preview.refused, "refused (a symlink, or outside the repo)");
  if (!guidedUpdate) line(ui.yellow("="), preview.skipped, "kept, not overwritten");
  if (preview.copied.length + preview.updated.length + preview.removed.length === 0) {
    console.log(`  ${ui.dim(`No harness file to add, update or remove; ${HARNESS_FILE} records sf ${VERSION}.`)}`);
  }
  const runnerSource = flags.runner ? "--runner" : preview.runnerOverride ? `recorded in ${HARNESS_FILE}` : preview.runner.detected ? `from ${preview.runner.lockfiles[0]}` : "no lockfile found";
  console.log(`  ${ui.dim("Runner:")} ${preview.run} ${ui.dim(`(${runnerSource})`)}\n`);
}

async function askGuided(prompter) {
  const action = guidedUpdate ? `update ${target}` : `install into ${target}`;
  console.log(`\n${ui.bold(`sf-harness ${VERSION}`)} ${ui.dim(`· ${action}`)}\n`);
  if (!guidedUpdate) await askInstallQuestions(prompter);
  printPreview(scaffold({ dryRun: true }));
  return prompter.select(guidedUpdate ? "Update?" : "Install?", [{ value: true, label: "Yes" }, { value: false, label: "No" }]);
}

const prompter = guided ? createPrompter() : null;
if (guided) {
  let confirmed = false;
  try {
    confirmed = await askGuided(prompter);
  } catch (error) {
    if (!(error instanceof Cancelled)) throw error;
    console.log(ui.dim("Cancelled. Nothing was changed."));
    process.exit(130);
  }
  if (!confirmed) {
    console.log(ui.dim("Nothing was changed."));
    process.exit(0);
  }
} else if (askOnce && (!name || !description || askModels || askTeams)) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  name ||= (await prompt.question(`Project name [${path.basename(target)}]: `)).trim() || path.basename(target);
  description ||= (await prompt.question("One-line project description: ")).trim() || undefined;
  if (askModels) models = await choose(prompt, "Models: default (today's models) or economy (haiku for search, Explore, digests and mechanical edits; at most 3 opus spawns per branch)", ["default", "economy"]);
  if (askTeams) teams = await choose(prompt, "Agent teams: off, ask (each teammate needs a reason and your approval) or on", ["off", "ask", "on"]);
  prompt.close();
}

const insideGitRepository = spawnSync("git", ["rev-parse", "--git-dir"], { cwd: nearest }).status === 0;

const report = scaffold();
const { run } = report;
const firstInstall = !flags.update && report.installedVersion === null && !report.corrupt;

if (!insideGitRepository) {
  console.warn(`WARN  ${target} is not in a git repository. The git hooks, change checks and verify stamp need one: run git init.`);
}
if (report.corrupt) console.warn(`${HARNESS_FILE} is not valid JSON: every managed file is treated as locally edited.`);
if (firstInstall && guided) console.log(`\n${ui.green("✔")} ${ui.bold("Harness installed")} ${ui.dim(`· sf ${VERSION} · ${report.copied.length} file(s) added`)}`);
else if (firstInstall) console.log(`\nsf ${VERSION} harness installed into ${target}`);
else if (guidedUpdate) {
  const counts = [[report.copied, "added"], [report.updated, "updated"], [report.removed, "removed"]].map(([files, verb]) => `${files.length} ${verb}`);
  console.log(`\n${ui.green("✔")} ${ui.bold("Harness updated")} ${ui.dim(`· sf ${VERSION} · ${counts.join(", ")}`)}`);
} else if (flags.update) console.log(`\nsf ${VERSION} harness update of ${target}`);
else {
  console.log(
    `\nThe harness is already installed in ${target} (sf ${report.installedVersion ?? "version unknown"}). A rerun adds missing files and overwrites none of yours. ` +
      `To refresh the managed workflows: ${run} sf init --update`
  );
  if (report.ignoredMetadata) console.log(`--name and --description are ignored: ${HARNESS_FILE} already records them.`);
}

function list(heading, marker, entries) {
  if (entries.length === 0) return;
  console.log(`\n${ui.bold(heading)}`);
  for (const entry of entries) console.log(`  ${marker} ${entry}`);
}

if (flags.update) {
  const recordedRunner = report.previousRunner;
  if (recordedRunner && recordedRunner !== run) console.log(`\nRunner changed: ${JSON.stringify(recordedRunner)} to ${JSON.stringify(run)}`);
  if (report.runnerOverride && run !== report.runner.run) {
    const source = flags.runner ? "--runner" : `recorded in ${HARNESS_FILE}`;
    console.log(`\nRunner: ${JSON.stringify(run)} (${source}), not ${JSON.stringify(report.runner.run)} as the lockfile suggests. Check the managed workflows.`);
  }
}
list(`Refused to write ${report.refused.length} file(s), fix the link or write them yourself:`, "!", report.refused);
list("--models and --teams do not rewrite a file you own. Change these yourself:", ">", report.presetNotes.map(({ file, note }) => `${file}: ${note}`));
if (firstInstall) {
  if (!guided) console.log(`\nAdded ${report.copied.length} file(s).`);
  list(`Kept ${report.skipped.length} existing file(s), not overwritten:`, "=", report.skipped);
} else {
  list(`Added ${report.copied.length} missing file(s):`, "+", report.copied);
}
list(
  `Not added, because a workflow with the same name exists. Keep yours and merge the template changes into it, or delete it and rerun to get the managed one:`,
  "=",
  report.sameNameWorkflows.map(({ file, existing }) => `${file} (same name as ${existing})`)
);
list(`Updated ${report.updated.length} managed file(s):`, "^", report.updated);
list(`Removed ${report.removed.length} managed file(s) no longer in the template:`, "-", report.removed);
list(
  `${report.edited.length} managed file(s) edited locally, NOT updated. Move project-specific logic elsewhere, or rerun with --update --force (keeps a .bak):`,
  "!",
  report.edited.map(({ file, orphaned }) => {
    if (!orphaned) return file;
    const advice = CALLS_REMOVED_COMMAND.includes(file) ? "it calls a command removed in sf 1.0.0: delete it" : "delete it when you no longer need it";
    return `${file} (no longer in the template: ${advice})`;
  })
);
const editedWorkflows = report.edited.filter(({ orphaned }) => !orphaned).map(({ file }) => file);
if (editedWorkflows.length > 0) {
  console.log(
    `\nSECURITY: ${editedWorkflows.join(", ")} may miss security fixes (agent sandbox, token scopes, trusted runner) because they were edited. ` +
      `Merge your changes into the versions in ${path.join(TEMPLATES_DIR, "harness", ".github", "workflows")}.`
  );
}
list(`Your files that differ from the current template (expected once filled in), templates in ${path.join(TEMPLATES_DIR, "harness")}:`, "~", report.differs);
if (!firstInstall && report.copied.length + report.updated.length + report.removed.length === 0) {
  console.log("\nNo harness file was added, updated or removed.");
}
if (report.claudeImportAdded) {
  console.log("\nCLAUDE.md: appended the @AGENTS.md import. Move durable content from CLAUDE.md into docs/ over time: two competing instruction files drift apart.");
}

// Returns the merge notes for the proposed file in place of the legacy one's, or null when there is no proposal.
function printGuardProposal() {
  const { problems: legacyProblems, legacy } = loadPolicy(target);
  if (!legacy || legacyProblems.length > 0) return null;
  const raw = JSON.parse(readFileSync(path.join(target, POLICY_FILE), "utf8").replace(/^\uFEFF/, ""));
  const { proposed, addedDefaults, checkByHand, problems } = proposeVersion1Guard(raw);
  if (problems.length > 0) {
    console.log(`\n${POLICY_FILE} is in the legacy format, and sf could not build an equivalent version 1 file: ${problems.join("; ")}. Follow the merge note below.`);
    return null;
  }
  const text = `${JSON.stringify(proposed, null, 2)}\n`;
  console.log(
    `\n${POLICY_FILE} is in the legacy format (no "version"), where each list replaces the defaults. ` +
      `The version 1 file below has the same effect${checkByHand.length > 0 ? `, except as noted under it` : ""}${addedDefaults.length > 0 ? `, and turns on what sf 1.0 added (${addedDefaults.join(", ")})` : ""}. ` +
      `Review it and replace the file yourself:`
  );
  process.stdout.write(text);
  if (text.includes('"!!')) console.log('"!!<entry>" removes the default "!<entry>". Do not shorten it to "!<entry>", which would re-include instead.');
  if (checkByHand.length > 0) {
    console.log(`Check ${checkByHand.join(", ")} by hand: version 1 puts the defaults first and the last match wins, so a "!" entry in your list may now mean something else.`);
  }
  const notes = mergeNotesFor(POLICY_FILE, text, run);
  if (notes.length > 0) console.log(`The ${POLICY_FILE} notes under "Merge by hand" are additions from the template on top of this file.`);
  return notes;
}

if (flags.update) {
  const proposalNotes = printGuardProposal();
  const notes = pendingMergeNotes(target, report.skipped, run);
  const merged = proposalNotes ? [...notes.filter(({ file }) => file !== POLICY_FILE), ...proposalNotes] : notes;
  list(`Merge by hand, template changes to files you own (see ${path.join(TEMPLATES_DIR, "harness")}):`, ">", merged.map(({ file, note }) => `${file}: ${note}`));
  list(`Docs that name a removed sf command or a missing workflow (sf check docs warns about them too):`, "~", staleReferences(target).map(describeStaleReference));
} else {
  const notes = pendingMergeNotes(target, report.skipped.filter((file) => file === ".claude/settings.json"), run);
  if (notes.length > 0) {
    console.log(
      `\nExisting .claude/settings.json kept. To enable the guardrails, the docs check and the sf plugin, merge from ${path.join(TEMPLATES_DIR, "harness", ".claude", "settings.json")} (with ${run} for the runner):`
    );
    for (const { note } of notes) console.log(`  > ${note}`);
  }
}

if (!report.runner.detected && !flags.runner) {
  console.log(`\nNo lockfile found: commands use "${run}". Rerun with --runner <prefix> before editing the seeded files if you use another package manager.`);
}

function sfIsDeclared() {
  const manifest = JSON.parse(readFileSync(path.join(target, "package.json"), "utf8"));
  return Boolean(manifest.dependencies?.[PACKAGE_NAME] ?? manifest.devDependencies?.[PACKAGE_NAME]);
}
const hasPackageJson = existsSync(path.join(target, "package.json"));
let declared = false;
try {
  declared = hasPackageJson && sfIsDeclared();
} catch {
  console.log("\npackage.json is not valid JSON: check yourself that it depends on sf.");
}

const installLines = declared
  ? [`Install the dependencies in your own terminal: ${report.runner.install}`]
  : [
      `${hasPackageJson ? "package.json does not depend on sf" : "No package.json: create one"}. Install it: ${report.runner.add} ${PACKAGE_NAME}@${VERSION}`,
      "Run that in your own terminal: until sf is installed the PreToolUse hook blocks every agent tool call.",
    ];

const legacyNotes = legacyRegistryNotes(target);
if (legacyNotes.length > 0) {
  list(
    `${LEGACY_PACKAGE_NAME} is now ${PACKAGE_NAME} on npmjs.com. Change these files yourself (sf init leaves them as they are):`,
    ">",
    [...legacyNotes.map(({ file, note }) => `${file}: ${note}`), "GitHub: the NODE_AUTH_TOKEN Actions and Dependabot secrets are no longer needed for sf; delete them if nothing else uses them"]
  );
}

if (flags.gitHooks) for (const note of installGitHooks(target, run)) console.log(`\n${note}`);

function pluginIsEnabled() {
  const settings = path.join(target, ".claude", "settings.json");
  return existsSync(settings) && /"sf@software-factory"\s*:\s*true/.test(readFileSync(settings, "utf8"));
}

function printFirstSteps() {
  if (pluginIsEnabled()) {
    console.log("\nClaude Code: .claude/settings.json enables the sf plugin (sf:feature, sf:bugfix, ...). After installing, restart Claude Code and trust the folder.");
  }
  const prefilled = report.prefilled.map(({ scope }) => scope);
  const steps = [
    installLines.join("\n     "),
    `Run: ${run} sf verify`,
    prefilled.length > 0
      ? `Check docs/TESTING.md (${prefilled.join(", ")} filled from package.json script names); fill or delete the other rows, or CI's verify --strict fails.`
      : "Fill the commands table in docs/TESTING.md, or delete rows you have no check for: CI's verify --strict fails on an unfilled row.",
    "Fill AGENTS.md (build and run commands), ARCHITECTURE.md and docs/OWNERSHIP.md; the sf:harness skill does this from your code.",
    "Review harness.guard.json (protected branches, denied commands) and harness.review.json (add your sensitive paths to the high tier).",
  ];
  if (!name || !description) steps.push("Fill {{PROJECT_NAME}} / {{PROJECT_DESCRIPTION}} in AGENTS.md.");
  console.log("\nNext:");
  steps.forEach((step, index) => console.log(`  ${index + 1}. ${step}`));
  list("Later, on GitHub (the review gates are advisory until the branch protection is on):", "-", [
    "Add the labels large-pr-approved and gate-change-approved; only maintainers apply them.",
    "Fill in .github/CODEOWNERS; require Code Owners review and the harness-check status check.",
  ]);
  console.log("\nOptional: create arch.config.json to enable sf check arch; rerun with --git-hooks for the same guards in git.");
}

async function printGuidedSteps() {
  const installCommand = declared ? report.runner.install : `${report.runner.add} ${PACKAGE_NAME}@${VERSION}`;
  const prefilled = report.prefilled.map(({ scope }) => scope);
  const step = (number, text) => console.log(`  ${ui.cyan(`${number}.`)} ${text}`);
  const bullet = (text) => console.log(`  ${ui.dim("•")} ${text}`);
  console.log(`\n${ui.bold("Do this now")}, in your own terminal`);
  if (!hasPackageJson) console.log(`  ${ui.yellow("!")} No package.json: create one first, for example with npm init -y.`);
  step(1, ui.bold(installCommand));
  if (!declared) console.log(`     ${ui.dim("Until sf is installed, the PreToolUse hook blocks every agent tool call.")}`);
  step(2, ui.bold(`${run} sf verify`));
  console.log(`\n${ui.bold("Then")}`);
  if (pluginIsEnabled()) bullet("Restart Claude Code and trust the folder: .claude/settings.json enables the sf plugin.");
  bullet(`Run ${ui.bold("/sf:harness")} in Claude Code: it fills AGENTS.md, ARCHITECTURE.md and docs/OWNERSHIP.md from your code.`);
  bullet(
    prefilled.length > 0
      ? `docs/TESTING.md: check ${prefilled.join(", ")} (from package.json); fill or delete the other rows, or CI's verify --strict fails.`
      : "docs/TESTING.md: fill the commands table or delete rows you have no check for, or CI's verify --strict fails."
  );
  if (!name || !description) bullet("Fill {{PROJECT_NAME}} / {{PROJECT_DESCRIPTION}} in AGENTS.md.");
  bullet("Review harness.guard.json (protected branches, denied commands) and harness.review.json (sensitive paths).");
  console.log(`\n${ui.bold("Later, on GitHub")} ${ui.dim("(the review gates are advisory until the branch protection is on)")}`);
  bullet("Add the labels large-pr-approved and gate-change-approved; only maintainers apply them.");
  bullet("Fill in .github/CODEOWNERS; require Code Owners review and the harness-check status check.");
  console.log(`\n${ui.dim("Optional: create arch.config.json to enable sf check arch; rerun with --git-hooks for the same guards in git.")}`);
  console.log(`\n${ui.dim("Press")} c ${ui.dim("to copy the first command, any other key to finish.")}`);
  if ((await prompter.key()) === "c") {
    prompter.copy(installCommand);
    console.log(`${ui.green("✔")} Copied: ${installCommand}`);
  }
}

if (firstInstall && guided) await printGuidedSteps();
else if (firstInstall) printFirstSteps();
else if (!declared) console.log(`\n${installLines.join("\n")}`);
if (guidedUpdate) console.log(`\n${ui.bold("Next:")} ${run} sf verify`);

const unwrittenGuards = report.refused.filter((entry) => /^\.(claude|github)\//.test(entry));
if (unwrittenGuards.length > 0) {
  console.error(`\nsf init: the guard settings or workflows were not written: ${unwrittenGuards.join(", ")}. Replace the symlink and rerun.`);
  process.exit(1);
}
