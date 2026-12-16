import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { COMMANDS, COMMAND_HELP } from "../command-table.mjs";

const REPO_ROOT = path.join(import.meta.dirname, "..", "..", "..");
const PLUGIN_ROOT = path.join(REPO_ROOT, "plugin");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

function listFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

function frontMatter(file) {
  const match = readFileSync(file, "utf8").match(/^---\n([\s\S]*?)\n---/);
  assert.ok(match, `${file} has no front matter`);
  return Object.fromEntries(match[1].split("\n").map((line) => line.match(/^([a-z-]+):\s*(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]]));
}

test("plugin.json parses and names the plugin sf", () => {
  const manifest = readJson(path.join(PLUGIN_ROOT, ".claude-plugin", "plugin.json"));
  assert.equal(manifest.name, "sf");
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
});

test("marketplace.json lists the plugin at an existing relative path", () => {
  const marketplace = readJson(path.join(REPO_ROOT, ".claude-plugin", "marketplace.json"));
  assert.equal(marketplace.name, "software-factory");
  const entry = marketplace.plugins.find((plugin) => plugin.name === "sf");
  assert.ok(entry, "sf is not listed");
  assert.ok(entry.source.startsWith("./"), "source must be a relative path");
  assert.ok(existsSync(path.join(REPO_ROOT, entry.source, ".claude-plugin", "plugin.json")));
});

test("every skill folder has SKILL.md with name and description", () => {
  const skillsDir = path.join(PLUGIN_ROOT, "skills");
  for (const folder of readdirSync(skillsDir)) {
    const data = frontMatter(path.join(skillsDir, folder, "SKILL.md"));
    assert.equal(data.name, folder);
    assert.ok(data.description, `${folder} has no description`);
  }
});

test("every agent has name and description", () => {
  const agentsDir = path.join(PLUGIN_ROOT, "agents");
  for (const file of readdirSync(agentsDir)) {
    const data = frontMatter(path.join(agentsDir, file));
    assert.equal(data.name, file.replace(/\.md$/, ""));
    assert.ok(data.description);
  }
});

// 1-1-harness-extraction:AC-3
test("the plugin carries exactly the task skills and the reviewer and advisor agents", () => {
  assert.deepEqual(readdirSync(path.join(PLUGIN_ROOT, "skills")).sort(), ["bugfix", "decision", "feature", "harness", "lesson", "migration", "pr-description", "refactor"]);
  assert.deepEqual(readdirSync(path.join(PLUGIN_ROOT, "agents")).sort(), ["advisor.md", "reviewer.md"]);
});

// 1-1-harness-extraction:AC-4
test("the committed guard hooks block when sf cannot run", () => {
  const settings = readJson(path.join(REPO_ROOT, ".claude", "settings.json"));
  const guardHooks = settings.hooks.PreToolUse.flatMap((entry) => entry.hooks);
  assert.ok(guardHooks.some((hook) => /\bsf\.mjs" hook pretool$/.test(hook.command)));
  for (const hook of guardHooks) assert.equal(hook.onFailure, "block", hook.command);
  const projectWithoutSf = mkdtempSync(path.join(tmpdir(), "sf-missing-"));
  try {
    for (const hook of guardHooks) {
      const run = spawnSync("sh", ["-c", hook.command], {
        input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls" } }),
        encoding: "utf8",
        env: { ...process.env, CLAUDE_PROJECT_DIR: projectWithoutSf },
      });
      assert.notEqual(run.status, 0, hook.command);
      assert.match(run.stderr, /MODULE_NOT_FOUND|Cannot find module/, hook.command);
    }
  } finally {
    rmSync(projectWithoutSf, { recursive: true, force: true });
  }
});

// 1-1-harness-extraction:AC-3
// Guard hooks must be fail-closed: a plugin runs only after a per-clone install, so a clone without it would run
// unguarded. The hooks stay in each factory's committed .claude/settings.json and call `pnpm exec sf hook ...`.
test("the plugin ships no hooks", () => {
  assert.equal(existsSync(path.join(PLUGIN_ROOT, "hooks")), false);
});

test("7-5-generic-plugin-skills:AC-2 no agent pins a model", () => {
  const agentsDir = path.join(PLUGIN_ROOT, "agents");
  for (const file of readdirSync(agentsDir)) {
    assert.equal("model" in frontMatter(path.join(agentsDir, file)), false, file);
  }
});

test("7-5-generic-plugin-skills:AC-3 every `sf <words>` in plugin/ maps to a command", () => {
  for (const file of listFiles(PLUGIN_ROOT)) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/\bsf ((?:[a-z][a-z-]*)(?: [a-z][a-z-]*)?)/g)) {
      const [first, second] = match[1].split(" ");
      const known = COMMANDS.has(`${first} ${second}`) || COMMANDS.has(first);
      assert.ok(known, `${path.relative(REPO_ROOT, file)}: "sf ${match[1]}" is not a command`);
    }
  }
});

