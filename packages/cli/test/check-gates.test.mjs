import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { GIT_TEST_OPTIONS, installedProject, makeTempDir, runNode, runScript, writeFile } from "./helpers.mjs";

const git = (dir, ...args) => spawnSync("git", [...GIT_TEST_OPTIONS, ...args], { cwd: dir, encoding: "utf8" });

// Base has src/a.mjs, test/a.test.mjs and a test named with a quote; `change(dir)` edits the working tree on branch "feature".
function repoWith(change) {
  const dir = installedProject();
  writeFile(dir, "src/a.mjs", "export const add = (a, b) => a + b;\n");
  writeFile(dir, "test/a.test.mjs", "assert.equal(add(1, 2), 3);\n");
  writeFile(dir, 'test/we"ird.test.mjs', "assert.equal(add(2, 2), 4);\n");
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  git(dir, "checkout", "-q", "-b", "feature");
  change(dir);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change");
  return dir;
}

const deleteTest = (dir) => rmSync(path.join(dir, "test/a.test.mjs"));
const weakenTest = (dir) => writeFile(dir, "test/a.test.mjs", "assert.ok(add(1, 2));\n");
const addWorkflow = (dir) => writeFile(dir, ".github/workflows/extra.yml", "name: extra\n");

function event(body, labels = []) {
  const dir = makeTempDir();
  writeFile(dir, "event.json", JSON.stringify({ pull_request: { body, labels: labels.map((name) => ({ name })) } }));
  return path.join(dir, "event.json");
}
const assertRejected = (res) => {
  assert.match(res.stderr, /ERROR\s+test\/a\.test\.mjs/);
  assert.doesNotMatch(res.stdout, /approved/);
};
const gates = (dir, ...extra) => runScript(dir, "check-gates.mjs", ["--base", "main", ...extra]);

test("a clean diff passes", () => {
  const dir = repoWith((d) => writeFile(d, "src/b.mjs", "export const b = 1;\n"));
  const res = gates(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /sf check gates: OK/);
});

test("a mechanical finding fails at any tier, here low, and names the override", () => {
  const dir = repoWith(deleteTest);
  const res = gates(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /ERROR\s+test\/a\.test\.mjs:1: Test file test\/a\.test\.mjs was deleted/);
  assert.match(res.stderr, /gate-change-approved label and a "Gate change: <reason>" line/);
});

test("a deleted test whose name needs git quoting is still found", () => {
  const dir = repoWith((d) => rmSync(path.join(d, 'test/we"ird.test.mjs')));
  const res = gates(dir);
  assert.equal(res.status, 1, res.output);
  assert.match(res.stderr, /test\/we"ird\.test\.mjs:1: Test file/);
});

test("a heuristic finding warns outside the high tier and exits 0", () => {
  const dir = repoWith(weakenTest);
  const res = gates(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /WARN\s+test\/a\.test\.mjs:1: An assertion was removed or changed/);
  assert.match(res.stdout, /0 blocking, 1 advisory finding\(s\), tier low/);
});

test("the same heuristic finding fails in a high-tier change", () => {
  const dir = repoWith((d) => {
    weakenTest(d);
    addWorkflow(d);
  });
  const res = gates(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /ERROR\s+test\/a\.test\.mjs:1/);
});

test("the label plus a reason line approves the change", () => {
  const dir = repoWith(deleteTest);
  const res = gates(dir, "--event", event("## What\nx\nGate change: suite moved to e2e repo\n", ["gate-change-approved"]));
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /approved by the gate-change-approved label: suite moved to e2e repo/);
});

test("the label without a reason line does not approve", () => {
  const dir = repoWith(deleteTest);
  const res = gates(dir, "--event", event("## What\nx\n", ["gate-change-approved"]));
  assert.equal(res.status, 1);
  assertRejected(res);
});

test("a reason line without the label does not approve", () => {
  const dir = repoWith(deleteTest);
  const res = gates(dir, "--event", event("Gate change: because\n"));
  assert.equal(res.status, 1);
  assertRejected(res);
});

