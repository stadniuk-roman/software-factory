// The harness scaffold behind `sf init` (docs/design/software-factory.md). Templates are data.
//
// Managed files (the CI workflows) belong to the template: .sf-harness.json records the hash of each as installed, and
// an update overwrites one that still matches it. Everything else is seeded: written once, owned by the project.

import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { LEGACY_POLICY_NOTE } from "./policy.mjs";
import { loadReviewConfig } from "./review.mjs";
import { MODELS_FILE, TEAM_MODES, presetModelsNotes, presetModelsText } from "./models.mjs";

export const HARNESS_FILE = ".sf-harness.json";
export const PACKAGE_NAME = "sf-harness";
// Before 1.0.0 the packages were @stadniuk-roman/sf and @stadniuk-roman/sf-core on GitHub Packages.
export const LEGACY_PACKAGE_NAME = "@stadniuk-roman/sf";
const LEGACY_SCOPE = "@stadniuk-roman";
// Every name the templates ever shipped as managed: an update deletes no other file. Never remove a name.
export const MANAGED_PATHS = Object.freeze(
  ["harness-check", "doc-gardening", "metrics", "evals"].map((name) => `.github/workflows/${name}.yml`)
);
const HARNESS_STARTER_MARKERS = [".harness-manifest.json", ".harness-version"];

const RUNNERS = [
  { lockfile: "pnpm-lock.yaml", run: "pnpm exec", add: "pnpm add -D -E", install: "pnpm install", script: "pnpm run" },
  { lockfile: "package-lock.json", run: "npx --no-install", add: "npm install -D -E", install: "npm install", script: "npm run" },
  { lockfile: "yarn.lock", run: "yarn", add: "yarn add -D -E", install: "yarn install", script: "yarn run" },
];
const DEFAULT_RUNNER = RUNNERS[1];
// The prefix lands in JSON, YAML and shell hook files, so quoting and control characters are refused.
export const RUNNER_PREFIX = /^[A-Za-z0-9.\/][A-Za-z0-9_.\/@=-]*(?: [A-Za-z0-9_.\/@=:-]+)*$/;

function detectRunner(root) {
  const lockfiles = RUNNERS.filter(({ lockfile }) => existsSync(path.join(root, lockfile)));
  const runner = lockfiles[0] ?? DEFAULT_RUNNER;
  return {
    run: runner.run,
    install: runner.install,
    script: runner.script,
    add: runner === RUNNERS[0] && existsSync(path.join(root, "pnpm-workspace.yaml")) ? `${runner.add} -w` : runner.add,
    // Without a lockfile every candidate is guarded, whichever package manager creates one later.
    lockfiles: (lockfiles.length > 0 ? lockfiles : RUNNERS).map(({ lockfile }) => lockfile),
    detected: lockfiles.length > 0,
  };
}

// package.json is untrusted input: only these fixed script names can reach the Markdown table, never a script body or
// any other string from the file. A body is read only to leave out the failing placeholder `npm init` writes.
const TESTING_ROW_SCRIPTS = [
  ["Unit tests", ["test"]],
  ["Lint", ["lint"]],
  ["Type check", ["typecheck", "type-check", "check-types"]],
];

function detectScriptRows(root, scriptRunner) {
  let scripts;
  try {
    scripts = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"))?.scripts;
  } catch {
    return [];
  }
  if (!scripts || typeof scripts !== "object") return [];
  return TESTING_ROW_SCRIPTS.flatMap(([scope, names]) => {
    const name = names.find(
      (candidate) => Object.hasOwn(scripts, candidate) && typeof scripts[candidate] === "string" && !scripts[candidate].includes("no test specified")
    );
    return name ? [{ scope, command: `${scriptRunner} ${name}` }] : [];
  });
}

const prefillTestingTable = (text, rows) =>
  rows.reduce((filled, { scope, command }) => filled.replace(`| ${scope} | _fill in_ |`, `| ${scope} | \`${command}\` |`), text);

export function isHarnessStarterInstall(root) {
  return !existsSync(path.join(root, HARNESS_FILE)) && HARNESS_STARTER_MARKERS.some((marker) => existsSync(path.join(root, marker)));
}

