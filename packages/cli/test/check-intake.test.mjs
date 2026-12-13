import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { GIT_TEST_OPTIONS, installedProject, makeTempDir, runScript, writeFile } from "./helpers.mjs";

const git = (dir, ...args) => spawnSync("git", [...GIT_TEST_OPTIONS, ...args], { cwd: dir, encoding: "utf8" });
const GOOD_BODY = "## What\n\nAdds checkout.\n\n## Implements\n\ndocs/product-specs/checkout.md AC-1\n";

function repoWithChanges(changes) {
  const dir = installedProject();
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  git(dir, "checkout", "-q", "-b", "feature");
  for (const [file, content] of Object.entries(changes)) writeFile(dir, file, content);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change");
  return dir;
}

function event(body, labels = []) {
  const dir = makeTempDir();
  writeFile(dir, "event.json", JSON.stringify({ pull_request: { body, labels: labels.map((name) => ({ name })) } }));
  return path.join(dir, "event.json");
}

const lines = (count) => "line\n".repeat(count);
const intake = (dir, body, labels) => runScript(dir, "check-intake.mjs", ["--base", "main", "--event", event(body, labels)]);

test("a filled description within the budget passes", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(10) });
  const res = intake(dir, GOOD_BODY);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /sf check intake: OK \(10 changed lines, budget 400 for a standard change\)/);
});

test("template comments alone do not count as filled", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(1) });
  const body = "## What\n\n<!-- One or two sentences. -->\n\n## Implements\n\n<!-- Spec and acceptance criteria. -->\n";
  const res = intake(dir, body);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /fill the "## What" section/);
  assert.match(res.stderr, /fill the "## Implements" section/);
});

test("a missing section fails with a remediation", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(1) });
  const res = intake(dir, "## What\n\nSomething.\n");
  assert.equal(res.status, 1);
  assert.match(res.stderr, /add and fill the "## Implements" section/);
});

test("an oversized standard change fails and the large-pr-approved label allows it", () => {
  const dir = repoWithChanges({ "src/big.ts": lines(500) });
  const failing = intake(dir, GOOD_BODY);
  assert.equal(failing.status, 1);
  assert.match(failing.stderr, /500 lines, over the 400-line budget of a standard change\. Split the PR, or a human adds the "large-pr-approved" label/);
  assert.equal(intake(dir, GOOD_BODY, ["large-pr-approved"]).status, 0);
});

test("lockfiles and generated docs do not count toward the budget", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(10), "package-lock.json": lines(5000), "docs/generated/schema.md": lines(900) });
  assert.equal(intake(dir, GOOD_BODY).status, 0);
});

test("docs-only changes get the larger low-tier budget", () => {
  const dir = repoWithChanges({ "docs/big.md": lines(500) });
  assert.equal(intake(dir, GOOD_BODY).status, 0);
});

test("a high-tier change has the smallest budget", () => {
  const dir = repoWithChanges({ ".github/workflows/extra.yml": lines(250) });
  const res = intake(dir, GOOD_BODY);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /over the 200-line budget of a high change/);
});

test("outside a pull request event it skips", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(1) });
  const res = runScript(dir, "check-intake.mjs", ["--base", "main"]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /no pull request event\. Skipped/);
});

test("an unreachable base exits 2", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(1) });
  assert.equal(runScript(dir, "check-intake.mjs", ["--base", "origin/nope", "--event", event(GOOD_BODY)]).status, 2);
});

test("a description with CRLF line endings passes", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(1) });
  assert.equal(intake(dir, GOOD_BODY.replaceAll("\n", "\r\n")).status, 0);
});

test("an --event pointing at a missing file skips", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(1) });
  const res = runScript(dir, "check-intake.mjs", ["--base", "main", "--event", path.join(makeTempDir(), "missing.json")]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /no pull request event\. Skipped/);
});

test("a whitespace-only What section fails", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(1) });
  const res = intake(dir, "## What\n\n   \n\n## Implements\n\ndocs/product-specs/checkout.md AC-1\n");
  assert.equal(res.status, 1);
  assert.match(res.stderr, /fill the "## What" section/);
});

const IMPLEMENTS = "## Implements\n\ndocs/product-specs/checkout.md AC-1\n";

test("a section hidden in an HTML comment does not count", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(1) });
  const res = intake(dir, `<!--\n## What\n-->\nreal text\n\n${IMPLEMENTS}`);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /add and fill the "## What" section/);
});

test("an unclosed HTML comment hides the rest of the description", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(1) });
  const res = intake(dir, "## What\n<!-- never closed\nfoo\n");
  assert.equal(res.status, 1);
  assert.match(res.stderr, /fill the "## What" section/);
});

test("a heading inside a code fence counts as missing", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(1) });
  const res = intake(dir, `\`\`\`\n## What\nfoo\n\`\`\`\n\n${IMPLEMENTS}`);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /add and fill the "## What" section/);
});

test("a section holding only punctuation fails and n/a passes", () => {
  const dir = repoWithChanges({ "src/app.ts": lines(1) });
  const failing = intake(dir, `## What\n\n-\n\n${IMPLEMENTS}`);
  assert.equal(failing.status, 1);
  assert.match(failing.stderr, /fill the "## What" section/);
  assert.equal(intake(dir, `## What\n\nn/a\n\n${IMPLEMENTS}`).status, 0);
});

test("the label match ignores case", () => {
  const dir = repoWithChanges({ "src/big.ts": lines(500) });
  assert.equal(intake(dir, GOOD_BODY, ["Large-PR-Approved"]).status, 0);
});

test("the budget boundary is inclusive", () => {
  assert.equal(intake(repoWithChanges({ "src/app.ts": lines(400) }), GOOD_BODY).status, 0);
  assert.equal(intake(repoWithChanges({ "src/app.ts": lines(401) }), GOOD_BODY).status, 1);
});

test("an invalid harness.review.json on the base warns and the defaults apply", () => {
  const dir = installedProject();
  writeFile(dir, "harness.review.json", '{ "tiers": { "low": { "maxChangedLines": 0 } } }');
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  git(dir, "checkout", "-q", "-b", "feature");
  writeFile(dir, "src/app.ts", lines(1));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change");
  const res = intake(dir, GOOD_BODY);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /WARN\s+harness\.review\.json on main: "low\.maxChangedLines" must be a positive integer/);
});
