import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { installedProject, runScript, writeFile, readFile, GIT_TEST_OPTIONS } from "./helpers.mjs";

const verify = (dir, args) => runScript(dir, "verify.mjs", args);

function projectWithCommands(rows) {
  const dir = installedProject();
  const table = ["| Scope | Command |", "|---|---|", ...rows.map(([scope, cmd]) => `| ${scope} | ${cmd} |`)];
  writeFile(dir, "docs/TESTING.md", `# Testing\n\n## Commands\n\n${table.join("\n")}\n`);
  return dir;
}

function committedProject(reviewConfig, baseBranch = "main") {
  const dir = projectWithCommands([["Fine", '`node -e "0"`'], ["Browser tests", '`node -e "0"`']]);
  const git = (...args) => assert.equal(spawnSync("git", [...GIT_TEST_OPTIONS, ...args], { cwd: dir }).status, 0, args.join(" "));
  writeFile(dir, "harness.review.json", JSON.stringify(reviewConfig));
  git("init", "-q", "-b", baseBranch);
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("update-ref", `refs/remotes/origin/${baseBranch}`, "HEAD");
  git("switch", "-q", "-c", "work");
  git("commit", "-q", "--allow-empty", "-m", "work");
  return { dir, git };
}

const SKIPPED = /skipping "Browser tests"/;
const SKIP_BROWSER_TESTS = { verify: { e2eScope: "Browser tests" } };

test("the E2E row is skipped only for paths the repo's verify.e2eUnaffected lists", () => {
  const { dir, git } = committedProject(SKIP_BROWSER_TESTS);
  writeFile(dir, "tools/seed.mjs", "");
  writeFile(dir, "harness.review.json", JSON.stringify({ verify: { e2eScope: "Browser tests", e2eUnaffected: ["^tools/", "^harness\\.review\\.json$"] } }));
  assert.doesNotMatch(verify(dir, ["--force"]).stdout, SKIPPED, "the branch's own list does not count");
  git("add", "harness.review.json");
  git("commit", "-q", "-m", "list");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("commit", "-q", "--allow-empty", "-m", "work on the list");
  const res = verify(dir, ["--force"]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, SKIPPED);
  assert.match(res.stdout, /\| Browser tests \| _skipped here: .* \| SKIPPED \|/);
  for (const flag of ["--full", "--strict"]) assert.doesNotMatch(verify(dir, ["--force", flag]).stdout, SKIPPED, flag);
});

test("no row is skipped when the base names no verify.e2eScope, whatever the row is called", () => {
  const { dir } = committedProject({});
  writeFile(dir, "docs/TESTING.md", '| Scope | Command |\n|---|---|\n| Fine | `node -e "0"` |\n| Web E2E and visual | `node -e "0"` |\n');
  writeFile(dir, "docs/note.md", "# Note\n");
  const res = verify(dir, ["--force"]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /all 2 check\(s\) passed/);
});

test("--base replaces origin/main as the branch the diff is taken against", () => {
  const { dir } = committedProject(SKIP_BROWSER_TESTS, "develop");
  writeFile(dir, "docs/note.md", "# Note\n");
  assert.doesNotMatch(verify(dir, ["--force"]).stdout, SKIPPED, "there is no origin/main");
  const res = verify(dir, ["--force", "--base", "origin/develop"]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, SKIPPED);
});

test("a merge base that is HEAD skips nothing and does not read the branch's own config", () => {
  const { dir, git } = committedProject({});
  writeFile(dir, "harness.review.json", JSON.stringify({ verify: { e2eScope: "Browser tests", e2eUnaffected: [".*\\.mjs$"] } }));
  git("add", "-A");
  git("commit", "-q", "-m", "the branch names its own skip");
  writeFile(dir, "docs/note.md", "# Note\n");
  const res = verify(dir, ["--force", "--base", "HEAD"]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /all 2 check\(s\) passed/);
  assert.doesNotMatch(res.output, /skipping|e2eScope/);

  git("update-ref", "refs/remotes/origin/main", "HEAD");
  assert.doesNotMatch(verify(dir, ["--force"]).stdout, SKIPPED, "the default base at HEAD skips nothing either");
});

test("a skip configuration that can skip nothing is a warning", () => {
  for (const [settings, warning] of [
    [{ e2eUnaffected: ["^tools/"] }, /e2eUnaffected without verify\.e2eScope/],
    [{ e2eScope: "Browser test" }, /verify\.e2eScope "Browser test" names no row/],
    [{ e2eScope: "Unit tests" }, /"verify\.e2eScope" must be the scope name .* other than Unit tests/],
  ]) {
    const { dir } = committedProject({ verify: settings });
    const res = verify(dir, ["--force"]);
    assert.equal(res.status, 0, res.output);
    assert.match(res.stderr, warning);
    assert.match(res.stdout, /all 2 check\(s\) passed/);
  }
});

test("verify --help says an unresolvable --base exits 2 even with --strict or --full", () => {
  const res = spawnSync(process.execPath, [path.join(import.meta.dirname, "..", "bin", "sf.mjs"), "verify", "--help"], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /no merge base\nexits 2, also with --strict or --full/);
});