test("a branch cannot approve itself by editing the review config", () => {
  const dir = repoWith((d) => {
    deleteTest(d);
    writeFile(d, "harness.review.json", JSON.stringify({ tiers: { high: { globs: ["/nothing/"] } } }));
  });
  const res = gates(dir);
  assert.equal(res.status, 1);
  assertRejected(res);
});

test("an unreachable base exits 2", () => {
  const dir = repoWith(deleteTest);
  const res = runScript(dir, "check-gates.mjs", ["--base", "origin/nope"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /Fetch the base branch or pass --base/);
});

test("annotations print when running in GitHub Actions", () => {
  const dir = repoWith(deleteTest);
  const res = runNode(path.join(dir, "scripts", "check-gates.mjs"), { cwd: dir, args: ["--base", "main"], env: { GITHUB_ACTIONS: "true" } });
  assert.equal(res.status, 1);
  assert.match(res.stdout, /::error file=test\/a\.test\.mjs,line=1::Test file test\/a\.test\.mjs was deleted/);
});

test("warning annotations print for advisory findings in GitHub Actions", () => {
  const dir = repoWith(weakenTest);
  const res = runNode(path.join(dir, "scripts", "check-gates.mjs"), { cwd: dir, args: ["--base", "main"], env: { GITHUB_ACTIONS: "true" } });
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /::warning file=test\/a\.test\.mjs,line=1::/);
});

test("a heuristic finding in an approved change exits 0 and prints NOTE lines", () => {
  const dir = repoWith(weakenTest);
  const res = gates(dir, "--event", event("Gate change: relaxed on purpose\n", ["gate-change-approved"]));
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /NOTE\s+test\/a\.test\.mjs:1: An assertion was removed or changed/);
  assert.match(res.stdout, /approved by the gate-change-approved label: relaxed on purpose/);
});

test("an event path to a missing file means no approval", () => {
  const dir = repoWith(deleteTest);
  const res = gates(dir, "--event", path.join(dir, "missing-event.json"));
  assert.equal(res.status, 1, res.output);
  assertRejected(res);
});

test("a label plus a reason only inside a code fence does not approve", () => {
  const dir = repoWith(deleteTest);
  const res = gates(dir, "--event", event("```\nGate change: hidden in a fence\n```\n", ["gate-change-approved"]));
  assert.equal(res.status, 1);
  assertRejected(res);
});

const actionsGates = (dir) => runNode(path.join(dir, "scripts", "check-gates.mjs"), { cwd: dir, args: ["--base", "main"], env: { GITHUB_ACTIONS: "true" } });

function repoWithTestNamed(name) {
  const dir = installedProject();
  try {
    writeFile(dir, name, "assert.equal(1, 1);\n");
  } catch {
    return null;
  }
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  git(dir, "checkout", "-q", "-b", "feature");
  rmSync(path.join(dir, name));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change");
  return dir;
}

test("a file name with a newline cannot inject a workflow command", (t) => {
  const dir = repoWithTestNamed("test/a\n::error::pwned.test.mjs");
  if (!dir) return t.skip("the OS refuses this file name");
  const res = actionsGates(dir);
  assert.equal(res.status, 1, res.output);
  const commandLines = res.output.split("\n").filter((line) => line.startsWith("::"));
  assert.equal(commandLines.length, 1, res.output);
  assert.match(commandLines[0], /^::error file=test\/a%0A%3A%3Aerror%3A%3Apwned\.test\.mjs,line=1::/);
});

test("a file name with a comma and colon is escaped in the annotation property", (t) => {
  const dir = repoWithTestNamed("test/x,y:z.test.mjs");
  if (!dir) return t.skip("the OS refuses this file name");
  const res = actionsGates(dir);
  assert.match(res.stdout, /^::error file=test\/x%2Cy%3Az\.test\.mjs,line=1::/m);
});