function readHarnessFile(root) {
  const file = path.join(root, HARNESS_FILE);
  if (!existsSync(file)) return { harness: {}, corrupt: false };
  try {
    const harness = JSON.parse(readFileSync(file, "utf8"));
    if (harness && typeof harness === "object") return { harness, corrupt: false };
  } catch {}
  return { harness: {}, corrupt: true };
}

// Line endings are normalized so CRLF checkouts (core.autocrlf) do not look locally edited.
const normalizeEol = (text) => text.replace(/\r\n/g, "\n");
export const hashOf = (text) => createHash("sha256").update(normalizeEol(text)).digest("hex");

// A dangling symlink counts as existing: writing through it would create a file elsewhere.
function pathTaken(file) {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

// Why a file must not be written: its leaf is a symlink, or its directory is not really inside the root.
function writeRefusal(root, file) {
  if (pathTaken(file) && lstatSync(file).isSymbolicLink()) return "is a symlink";
  let directory = path.dirname(file);
  while (!pathTaken(directory)) directory = path.dirname(directory);
  if (!existsSync(directory) || !statSync(directory).isDirectory()) return "its parent is not a directory";
  // Only a dry run sees a root that does not exist yet: the real run creates it first.
  let existingRoot = root;
  while (!existsSync(existingRoot)) existingRoot = path.dirname(existingRoot);
  return isInside(realpathSync(directory), realpathSync(existingRoot)) ? null : "its directory leads outside the target";
}

// The only way a file in the target is written. Returns false, and records why, when it is refused. A dry run only
// checks.
function writeInside(root, relative, content, refused, dryRun = false) {
  const file = path.join(root, relative);
  const reason = writeRefusal(root, file);
  if (reason) {
    refused.push(`${relative} (${reason})`);
    return false;
  }
  if (dryRun) return true;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return true;
}

function templateFiles(directory) {
  return readdirSync(directory, { recursive: true })
    .map((entry) => entry.split(path.sep).join("/"))
    .filter((entry) => statSync(path.join(directory, entry)).isFile())
    .sort();
}

function fillTemplate(text, placeholders, lockfiles) {
  return text
    .replace(/"\{\{LOCKFILE\}\}"/g, lockfiles.map((lockfile) => JSON.stringify(lockfile)).join(",\n    "))
    .replace(/\{\{(PROJECT_NAME|PROJECT_DESCRIPTION|INIT_DATE|RUN)\}\}/g, (placeholder, key) => placeholders[key] ?? placeholder);
}

// The top-level name: of a workflow, as a plain, single-quoted or double-quoted YAML scalar.
function workflowName(text) {
  const value = text.replace(/^\uFEFF/, "").match(/^name:[ \t]*(.*)$/m)?.[1] ?? "";
  const quoted = value.match(/^"((?:[^"\\]|\\.)*)"/) ?? value.match(/^'((?:[^']|'')*)'/);
  const name = quoted ? quoted[1].replace(/''/g, "'").replace(/\\(.)/g, "$1") : value.replace(/(?:^|[ \t])#.*$/, "");
  return name.trim() || null;
}

// A project may have renamed or split the managed workflow; a second one with the same name would run the gate twice.
function workflowWithSameName(target, relative, content) {
  const name = workflowName(content);
  const directory = path.join(target, path.dirname(relative));
  if (!name || !existsSync(directory) || !statSync(directory).isDirectory()) return null;
  for (const entry of readdirSync(directory).sort()) {
    const full = path.join(directory, entry);
    if (!/\.ya?ml$/.test(entry) || entry === path.basename(relative) || !lstatSync(full).isFile()) continue;
    if (workflowName(readFileSync(full, "utf8")) === name) return `${path.dirname(relative)}/${entry}`;
  }
  return null;
}

const SETTINGS_FILE = ".claude/settings.json";
const AGENT_TEAMS_ENV = '"env": { "CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS": "1" }';
export function withAgentTeams(settingsText) {
  const settings = JSON.parse(settingsText);
  return `${JSON.stringify({ env: { ...settings.env, CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1" }, ...settings }, null, 2)}\n`;
}

