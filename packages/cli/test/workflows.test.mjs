import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { parseUnifiedDiff } from "../lib/diff.mjs";
import { findBarLowering, BLOCKING_RULES } from "../lib/gates.mjs";
import { loadPolicy, matchesAny } from "../lib/policy.mjs";
import { classifyChange, gateChangeApproval, loadReviewConfig, GATE_CHANGE_LABEL } from "../lib/review.mjs";
import { MANAGED_PATHS } from "../lib/scaffold.mjs";
import { resolveCommand } from "../command-table.mjs";
import { makeTempDir } from "./helpers.mjs";

const REPO_ROOT = path.join(import.meta.dirname, "..", "..", "..");
// yaml is a dev dependency of the package only: tests parse workflows with it, sf itself ships without it.
const { parse } = createRequire(path.join(REPO_ROOT, "packages", "cli", "package.json"))("yaml");

const workflow = parse(readFileSync(path.join(REPO_ROOT, ".github", "workflows", "harness-check.yml"), "utf8"));
const steps = workflow.jobs["harness-check"].steps;
const sfSteps = steps.filter((step) => step.run?.startsWith("node packages/cli/bin/sf.mjs "));

test("7-1-ci-for-software-factory:AC-1 one read-only job named harness-check, on pull requests and main", () => {
  assert.deepEqual(Object.keys(workflow.jobs), ["harness-check"]);
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.equal(workflow.jobs["harness-check"].permissions, undefined);
  assert.deepEqual(workflow.on.pull_request.types, ["opened", "synchronize", "reopened", "edited", "labeled", "unlabeled"]);
  assert.deepEqual(workflow.on.push.branches, ["main"]);
});

test("7-1-ci-for-software-factory:AC-1 the job runs every check from this repo's source", () => {
  const commands = sfSteps.map((step) => step.run.replace("node packages/cli/bin/sf.mjs ", ""));
  assert.deepEqual(commands, [
    'scan-secrets --diff "origin/$GITHUB_BASE_REF"',
    'verify --strict --summary-file "$GITHUB_STEP_SUMMARY"',
    'check gates --base "origin/$GITHUB_BASE_REF"',
    'check risk --base "origin/$GITHUB_BASE_REF" --summary-file "$GITHUB_STEP_SUMMARY"',
    'check intake --base "origin/$GITHUB_BASE_REF"',
  ]);
  const onPullRequest = "always() && github.event_name == 'pull_request'";
  assert.deepEqual(sfSteps.map((step) => step.if), ["github.event_name == 'pull_request'", "always()", onPullRequest, onPullRequest, onPullRequest]);
  assert.ok(steps.every((step) => !step["continue-on-error"]));
});

test("7-1-ci-for-software-factory:AC-1 history is complete and the install needs no registry token", () => {
  assert.equal(steps.find((step) => step.uses?.startsWith("actions/checkout@")).with["fetch-depth"], 0);
  const install = steps.find((step) => step.run === "pnpm install --frozen-lockfile");
  assert.equal(install.env, undefined);
  assert.equal(existsSync(path.join(REPO_ROOT, ".npmrc")), false);
});

test("7-1-ci-for-software-factory:AC-2 a deleted test file blocks unless the label and reason approve it", () => {
  const deletion = [
    "diff --git a/packages/cli/test/gone.test.mjs b/packages/cli/test/gone.test.mjs",
    "deleted file mode 100644",
    "--- a/packages/cli/test/gone.test.mjs",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-assert.ok(true);",
    "",
  ].join("\n");
  const findings = findBarLowering(parseUnifiedDiff(deletion));
  assert.ok(findings.some((finding) => BLOCKING_RULES.has(finding.rule) && /was deleted/.test(finding.message)));
  const body = "Gate change: the cases moved to another file";
  assert.equal(gateChangeApproval({ body, labels: [] }), null);
  assert.ok(gateChangeApproval({ body, labels: [GATE_CHANGE_LABEL] }));
});

test("7-1-ci-for-software-factory:AC-3 harness.review.json parses cleanly and puts the guard in the high tier", () => {
  const { config, problems } = loadReviewConfig(REPO_ROOT);
  assert.deepEqual(problems, []);
  for (const guarded of ["packages/cli/lib/policy.mjs", "packages/cli/commands/git-hooks.mjs", ".github/pull_request_template.md"]) {
    assert.equal(classifyChange(config, [guarded]).tier, "high", guarded);
  }
  assert.equal(classifyChange(config, ["packages/cli/lib/markdown.mjs"]).tier, "standard");
});

