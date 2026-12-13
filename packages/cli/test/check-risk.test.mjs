import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { GIT_TEST_OPTIONS, installedProject, makeTempDir, readFile, runNode, runScript, writeFile } from "./helpers.mjs";

const git = (dir, ...args) => spawnSync("git", [...GIT_TEST_OPTIONS, ...args], { cwd: dir, encoding: "utf8" });

// Project on branch "feature" forked from "main"; `changes` are written on the branch.
function repoWithChanges(changes) {
  const dir = installedProject();
  writeFile(dir, "src/app.ts", "export const app = 1;\n");
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  git(dir, "checkout", "-q", "-b", "feature");
  for (const [file, content] of Object.entries(changes)) writeFile(dir, file, content);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change");
  return dir;
}

test("a docs-only change is low risk", () => {
  const dir = repoWithChanges({ "docs/notes.md": "# Notes\n" });
  const res = runScript(dir, "check-risk.mjs", ["--base", "main"]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /sf check risk: tier low \(1 file\(s\), 1 changed lines\); required gates: verify\./);
});

test("source plus docs is standard", () => {
  const dir = repoWithChanges({ "docs/notes.md": "# Notes\n", "src/app.ts": "export const app = 2;\n" });
  assert.match(runScript(dir, "check-risk.mjs", ["--base", "main"]).stdout, /tier standard .*required gates: verify, review-agent\./);
});