// A re-run without --teams must not call a file differing because of a team mode chosen at install: it reads the mode back.
function keptTeamsMode(target) {
  const read = (relative) => (existsSync(path.join(target, relative)) ? readFileSync(path.join(target, relative), "utf8") : null);
  const settings = read(SETTINGS_FILE);
  if (settings === null || !settings.includes("CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS")) return "off";
  let teammates;
  try {
    teammates = JSON.parse(read(MODELS_FILE) ?? "{}").teammates;
  } catch {
    return "ask";
  }
  return teammates === undefined || teammates === "allow" ? "on" : "ask";
}

export function installScaffold({ templatesDir, target, version, name, description, runner, update = false, force = false, today, models = "default", teams, dryRun = false }) {
  const { harness: previous, corrupt } = readHarnessFile(target);
  // .sf-harness.json is not a guarded file, so what it records is validated like input.
  const detected = detectRunner(target);
  const runnerOverride = runner ?? (RUNNER_PREFIX.test(previous.runner ?? "") ? previous.runner : null);
  const run = runnerOverride ?? detected.run;

  const recorded = (value) => (typeof value === "string" && value !== "" ? value : undefined);
  // A plain rerun only adds what is missing: it does not rename the project or claim a newer version.
  const installedVersion = recorded(previous.sf);
  const keepRecord = installedVersion !== undefined && !update;
  const choose = (given, stored) => (keepRecord ? (stored ?? given) : (given ?? stored));
  const project = {
    name: choose(name, recorded(previous.name)),
    description: choose(description, recorded(previous.description)),
    date: /^\d{4}-\d{2}-\d{2}$/.test(previous.date) ? previous.date : today,
  };
  const placeholders = { PROJECT_NAME: project.name, PROJECT_DESCRIPTION: project.description, INIT_DATE: project.date, RUN: run };
  const fill = (text) => fillTemplate(text, placeholders, detected.lockfiles);
  const harnessDir = path.join(templatesDir, "harness");

  // A custom runner may wrap the package manager, so the script commands cannot be guessed.
  const scriptRows = runnerOverride ? [] : detectScriptRows(target, detected.script);
  teams ??= update || existsSync(path.join(target, ".sf-harness.json")) ? keptTeamsMode(target) : "ask";
  const teamsOn = TEAM_MODES[teams] !== null;
  const render = (relative) => {
    const text = fill(readFileSync(path.join(harnessDir, relative), "utf8"));
    if (relative === "docs/TESTING.md") return prefillTestingTable(text, scriptRows);
    if (relative === MODELS_FILE) return presetModelsText(text, { models, teams });
    if (relative === SETTINGS_FILE && teamsOn) return withAgentTeams(text);
    return text;
  };
  const differsFromRecord = (given, stored) => given !== undefined && given !== stored;
  const ignoredMetadata = keepRecord && (differsFromRecord(name, project.name) || differsFromRecord(description, project.description));

  const report = { presetNotes: [], installedVersion: installedVersion ?? null, ignoredMetadata, prefilled: [], run, runner: detected, previousRunner: previous.runner ?? null, runnerOverride, corrupt, refused: [], copied: [], skipped: [], differs: [], updated: [], edited: [], removed: [], sameNameWorkflows: [], claudeImportAdded: false };
  const previousManaged = previous.managed ?? {};
  const previousOrphaned = previous.orphaned ?? {};
  const managed = {};
  const orphaned = { ...previousOrphaned };

  function refreshManaged(relative, destination, content) {
    const current = readFileSync(destination, "utf8");
    const baseline = previousManaged[relative];
    if (normalizeEol(current) === normalizeEol(content)) {
      managed[relative] = hashOf(content);
      return true;
    }
    if (baseline) managed[relative] = baseline;
    if (!update) return false;
    const untouched = hashOf(current) === baseline;
    if (!untouched && !force) {
      report.edited.push({ file: relative, orphaned: false });
      return true;
    }
    const reason = writeRefusal(target, destination);
    if (reason) {
      report.refused.push(`${relative} (${reason})`);
      return true;
    }
    // Without its backup an edited file is not replaced.
    if (!untouched && !writeInside(target, `${relative}.bak`, current, report.refused, dryRun)) return true;
    if (!dryRun) writeFileSync(destination, content);
    managed[relative] = hashOf(content);
    report.updated.push(untouched ? relative : `${relative} (forced, old copy in ${relative}.bak)`);
    return true;
  }

  function copyTemplates() {
    for (const relative of templateFiles(harnessDir)) {
      const destination = path.join(target, relative);
      const content = render(relative);
      if (!pathTaken(destination)) {
        const sameName = MANAGED_PATHS.includes(relative) ? workflowWithSameName(target, relative, content) : null;
        if (sameName) {
          report.sameNameWorkflows.push({ file: relative, existing: sameName });
          continue;
        }
        if (!writeInside(target, relative, content, report.refused, dryRun)) continue;
        if (MANAGED_PATHS.includes(relative)) managed[relative] = hashOf(content);
        report.copied.push(relative);
        continue;
      }
      if (!existsSync(destination)) {
        report.skipped.push(relative);
        continue;
      }
      if (MANAGED_PATHS.includes(relative) && refreshManaged(relative, destination, content)) continue;
      report.skipped.push(relative);
      if (update && normalizeEol(readFileSync(destination, "utf8")) !== normalizeEol(content)) report.differs.push(relative);
    }
  }

  if (!dryRun) mkdirSync(target, { recursive: true });
  copyTemplates();
  const kept = (relative) => !report.copied.includes(relative) && existsSync(path.join(target, relative));
  if (kept(MODELS_FILE)) report.presetNotes.push(...presetModelsNotes({ models, teams }).map((note) => ({ file: MODELS_FILE, note })));
  if (teamsOn && kept(SETTINGS_FILE) && !readFileSync(path.join(target, SETTINGS_FILE), "utf8").includes("CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS")) {
    report.presetNotes.push({ file: SETTINGS_FILE, note: `add ${AGENT_TEAMS_ENV} (--teams ${teams}: turns on agent teams)` });
  }
  if (report.copied.includes("docs/TESTING.md")) report.prefilled = scriptRows;

  if (update) {
    for (const [relative, baseline] of Object.entries({ ...previousOrphaned, ...previousManaged })) {
      const full = path.join(target, relative);
      // A forged record must not delete anything: only names the templates shipped are considered.
      if (relative in managed || !MANAGED_PATHS.includes(relative) || !existsSync(full)) {
        delete orphaned[relative];
      } else if (writeRefusal(target, full)) {
        report.refused.push(`${relative} (${writeRefusal(target, full)})`);
      } else if (hashOf(readFileSync(full, "utf8")) === baseline) {
        if (!dryRun) rmSync(full);
        delete orphaned[relative];
        report.removed.push(relative);
      } else {
        orphaned[relative] = baseline;
        report.edited.push({ file: relative, orphaned: true });
      }
    }
  } else {
    for (const [relative, baseline] of Object.entries(previousManaged)) managed[relative] ??= baseline;
  }

  const sorted = (entries) => Object.fromEntries(Object.entries(entries).sort());
  const stored = { ...project, ...(runnerOverride ? { runner: runnerOverride } : {}) };
  const harness = { sf: keepRecord ? installedVersion : version, ...stored, managed: sorted(managed) };
  if (Object.keys(orphaned).length > 0) harness.orphaned = sorted(orphaned);
  writeInside(target, HARNESS_FILE, `${JSON.stringify(harness, null, 2)}\n`, report.refused, dryRun);

  seedGitignore(target, report, dryRun);
  addClaudeImport(target, report, dryRun);
  writeCodeowners(target, report, dryRun);
  return report;
}