test("harness.guard.json is version 1 and protects the review policy, the workflows and the guard package", () => {
  const { policy, problems, legacy } = loadPolicy(REPO_ROOT);
  assert.deepEqual(problems, []);
  assert.equal(legacy, false);
  assert.ok(policy.selfProtected.includes("harness.review.json"));
  assert.ok(policy.selfProtected.includes(".github/workflows/"));
  assert.ok(policy.deniedCommands.includes("guard-package"));
});

test("harness.guard.json keeps everything its legacy lists guarded", () => {
  const { policy } = loadPolicy(REPO_ROOT);
  const sensitivePaths = [".env", ".env.*", "!.env.example", "secrets/", "*.pem", "*.key", "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"];
  for (const entry of sensitivePaths) assert.ok(policy.sensitivePaths.includes(entry), entry);
  for (const branch of ["main", "master"]) assert.ok(policy.protectedBranches.includes(branch), branch);
  const rules = ["force-push", "push-protected-branch", "no-verify", "pipe-to-shell", "rm-rf-root", "approval-labels", "ci-rerun"];
  for (const rule of rules) assert.ok(policy.deniedCommands.includes(rule), rule);
  for (const entry of [".git/hooks/", ".git/config"]) assert.ok(policy.selfProtected.includes(entry), entry);
  for (const file of [".claude/settings.json", ".claude/settings.local.json"]) {
    assert.ok(matchesAny(file, policy.selfProtected), file);
  }
});

// Workflow templates, ported from harness-starter 3.4.0 (test/workflows.test.mjs). Intended difference: sf comes from a package install, so it precedes the secret scan.
const TEMPLATE_DIR = path.join(import.meta.dirname, "..", "templates", "harness", ".github", "workflows");
const NAMES = ["harness-check"];
const RETIRED_NAMES = ["doc-gardening", "evals", "metrics"];
const render = (name) => readFileSync(path.join(TEMPLATE_DIR, `${name}.yml`), "utf8").replaceAll("{{RUN}}", "pnpm exec");
const templates = Object.fromEntries(NAMES.map((name) => [name, parse(render(name))]));
const allJobs = NAMES.flatMap((name) => Object.entries(templates[name].jobs).map(([id, job]) => ({ label: `${name}/${id}`, job })));
const stepNamed = (job, name) => job.steps.find((step) => step.name === name);
const sfRuns = (job) => job.steps.filter((step) => step.run?.startsWith("pnpm exec sf "));

const harnessCheck = templates["harness-check"].jobs.verify;

test("7-9-evals-and-workflow-templates:AC-1 only harness-check ships, and retired names stay managed so an update removes them", () => {
  assert.deepEqual(readdirSync(TEMPLATE_DIR).sort(), NAMES.map((name) => `${name}.yml`));
  assert.deepEqual([...MANAGED_PATHS].sort(), [...NAMES, ...RETIRED_NAMES].sort().map((name) => `.github/workflows/${name}.yml`));
  for (const name of NAMES) assert.equal(templates[name].name, name);
});

test("7-9-evals-and-workflow-templates:AC-1 the workflow token is read-only", () => {
  assert.deepEqual(templates["harness-check"].permissions, { contents: "read" });
  assert.deepEqual(allJobs.filter(({ job }) => job.permissions), []);
});