test("7-5-generic-plugin-skills:AC-3 plugin/ runs no project script and no pnpm command but pnpm exec sf", () => {
  for (const file of listFiles(PLUGIN_ROOT)) {
    const text = readFileSync(file, "utf8");
    const name = path.relative(REPO_ROOT, file);
    assert.doesNotMatch(text, /\bnode\s+scripts\/|\bscripts\/[^\s`)]*\.mjs/, name);
    assert.doesNotMatch(text, /\bpnpm\b(?! exec sf\b)/, name);
  }
});

// 2-7-one-version-and-contract:AC-1
test("plugin.json and the CLI carry the same version", () => {
  const pluginVersion = readJson(path.join(PLUGIN_ROOT, ".claude-plugin", "plugin.json")).version;
  const cliVersion = readJson(path.join(REPO_ROOT, "packages", "cli", "package.json")).version;
  assert.equal(pluginVersion, cliVersion);
});

function committedContent(file) {
  const result = spawnSync("git", ["show", `HEAD:${file}`], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

const PNPM_AVAILABLE = spawnSync("pnpm", ["--version"], { encoding: "utf8" }).status === 0;

// prepack rewrites the directories it ships inside the package, so the pack happens in a private copy of the
// workspace. pnpm pack, unlike npm pack, rewrites workspace:* to the version that gets published.
function packableCopy() {
  const root = mkdtempSync(path.join(tmpdir(), "sf-pack-"));
  for (const part of ["package.json", "pnpm-workspace.yaml", ".claude-plugin", "plugin", "packages/cli/bin", "packages/cli/commands", "packages/cli/lib", "packages/cli/scripts", "packages/cli/templates", "packages/cli/command-table.mjs", "packages/cli/package.json"]) {
    cpSync(path.join(REPO_ROOT, part), path.join(root, part), { recursive: true });
  }
  return root;
}

function packPackage(packageRoot, destination) {
  const result = spawnSync("pnpm", ["pack", "--pack-destination", destination], { cwd: packageRoot, encoding: "utf8", env: { ...process.env, npm_config_offline: "true" } });
  assert.equal(result.status, 0, result.stderr + result.stdout);
}

function extractTarball(tarball, destination) {
  mkdirSync(destination, { recursive: true });
  const result = spawnSync("tar", ["-xzf", tarball, "-C", destination], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return path.join(destination, "package");
}

const FORBIDDEN_IN_TARBALL = /(^|\/)(test|tests|fixtures|__tests__)\/|\.test\.mjs$|implementation-artifacts|sprint-status/;

// 2-7-one-version-and-contract:AC-1 2-9-plugin-from-the-package:AC-1 7-6-sf-init:AC-7
test("pnpm pack builds the tarball: lib shipped, plugin copy equals plugin/, no tests or story files, no dependencies", { skip: PNPM_AVAILABLE || process.env.CI ? false : "pnpm is not installed; the pack test needs it" }, () => {
  const root = packableCopy();
  try {
    const destination = path.join(root, "out");
    mkdirSync(destination);
    const cliPackage = readJson(path.join(REPO_ROOT, "packages", "cli", "package.json"));

    packPackage(path.join(root, "packages", "cli"), destination);
    const tarballs = readdirSync(destination).filter((name) => name.endsWith(".tgz"));
    assert.deepEqual(tarballs, [`${cliPackage.name}-${cliPackage.version}.tgz`]);

    const cliRoot = extractTarball(path.join(destination, tarballs[0]), path.join(root, "unpacked-cli"));

    const packedCli = readJson(path.join(cliRoot, "package.json"));
    assert.equal(packedCli.dependencies, undefined, "the packed package must install without dependencies");
    assert.ok(!JSON.stringify(packedCli).includes("workspace:"), "workspace: protocol left in the packed package.json");

    const cliFiles = listFiles(cliRoot).map((file) => path.relative(cliRoot, file).split(path.sep).join("/"));
    for (const file of ["plugin/.claude-plugin/plugin.json", "plugin/skills/feature/SKILL.md", ".claude-plugin/marketplace.json", "templates/harness/AGENTS.md", "templates/harness/.claude/settings.json", "templates/harness/.github/workflows/harness-check.yml", "templates/harness/docs/prompts/review-agent.md", "bin/sf.mjs", "command-table.mjs", "lib/policy.mjs"]) {
      assert.ok(cliFiles.includes(file), file);
    }
    for (const file of cliFiles) assert.doesNotMatch(file, FORBIDDEN_IN_TARBALL, file);

    const marketplace = readJson(path.join(cliRoot, ".claude-plugin", "marketplace.json"));
    const pluginEntry = marketplace.plugins.find((plugin) => plugin.name === "sf");
    assert.ok(cliFiles.includes(path.posix.join(pluginEntry.source, ".claude-plugin/plugin.json")), pluginEntry.source);

    const trackedPlugin = spawnSync("git", ["ls-tree", "-r", "--name-only", "HEAD", "plugin"], { cwd: REPO_ROOT, encoding: "utf8" });
    assert.equal(trackedPlugin.status, 0, trackedPlugin.stderr);
    const expectedPluginFiles = trackedPlugin.stdout.split("\n").filter(Boolean).sort();
    const packedPluginFiles = cliFiles.filter((file) => file.startsWith("plugin/")).sort();
    assert.deepEqual(packedPluginFiles, expectedPluginFiles);
    for (const file of expectedPluginFiles) {
      assert.equal(readFileSync(path.join(cliRoot, file), "utf8"), committedContent(file), file);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// 2-7-one-version-and-contract:AC-1
test("the CLI package lists plugin in files and prepack copies it", () => {
  const cliPackage = readJson(path.join(REPO_ROOT, "packages", "cli", "package.json"));
  assert.ok(cliPackage.files.includes("plugin"));
  assert.match(cliPackage.scripts.prepack, /prepack\.mjs/);
  assert.match(readFileSync(path.join(REPO_ROOT, "packages", "cli", "scripts", "prepack.mjs"), "utf8"), /\["\.claude-plugin", "plugin"\]/);
});

// 2-7-one-version-and-contract:AC-4
test("the release steps bump both versions", () => {
  const steps = readFileSync(path.join(REPO_ROOT, "docs", "RELEASING.md"), "utf8");
  for (const file of ["packages/cli/package.json", "plugin/.claude-plugin/plugin.json"]) assert.ok(steps.includes(file), file);
});

// 2-9-plugin-from-the-package:AC-2
test("the plugin reference loads the marketplace from the installed package", () => {
  const section = readFileSync(path.join(REPO_ROOT, "docs", "reference", "plugin.md"), "utf8");
  const packageName = readJson(path.join(REPO_ROOT, "packages", "cli", "package.json")).name;
  assert.ok(section.includes(`"source": "directory", "path": "./node_modules/${packageName}"`));
  assert.doesNotMatch(section, /"source": "github"/);
});

const HARNESS_SKILL = path.join(PLUGIN_ROOT, "skills", "harness", "SKILL.md");
const harnessSection = (heading) => {
  const section = readFileSync(HARNESS_SKILL, "utf8").split(/^## /m).find((part) => part.startsWith(heading));
  assert.ok(section, `the harness skill has no "${heading}" section`);
  return section;
};

test("7-8-harness-skill:AC-1 sf:harness has a description that triggers on adding the harness", () => {
  const { name, description } = frontMatter(HARNESS_SKILL);
  assert.equal(name, "harness");
  for (const phrase of ["add harness", "harness this project"]) assert.ok(description.includes(`"${phrase}"`), phrase);
});

test("7-8-harness-skill:AC-2 every sf command and init flag the harness skill names exists", () => {
  const text = readFileSync(HARNESS_SKILL, "utf8");
  const commands = [...text.matchAll(/\bsf ((?:[a-z][a-z-]*)(?: [a-z][a-z-]*)?)/g)].map((match) => match[1]);
  for (const words of commands) assert.ok(COMMANDS.has(words) || COMMANDS.has(words.split(" ")[0]), `sf ${words}`);
  for (const words of ["init", "check docs", "check arch", "verify"]) assert.ok(commands.includes(words), `sf ${words} is not named`);
  for (const [invocation] of text.matchAll(/\bsf init[^`\n]*/g)) {
    for (const [, flag] of invocation.matchAll(/--([a-z-]+)/g)) assert.ok(Object.hasOwn(COMMAND_HELP.init.options, flag), `${invocation}: init has no --${flag}`);
  }
});