// Not a template file: npm leaves .gitignore files out of the published tarball.
const GITIGNORE = "node_modules/\n.env\n.env.*\n!.env.example\n.harness-verify-report.md\n";

function seedGitignore(target, report, dryRun) {
  if (pathTaken(path.join(target, ".gitignore"))) return;
  if (writeInside(target, ".gitignore", GITIGNORE, report.refused, dryRun)) report.copied.push(".gitignore");
}

function addClaudeImport(target, report, dryRun) {
  const claudePath = path.join(target, "CLAUDE.md");
  if (!report.skipped.includes("CLAUDE.md") || !existsSync(claudePath) || lstatSync(claudePath).isSymbolicLink()) return;
  const agentsPath = path.join(target, "AGENTS.md");
  if (existsSync(agentsPath) && realpathSync(agentsPath) === realpathSync(claudePath)) return;
  const text = readFileSync(claudePath, "utf8");
  if (text.includes("@AGENTS.md")) return;
  report.claudeImportAdded = writeInside(target, "CLAUDE.md", `${text}\n@AGENTS.md\n`, report.refused, dryRun);
}

const CODEOWNERS_LOCATIONS = ["CODEOWNERS", ".github/CODEOWNERS", "docs/CODEOWNERS"];

function writeCodeowners(target, report, dryRun) {
  if (CODEOWNERS_LOCATIONS.some((location) => pathTaken(path.join(target, location)))) return;
  const stub = [
    '# Review ownership for high-risk paths (tier "high" in harness.review.json).',
    '# Replace @OWNER with a GitHub user or team and remove the leading "# " of each line,',
    '# then turn on "Require review from Code Owners" in the branch protection rule.',
    "",
    ...loadReviewConfig(target).config.tiers.high.globs.map((glob) => `# ${glob} @OWNER`),
    "",
  ].join("\n");
  if (writeInside(target, ".github/CODEOWNERS", stub, report.refused, dryRun)) report.copied.push(".github/CODEOWNERS");
}