test("7-9-evals-and-workflow-templates:AC-1 every sf call names a command the table knows, and no script is run", () => {
  for (const name of NAMES) {
    const calls = [...render(name).matchAll(/pnpm exec sf ([a-z-]+)(?: ([a-z-]+))?/g)];
    assert.ok(calls.length > 0, name);
    for (const [call, first, second] of calls) assert.ok(resolveCommand([first, second]).moduleName, `${name}: ${call}`);
    assert.doesNotMatch(render(name), /node (?:trusted\/)?scripts\//);
  }
});

test("7-9-evals-and-workflow-templates:AC-1 no checkout persists credentials", () => {
  for (const { label, job } of allJobs) {
    const checkouts = job.steps.filter((step) => step.uses?.startsWith("actions/checkout@"));
    assert.ok(checkouts.length > 0, label);
    for (const checkout of checkouts) assert.equal(checkout.with["persist-credentials"], false, label);
  }
});

const INSTALLS = [
  ["pnpm-lock.yaml", "", "corepack enable\npnpm install --frozen-lockfile"],
  ["package-lock.json", "", "npm ci"],
  ["yarn.lock", "1.22.22", "corepack enable\nyarn install --frozen-lockfile"],
  ["yarn.lock", "4.1.0", "corepack enable\nyarn install --immutable"],
];

test("the install needs no registry token or scope, and installs with the manager of the lockfile", () => {
  const rendered = render("harness-check");
  assert.doesNotMatch(rendered, /NODE_AUTH_TOKEN|npm\.pkg\.github\.com|registry-url|stadniuk-roman|read:packages/);
  for (const { label, job } of allJobs) {
    assert.deepEqual(job.steps.filter((step) => JSON.stringify(step).includes("secrets.")), [], label);
    const setupNode = job.steps.find((step) => step.uses?.startsWith("actions/setup-node@"));
    assert.deepEqual(Object.keys(setupNode.with), ["node-version"], label);
  }
  const bin = makeTempDir();
  for (const manager of ["corepack", "pnpm", "npm", "yarn"]) {
    writeFileSync(path.join(bin, manager), `#!/bin/sh\nif [ "$1" = --version ]; then echo "$YARN_VERSION"; else echo "${manager} $*" >> "$LOG"; fi\n`);
    chmodSync(path.join(bin, manager), 0o755);
  }
  const { run } = stepNamed(harnessCheck, "Install dependencies");
  for (const [lockfile, version, expected] of INSTALLS) {
    const cwd = makeTempDir();
    writeFileSync(path.join(cwd, lockfile), "");
    const log = path.join(cwd, "log");
    const result = spawnSync("bash", ["-e", "-c", run], { cwd, encoding: "utf8", env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, YARN_VERSION: version, LOG: log } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(log, "utf8").trim(), expected, `${lockfile} ${version}`);
  }
});

test("no workflow script expands a secret", () => {
  for (const { label, job } of allJobs) {
    for (const step of job.steps) assert.doesNotMatch(step.run ?? "", /secrets\./, label);
  }
});

test("the seeded security doc says the packages come from npmjs.com without a token, so forks can pass", () => {
  const doc = readFileSync(path.join(TEMPLATE_DIR, "..", "..", "docs", "SECURITY.md"), "utf8").replace(/\s+/g, " ");
  assert.match(doc, /`sf-harness`, comes from the public npm registry \(npmjs\.com\): installing it needs no token/);
  assert.match(doc, /pull requests from forks and Dependabot run it/);
  assert.doesNotMatch(doc, /NODE_AUTH_TOKEN|read:packages|npm\.pkg\.github\.com|npmScopes/);
});

test("harness check runs on every PR without a path filter, and again when the body or labels change", () => {
  const { pull_request: pullRequest, push } = templates["harness-check"].on;
  assert.deepEqual(pullRequest, { types: ["opened", "synchronize", "reopened", "edited", "labeled", "unlabeled"] });
  assert.deepEqual(push, { branches: ["main"] });
});

test("harness check keeps its steps in order", () => {
  assert.deepEqual(
    harnessCheck.steps.map((step) => step.name ?? step.uses.split("@")[0]),
    ["actions/checkout", "actions/setup-node", "Install dependencies", "Secret scan", "Verify (strict)", "Risk tier", "Intake bar", "Gate changes", "Docs drift"]
  );
  assert.equal(harnessCheck.steps[0].with["fetch-depth"], 0);
});

test("harness check runs the scan, strict verify and the PR checks against the base branch", () => {
  const base = '--base "origin/$GITHUB_BASE_REF"';
  assert.deepEqual(sfRuns(harnessCheck).map((step) => [step.run.replace("pnpm exec sf ", ""), step.if]), [
    ['scan-secrets --diff "origin/$GITHUB_BASE_REF"', "github.event_name == 'pull_request'"],
    ['verify --strict --summary-file "$GITHUB_STEP_SUMMARY"', undefined],
    ...[`check risk ${base} --summary-file "$GITHUB_STEP_SUMMARY"`, `check intake ${base}`, `check gates ${base}`, `check drift ${base}`]
      .map((command) => [command, "always() && github.event_name == 'pull_request'"]),
  ]);
});

test("the PR body, labels and head ref never reach a harness check script through expressions", () => {
  assert.doesNotMatch(render("harness-check"), /github\.event\.pull_request\.(?:body|title|labels|head)|github\.head_ref/);
  for (const step of harnessCheck.steps) assert.doesNotMatch(step.run ?? "", /\$\{\{/);
});