test("--base that does not resolve or looks like an option exits 2", () => {
  const { dir } = committedProject(SKIP_BROWSER_TESTS);
  for (const extra of [[], ["--strict"], ["--full"]]) {
    const res = verify(dir, ["--base", "origin/nope", ...extra]);
    assert.equal(res.status, 2, res.output);
    assert.match(res.stderr, /cannot find a merge base with "origin\/nope"/);
  }
  const optionLike = verify(dir, ["--base", "-x"]);
  assert.equal(optionLike.status, 2);
  assert.match(optionLike.stderr, /--base takes a branch or commit, got "-x"/);
});

test("missing docs/TESTING.md exits 2", () => {
  const dir = installedProject();
  rmSync(path.join(dir, "docs/TESTING.md"));
  const res = verify(dir);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /docs\/TESTING\.md not found/);
});

test("table without runnable commands exits 2", () => {
  const dir = projectWithCommands([["Unit tests", "_fill in_"]]);
  const res = verify(dir);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /no runnable commands/);
});

test("fresh install runs the harness checks and reports unconfigured rows as SKIPPED", () => {
  const res = verify(installedProject());
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /\| Docs integrity \| `node scripts\/check-docs\.mjs` \| PASS \|/);
  assert.match(res.stdout, /\| Unit tests \| _not configured_ \| SKIPPED \|/);
  assert.match(res.stdout, /3 row\(s\) not configured yet/);
});

test("a failing command fails the run and the others still execute", () => {
  const dir = projectWithCommands([
    ["Broken", '`node -e "process.exit(3)"`'],
    ["Fine", '`node -e "0"`'],
  ]);
  const res = verify(dir);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /\| Broken \| .* \| FAIL \|/);
  assert.match(res.stdout, /\| Fine \| .* \| PASS \|/);
  assert.match(res.stderr, /1 of 2 check\(s\) failed/);
});

test("all commands passing prints the success line", () => {
  const dir = projectWithCommands([["Fine", '`node -e "0"`']]);
  const res = verify(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /verify: all 1 check\(s\) passed\./);
});

test("--strict fails when rows are unconfigured and names them", () => {
  const res = verify(installedProject(), ["--strict"]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /3 row\(s\) not configured \(Unit tests, Lint, Type check\)/);
});

test("--strict passes when every row is configured", () => {
  const dir = projectWithCommands([["Fine", '`node -e "0"`']]);
  assert.equal(verify(dir, ["--strict"]).status, 0);
});

test("escaped pipe inside a command is kept", () => {
  const dir = projectWithCommands([["Pipe", '`echo ok \\| grep ok`']]);
  const res = verify(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /\| Pipe \| `echo ok \\\| grep ok` \| PASS \|/);
});

test("only the table with a Command header is run", () => {
  const dir = projectWithCommands([["Fine", '`node -e "0"`']]);
  writeFile(
    dir,
    "docs/TESTING.md",
    readFile(dir, "docs/TESTING.md") + '\n## Owners\n\n| Area | Owner |\n|---|---|\n| Payments | `node -e "process.exit(9)"` |\n'
  );
  const res = verify(dir);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stdout, /Payments/);
});

test("tables with extra columns use the first two", () => {
  const dir = installedProject();
  writeFile(dir, "docs/TESTING.md", '| Scope | Command | Notes |\n|---|---|---|\n| Fine | `node -e "0"` | fast |\n');
  const res = verify(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /\| Fine \| .* \| PASS \|/);
});

test("--summary-file appends the summary table to the file", () => {
  const dir = projectWithCommands([["Ok", "`node -e 0`"]]);
  writeFile(dir, "summary.md", "# Earlier step\n");
  const res = verify(dir, ["--summary-file", "summary.md"]);
  assert.equal(res.status, 0, res.output);
  const summary = readFile(dir, "summary.md");
  assert.match(summary, /^# Earlier step\n/);
  assert.match(summary, /## Verification summary/);
  assert.match(summary, /\| Ok \| `node -e 0` \| PASS \|/);
});

test("--summary-file is written even when a check fails", () => {
  const dir = projectWithCommands([["Broken", "`exit 3`"]]);
  const res = verify(dir, ["--summary-file", "summary.md"]);
  assert.equal(res.status, 1);
  assert.match(readFile(dir, "summary.md"), /\| Broken \| .* \| FAIL \|/);
});

test("--summary-file without a path exits 2 with instructions", () => {
  const res = verify(installedProject(), ["--summary-file"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /--summary-file needs a value/);
});

test("--summary-file followed by another flag is not taken as the path", () => {
  const dir = installedProject();
  const res = verify(dir, ["--summary-file", "--strict"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /--summary-file needs a value/);
  assert.ok(!existsSync(path.join(dir, "--strict")), "no file named --strict");
});

const NO_TEST_ROW = /WARN  sf verify: no test row is configured/;

test("verify warns when no test row is configured, and still passes", () => {
  for (const rows of [[["Lint", '`node -e "0"`']], [["Unit tests", "_fill in_"], ["Lint", '`node -e "0"`']]]) {
    const res = verify(projectWithCommands(rows), []);
    assert.equal(res.status, 0, res.output);
    assert.match(res.stderr, NO_TEST_ROW);
  }
});

test("a configured test row, also one left out with --skip, gives no warning", () => {
  const dir = projectWithCommands([["Unit tests", '`node -e "0"`'], ["Lint", '`node -e "0"`']]);
  for (const args of [[], ["--skip", "Unit tests"]]) {
    const res = verify(dir, args);
    assert.equal(res.status, 0, res.output);
    assert.doesNotMatch(res.stderr, NO_TEST_ROW);
  }
});