test("a workflow change is high and the summary file lists the tier, gates, budget and files", () => {
  const dir = repoWithChanges({ ".github/workflows/extra.yml": "name: extra\n", "src/app.ts": "export const app = 2;\n" });
  const summary = path.join(makeTempDir(), "summary.md");
  const res = runScript(dir, "check-risk.mjs", ["--base", "main", "--summary-file", summary]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /tier high/);
  const text = readFile(path.dirname(summary), "summary.md");
  assert.match(text, /### Risk tier: high/);
  assert.match(text, /Required gates: verify, review-agent, review-adversarial, human-approval/);
  assert.match(text, /Diff budget: 3 of 200 changed lines/);
  assert.match(text, /`"\.github\/workflows\/extra\.yml"`/);
  assert.doesNotMatch(text, /src\/app\.ts/);
});

test("an unreachable base exits 2 with a remediation", () => {
  const dir = repoWithChanges({ "docs/notes.md": "x\n" });
  const res = runScript(dir, "check-risk.mjs", ["--base", "origin/nope"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /Fetch the base branch or pass --base/);
});

test("an invalid harness.review.json on the base warns and the defaults apply", () => {
  const dir = installedProject();
  writeFile(dir, "harness.review.json", '{ "tiers": { "low": { "maxChangedLines": 0 } } }');
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  git(dir, "checkout", "-q", "-b", "feature");
  writeFile(dir, "docs/notes.md", "x\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change");
  const res = runScript(dir, "check-risk.mjs", ["--base", "main"]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /WARN\s+harness\.review\.json on main: "low\.maxChangedLines" must be a positive integer/);
  assert.match(res.stdout, /tier low/);
});

test("a branch that edits harness.review.json is high, judged by the base config", () => {
  const dir = repoWithChanges({ "harness.review.json": '{ "tiers": { "high": { "globs": ["/nothing/"] } } }' });
  assert.match(runScript(dir, "check-risk.mjs", ["--base", "main"]).stdout, /tier high/);
});

test("an empty diff is low risk with no files", () => {
  const dir = repoWithChanges({});
  const res = runScript(dir, "check-risk.mjs", ["--base", "main"]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /tier low \(0 file\(s\), 0 changed lines\)/);
});

test("more than 15 files at the tier are summarised", () => {
  const changes = {};
  for (let index = 0; index < 18; index += 1) changes[`.github/workflows/w${index}.yml`] = "name: w\n";
  const dir = repoWithChanges(changes);
  const summary = path.join(makeTempDir(), "summary.md");
  runScript(dir, "check-risk.mjs", ["--base", "main", "--summary-file", summary]);
  assert.match(readFile(path.dirname(summary), "summary.md"), /- and 3 more/);
});

test("the summary file is appended to, not overwritten", () => {
  const dir = repoWithChanges({ "docs/notes.md": "x\n" });
  const summaryDir = makeTempDir();
  writeFile(summaryDir, "summary.md", "first line\n");
  runScript(dir, "check-risk.mjs", ["--base", "main", "--summary-file", path.join(summaryDir, "summary.md")]);
  const text = readFile(summaryDir, "summary.md");
  assert.match(text, /^first line\n/);
  assert.match(text, /### Risk tier: low/);
});

test("the base defaults to origin/$GITHUB_BASE_REF", () => {
  const dir = repoWithChanges({ "docs/notes.md": "x\n" });
  git(dir, "update-ref", "refs/remotes/origin/main", "main");
  const res = runNode(path.join(dir, "scripts", "check-risk.mjs"), { cwd: dir, env: { GITHUB_BASE_REF: "main" } });
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /tier low/);
});

test("an unwritable summary file exits 2 with a remediation", () => {
  const dir = repoWithChanges({ "docs/notes.md": "x\n" });
  const res = runScript(dir, "check-risk.mjs", ["--base", "main", "--summary-file", "/nonexistent-dir/x.md"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /sf check risk: cannot write \/nonexistent-dir\/x\.md: .*Check the path\./);
});

test("a flag without a value exits 2", () => {
  const dir = repoWithChanges({ "docs/notes.md": "x\n" });
  const res = runScript(dir, "check-risk.mjs", ["--base"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /--base needs a value/);
});

test("file names with backticks or newlines stay on one summary line", () => {
  const dir = repoWithChanges({ ".github/workflows/a`b.yml": "name: a\n", ".github/workflows/c\nd.yml": "name: c\n" });
  const summary = path.join(makeTempDir(), "summary.md");
  const res = runScript(dir, "check-risk.mjs", ["--base", "main", "--summary-file", summary]);
  assert.equal(res.status, 0, res.output);
  const entries = readFile(path.dirname(summary), "summary.md").split("\n").filter((line) => line.includes("workflows"));
  assert.equal(entries.length, 2);
  for (const line of entries) assert.match(line, /^ {2}- /);
});

const OWNERS_ONLY_DOCS = "# Ownership\n\n## Owners\n\n| System | Owner | Paths | Design doc |\n|---|---|---|---|\n| Docs | @a | `/docs/` | none |\n";

test("a fresh install has an owner row for every high-tier file", () => {
  const dir = repoWithChanges({ "docs/notes.md": "# Notes\n" });
  const res = runScript(dir, "check-risk.mjs", ["--base", "main"]);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /owner row/);
});

test("high-tier files with no owner row are a warning and never fail the check", () => {
  const dir = repoWithChanges({ "docs/OWNERSHIP.md": OWNERS_ONLY_DOCS });
  const res = runScript(dir, "check-risk.mjs", ["--base", "main"]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /WARN\s+\d+ high-tier file\(s\) have no owner row in docs\/OWNERSHIP\.md \(first: [^)]+\)\. Add a row naming the owner and the paths, or narrow the high globs/);
});

test("a project without docs/OWNERSHIP.md is not warned", () => {
  const dir = repoWithChanges({ "docs/notes.md": "# Notes\n" });
  rmSync(path.join(dir, "docs/OWNERSHIP.md"));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "drop ownership");
  const res = runScript(dir, "check-risk.mjs", ["--base", "main"]);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /owner row/);
});

test("an ownership table with no row yet is not warned", () => {
  const dir = repoWithChanges({ "docs/OWNERSHIP.md": "# Ownership\n\n## Owners\n\n| System | Owner | Paths | Decision record |\n|---|---|---|---|\n" });
  const res = runScript(dir, "check-risk.mjs", ["--base", "main"]);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /no owner row/);
});