test("7-8-harness-skill:AC-3 the harness skill never works around an installer refusal or migrates", () => {
  assert.match(harnessSection("Step 1"), /refuses, report why\s+and stop; never delete or rename files/);
  assert.doesNotMatch(readFileSync(HARNESS_SKILL, "utf8"), /--migrate|\.harness-manifest\.json|\.harness-version/);
});

test("7-8-harness-skill:AC-2 the harness skill checks the install, fills the printed TODOs and ends on a strict verify", () => {
  assert.match(harnessSection("Step 1"), /node_modules\/sf-harness\/package\.json[\s\S]*-D -E sf-harness`[\s\S]*needs no token/);
  const fill = harnessSection("Step 2");
  for (const file of ["AGENTS.md", "ARCHITECTURE.md", "arch.config.json", "docs/TESTING.md", "docs/product-specs/"]) assert.ok(fill.includes(file), file);
  assert.ok(harnessSection("Step 3").includes("docs/OWNERSHIP.md"));
  assert.match(harnessSection("Step 4"), /`<run> sf verify --strict`/);
});

// 7-8-harness-skill:AC-2
test("the harness skill states what --force and --git-hooks do to the project", () => {
  const text = readFileSync(HARNESS_SKILL, "utf8");
  assert.match(text, /`--update --force`[^\n]*\.bak/);
  const guard = harnessSection("Policies and guard");
  assert.match(guard, /--git-hooks[\s\S]*whole install[\s\S]*recreates[\s\S]*git status/);
  assert.match(guard, /SF_AI_TOOL/);
});

const skillText = (name) => readFileSync(path.join(PLUGIN_ROOT, "skills", name, "SKILL.md"), "utf8");
const templateText = (file) => readFileSync(path.join(REPO_ROOT, "packages", "cli", "templates", "harness", file), "utf8");
const skillNames = () => readdirSync(path.join(PLUGIN_ROOT, "skills"));

test("every task skill states what it needs and what to do without it", () => {
  for (const name of skillNames().filter((skill) => skill !== "harness")) {
    assert.match(skillText(name), /Needs the `sf` CLI and the `sf init` scaffold[^\n]*missing, skip only what needs it and say so\./, name);
    assert.ok(skillText(name).includes("Never skip review or verification this way: without a prompt file, still spawn the agent; without `sf`, run the project's own test, lint and type-check commands and report the change as not verified by `sf`; if there are none, stop."), name);
  }
});

test("both agents say what to do without their review prompt", () => {
  for (const agent of ["reviewer", "advisor"]) {
    assert.match(readFileSync(path.join(PLUGIN_ROOT, "agents", `${agent}.md`), "utf8"), /If that file is\s+missing, say so/, agent);
  }
});

test("only the harness skill names a package runner", () => {
  for (const file of listFiles(PLUGIN_ROOT).filter((entry) => entry !== HARNESS_SKILL)) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /\b(?:pnpm|npx|yarn)\b/, path.relative(REPO_ROOT, file));
  }
});

test("the TESTING.md template holds every verify and mutate rule", () => {
  const section = templateText("docs/TESTING.md").split(/^## /m).find((part) => part.startsWith("Verifying a change"));
  assert.ok(section, "no Verifying a change section");
  const rules = section.replace(/\s+/g, " ");
  for (const rule of [
    "run only the affected tests",
    "Run one full `{{RUN}} sf verify` on the final tree, after the review findings are applied",
    "a full run started while a review is pending or fixes are expected is wasted",
    "fix the environment and rerun only that row's command",
    "A schema, migration or database change needs a full run on that exact tree",
    "Rerun in full after any other later fix",
    'A tree already stamped green ("already verified on this tree") needs no rerun',
    "`--force` reruns it",
    "Never retry a failing test to get green",
    "break it by hand (remove the lock, flip the comparison, remove the check), run the tests and see one fail",
    "equivalent (say why in the plan or PR) or a weak test: strengthen the test, not the code",
    "Name the mutation tool here",
  ]) assert.ok(rules.includes(rule), rule);
});

test("the build skills point at the verify rules and keep the safety rules inline", () => {
  for (const name of ["feature", "bugfix", "refactor"]) {
    assert.match(skillText(name), /`docs\/TESTING\.md` \(Verifying a change\) says when a rerun is needed \(without that section, rerun in full after any later fix\)/, name);
    assert.match(skillText(name), /Never (skip or )?retry a (failing )?test/, name);
  }
  for (const name of ["feature", "bugfix"]) {
    assert.match(skillText(name), /break it by hand \(remove the lock, flip the comparison, remove the check\)[^\n]*equivalent \(say why\) or a weak test: strengthen the test, not the code/, name);
  }
});

test("the feature skill says who builds, and the other build skills point at it", () => {
  const feature = skillText("feature");
  for (const rule of [
    "the lead (the main session) delegates build work",
    "at most about 20 lines per plan step",
    "A spawn blocked by a budget: stop and ask",
    "records why in the plan's decision log",
    "does not re-delegate",
    "names the task (the spec and AC ids, or the bug report or plan step) and the file paths; it pastes no file contents",
    "The prompt also states these rules",
    "A change to a contract or the design that your task does not include stops you",
    "Report an unrelated problem, do not fix it",
    "Stop after two failed attempts at the same check",
    "the lead does not respawn or take over for that check",
    "checks that `git status --short` lists the files the builders claim and no others",
  ]) assert.ok(feature.includes(rule), rule);
  for (const name of ["bugfix", "refactor", "migration"]) {
    assert.match(skillText(name), /Who builds: the lead delegates as the `feature` skill's "Spawning agents" says/, name);
  }
});

test("the AGENTS.md template names every skill", () => {
  const catalog = templateText("AGENTS.md").split("\n").find((line) => line.startsWith("| Task skills:"));
  for (const name of skillNames()) assert.ok(catalog.includes(name), name);
});

test("the plugin names no model: the model policy (harness.models.json) does", () => {
  const files = readdirSync(PLUGIN_ROOT, { recursive: true }).filter((entry) => entry.endsWith(".md"));
  for (const file of files) assert.doesNotMatch(readFileSync(path.join(PLUGIN_ROOT, file), "utf8"), /\b(haiku|sonnet|opus|fable)\b|^model:/im, file);
});