// True unless the PreToolUse entry that runs sf hook pretool leaves Agent or Task out of its matcher. Settings that do not parse,
// or have no such entry, get the note that adds the whole hook instead.
function guardHookMatchesAgent(text) {
  let entries;
  try {
    entries = JSON.parse(text)?.hooks?.PreToolUse;
  } catch {
    return true;
  }
  if (!Array.isArray(entries)) return true;
  const guardEntries = entries.filter((entry) => Array.isArray(entry?.hooks) && entry.hooks.some((hook) => /\bhook pretool\b/.test(hook?.command ?? "")));
  const tools = new Set(guardEntries.flatMap((entry) => String(entry.matcher ?? "").split("|")));
  return guardEntries.length === 0 || ["Agent", "Task"].every((tool) => tools.has(tool));
}

// Template changes to files the project owns: an update never overwrites them, so it names what to merge by hand when a
// kept file lacks the marker.
const MERGE_NOTES = [
  [".github/pull_request_template.md", /^## Implements/m, 'add the "Implements" section and the two acceptance-criteria checklist items'],
  [".github/pull_request_template.md", /harness-check/, "Verification section: replace the pasted verify table with a pointer to the harness-check job summary; keep hand-checked items only"],
  [".github/pull_request_template.md", /^## Risk tier/m, 'add the "Risk tier" section and the "Test diff reviewed" checklist item'],
  ["docs/prompts/review-agent.md", /Spec coverage/, 'add checklist step "Spec coverage" (claimed AC ids need a test or verification)'],
  ["docs/prompts/review-agent.md", /docs\/decisions\//, "knowledge capture item: load-bearing decisions belong in docs/decisions/"],
  ["docs/prompts/review-agent.md", /harness-check/, "verification item: check the harness-check CI job summary instead of a pasted verify table"],
  ["docs/prompts/review-agent.md", /review-adversarial/, 'add the "AI-specific risks" and "Risk tier" checklist items (high needs the adversarial pass) and "read the test changes before the code"'],
  ["docs/prompts/README.md", /review-adversarial\.md/, "add the row for review-adversarial.md (sf check docs reports the new prompt as an orphan until it is linked)"],
  ["docs/TESTING.md", /sf check specs/, 'add the row "| Spec coverage | `{{RUN}} sf check specs` |" and the <spec>:AC-n test naming rule'],
  ["docs/TESTING.md", /--lifecycle/, 'add the row "| Spec lifecycle (warnings) | `{{RUN}} sf check specs --lifecycle` |"'],
  ["docs/TESTING.md", /red\/green/, "add the testing norms: red/green for non-trivial logic, tests in the same PR as AI-written code, optional mutation-testing row for critical paths, no lowering the bar"],
  ["docs/TESTING.md", /^## Verifying a change/m, 'add the "Verifying a change" section (when to run and rerun {{RUN}} sf verify, no retries to get green, mutating the rules you touch); the task skills point to it'],
  ["docs/product-specs/index.md", /^(?![\s\S]*`approved`)/, "replace the statuses `approved` and `shipped`, which sf check specs rejects, with `ready-for-dev` and `done`"],
  ["docs/product-specs/TEMPLATE.md", /^(?![\s\S]*becomes shipped)/, 'the "Shipped:" line: say it is added when Status becomes done (sf check specs rejects the status "shipped")'],
  ["AGENTS.md", /labelled "parked"/, 'add the operating rule "When the task ends, report once": open items that need no answer now go into the plan hand-off, the tracker and the final report once, labelled "parked", not as questions; later short messages get a short answer without them and without offering new work'],
  ["AGENTS.md", /Start from the matching skill/, 'add the operating rule "Start from the matching skill" and list pr-description and harness in the task skills row'],
  ["AGENTS.md", /docs\/decisions\/index\.md/, 'add the knowledge-table row "Decision records (ADRs)" linking docs/decisions/index.md'],
  ["AGENTS.md", /is the record/, "rule 3: CI is the record of verification; drop project-command rows that repeat docs/TESTING.md"],
  ["AGENTS.md", /docs\/RATCHET\.md/, "add the knowledge-table rows for docs/RATCHET.md and docs/OWNERSHIP.md, and the rule to turn failures into guards with sf:lesson"],
  ["docs/SECURITY.md", /^(?=[\s\S]*^## Agent boundaries)(?=[\s\S]*approval-labels)/m, 'add the "Agent boundaries", "Guardrail policy", "MCP and tool vetting" and "Untrusted input" sections, and the approval-labels rule id and boundary row'],
  ["docs/SECURITY.md", /^## AI authorship and IP/m, 'add the "AI authorship and IP" and "Data handling and audit" sections'],
  [".claude/settings.json", /sf(\.mjs\\?")? hook pretool/, 'add the PreToolUse hook (matcher "Bash|Read|Grep|Edit|MultiEdit|Write|NotebookEdit|Agent|Task", command [ -n "$CLAUDE_PROJECT_DIR" ] && cd "$CLAUDE_PROJECT_DIR" && {{RUN}} sf hook pretool || exit 2, with "onFailure": "block" so a hook that cannot run blocks the call)'],
  [".claude/settings.json", { test: guardHookMatchesAgent }, 'add "Agent" and "Task" to the PreToolUse matcher of the sf hook pretool entry ("Bash|Read|Grep|Edit|MultiEdit|Write|NotebookEdit|Agent|Task"): the guard then enforces harness.models.json on every subagent spawn, under either name of the spawn tool'],
  [".claude/settings.json", /sf(\.mjs\\?")? hook session/, 'add the SessionStart hook running cd "$CLAUDE_PROJECT_DIR" && {{RUN}} sf hook session (puts the model policy of harness.models.json in the agent context and warns when the session model differs from the lead role)'],
  [".claude/settings.json", /sf(\.mjs\\?")? hook prompt/, 'add the UserPromptSubmit hook running cd "$CLAUDE_PROJECT_DIR" && {{RUN}} sf hook prompt (after a bare status word such as "merged" or "done" it reminds the agent that the task has ended)'],
  [".claude/settings.json", /sf(\.mjs\\?")? hook stop/, 'add the Stop hook running cd "$CLAUDE_PROJECT_DIR" && {{RUN}} sf hook stop (docs check before the agent finishes)'],
  [".claude/settings.json", /Read\(\*\*\/\.env\)/, "add the permissions.deny Read rules from the template (they keep sensitive files unreadable when hooks are off)"],
  [".claude/settings.json", /sf@software-factory/, 'add extraKnownMarketplaces "software-factory" (directory source ./node_modules/sf-harness) and enabledPlugins "sf@software-factory": true'],
  [".claude/settings.json", /^(?![\s\S]*node_modules\/(?:@stadniuk-roman\/sf|sf-harness)\/bin\/sf\.mjs)/, 'a hook runs sf by its path in node_modules, which fails, and blocks every tool call, once the package is renamed or moved: change it to run {{RUN}} sf hook pretool (or hook stop) before the next install'],
  [".claude/settings.json", /^(?![\s\S]*node_modules\/@stadniuk-roman\/sf)/, 'change the "software-factory" marketplace path from ./node_modules/@stadniuk-roman/sf to ./node_modules/sf-harness (the package was renamed)'],
  // A legacy file (no "version") replaces the defaults, so it must list them; a version 1 file extends them.
  ["harness.guard.json", /"version"|^(?=[\s\S]*node_modules\/sf-harness\/)(?=[\s\S]*node_modules\/sf-harness-core\/)(?=[\s\S]*package\.json)(?=[\s\S]*\.npmrc)(?=[\s\S]*pnpm-workspace\.yaml)(?=[\s\S]*\.sf-harness\.json)(?=[\s\S]*approval-labels)(?=[\s\S]*ci-rerun)(?=[\s\S]*guard-package)/, 'add "node_modules/sf-harness/", "node_modules/sf-harness-core/", "package.json", the lockfile, ".npmrc", ".yarnrc.yml", ".pnpmfile.cjs", "pnpm-workspace.yaml" and ".sf-harness.json" to selfProtected, and "approval-labels", "ci-rerun" and "guard-package" to deniedCommands'],
  ["harness.guard.json", /^(?![\s\S]*"version")|^(?=[\s\S]*\*\*\/node_modules\/sf-harness\/)(?=[\s\S]*\*\*\/node_modules\/sf-harness-core\/)(?=[\s\S]*node_modules\/\.pnpm\/sf-harness)(?=[\s\S]*package\.json)(?=[\s\S]*\.npmrc)(?=[\s\S]*pnpm-workspace\.yaml)/, 'add "**/node_modules/sf-harness/", "**/node_modules/sf-harness-core/", "node_modules/.pnpm/sf-harness*/", "package.json", the lockfile, ".npmrc", ".yarnrc.yml", ".pnpmfile.cjs" and "pnpm-workspace.yaml" to selfProtected (the defaults and built-in rules need no entries in version 1)'],
  ["harness.guard.json", /^(?![\s\S]*node_modules\/@stadniuk-roman\/)/, `once package.json depends on ${PACKAGE_NAME} instead of ${LEGACY_PACKAGE_NAME}, drop "node_modules/@stadniuk-roman/" from selfProtected (the package path before 1.0.0)`],
  ["harness.guard.json", /"version"\s*:/, LEGACY_POLICY_NOTE],
].map(([file, marker, note]) => ({ file, marker, note }));

export function mergeNotesFor(file, text, run) {
  return MERGE_NOTES.filter((entry) => entry.file === file && !entry.marker.test(text)).map(({ note }) => ({ file, note: note.replaceAll("{{RUN}}", run) }));
}

export function pendingMergeNotes(target, files, run) {
  return files.filter((file) => existsSync(path.join(target, file))).flatMap((file) => mergeNotesFor(file, readFileSync(path.join(target, file), "utf8"), run));
}

// Leftovers of the pre-1.0.0 GitHub Packages install. These are the project's files: init only names the change.
const LEGACY_REGISTRY_NOTES = [
  ["package.json", /"@stadniuk-roman\/sf(?:-core)?"\s*:/, `remove the dependency "${LEGACY_PACKAGE_NAME}" (and "${LEGACY_PACKAGE_NAME}-core" if listed) and add "${PACKAGE_NAME}" in its place`],
  [".npmrc", /@stadniuk-roman:registry|npm\.pkg\.github\.com/, `delete the "${LEGACY_SCOPE}:registry" line and the npm.pkg.github.com auth token line unless another package needs them: ${PACKAGE_NAME} comes from npmjs.com without a token`],
  [".yarnrc.yml", /stadniuk-roman/, `delete the npmScopes entry "${LEGACY_SCOPE.slice(1)}" unless another package needs it: ${PACKAGE_NAME} comes from npmjs.com without a token`],
].map(([file, marker, note]) => ({ file, marker, note }));

export function legacyRegistryNotes(target) {
  return LEGACY_REGISTRY_NOTES.filter(({ file, marker }) => {
    const full = path.join(target, file);
    return existsSync(full) && statSync(full).isFile() && marker.test(readFileSync(full, "utf8"));
  }).map(({ file, note }) => ({ file, note }));
}

const GIT_HOOK_STAMP = "# Installed by sf init";
const REPLACEABLE_STAMPS = [GIT_HOOK_STAMP];
const GIT_HOOKS = { "pre-commit": "", "commit-msg": ' "$1"', "pre-push": ' "$@"' };
const gitHookStub = (hook, run) =>
  `#!/bin/sh\n${GIT_HOOK_STAMP} (--git-hooks). Delete this file to disable.\ncd "$(git rev-parse --show-toplevel)" && exec ${run} sf git-hooks ${hook}${GIT_HOOKS[hook]}\n`;

const isInside = (directory, parent) => {
  const relative = path.relative(parent, directory);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

const realpathIfExists = (file) => (existsSync(file) ? realpathSync(file) : file);

// Asks git for the hooks directory: .git can be a file (worktrees, submodules) and core.hooksPath moves hooks
// elsewhere. A hooks directory other repositories share is refused: a core.hooksPath from global or system config, or
// one outside this repository's git and work tree directories.
function gitHooksDir(target, run) {
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: target, encoding: "utf8" });
    return result.status === 0 ? result.stdout.trim() : null;
  };
  const hooksPath = git("rev-parse", "--git-path", "hooks");
  if (hooksPath === null) return { refusal: "--git-hooks: target is not a git repository. Run git init, then rerun with --git-hooks." };
  const manualSetup = `Set a repo-local core.hooksPath or call ${run} sf git-hooks <hook> from your hook manager yourself.`;
  const origin = git("config", "--show-scope", "--show-origin", "--get", "core.hooksPath");
  if (origin) {
    const [scope, source] = origin.split("\t");
    if (scope !== "local" && scope !== "worktree") {
      return { refusal: `--git-hooks: core.hooksPath comes from ${scope} config (${source.replace(/^file:/, "")}); hooks would apply to every repository. ${manualSetup}` };
    }
  }
  const realTarget = realpathSync(target);
  const repositoryDirs = [git("rev-parse", "--absolute-git-dir"), git("rev-parse", "--git-common-dir"), git("rev-parse", "--show-toplevel")]
    .filter(Boolean)
    .map((directory) => realpathIfExists(path.resolve(realTarget, directory)));
  const resolved = path.resolve(realTarget, hooksPath);
  const realHooksDir = existsSync(resolved) ? realpathSync(resolved) : path.join(realpathIfExists(path.dirname(resolved)), path.basename(resolved));
  if (!repositoryDirs.some((directory) => isInside(realHooksDir, directory))) {
    return { refusal: `--git-hooks: the hooks directory ${resolved} (core.hooksPath) is outside this repository; hooks written there would apply to every repository using it. ${manualSetup}` };
  }
  return { directory: path.resolve(target, hooksPath) };
}

export function installGitHooks(target, run) {
  const { directory, refusal } = gitHooksDir(target, run);
  if (refusal) return [refusal];
  mkdirSync(directory, { recursive: true });
  return Object.entries(GIT_HOOKS).map(([hook, args]) => {
    const hookPath = path.join(directory, hook);
    const shown = path.relative(target, hookPath);
    const replaceable = () => !lstatSync(hookPath).isSymbolicLink() && REPLACEABLE_STAMPS.some((stamp) => readFileSync(hookPath, "utf8").includes(stamp));
    if (pathTaken(hookPath) && !replaceable()) {
      return `--git-hooks: ${shown} already exists. Add "${run} sf git-hooks ${hook}${args}" to it yourself.`;
    }
    writeFileSync(hookPath, gitHookStub(hook, run));
    chmodSync(hookPath, 0o755);
    return `--git-hooks: installed ${shown}.`;
  });
}
