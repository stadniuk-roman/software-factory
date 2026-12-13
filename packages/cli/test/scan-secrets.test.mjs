import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { GIT_TEST_OPTIONS, installedProject, runScript, writeFile } from "./helpers.mjs";

const TOKEN = "ghp_" + "A".repeat(36);
const git = (dir, ...args) => spawnSync("git", [...GIT_TEST_OPTIONS, ...args], { cwd: dir, encoding: "utf8" });

function repoWithBaseCommit() {
  const dir = installedProject();
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  return dir;
}

test("--staged fails on a staged secret, naming file and line but not the value", () => {
  const dir = repoWithBaseCommit();
  writeFile(dir, "src/config.js", `const a = 1;\nconst token = "${TOKEN}";\n`);
  git(dir, "add", "src/config.js");
  const res = runScript(dir, "scan-secrets.mjs", ["--staged"]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /src\/config\.js:2: looks like a GitHub token/);
  assert.match(res.stderr, /rotate any real credential/);
  assert.ok(!res.output.includes(TOKEN), "never print the secret");
});

test("--staged passes clean changes and allow-marked fixtures", () => {
  const dir = repoWithBaseCommit();
  writeFile(dir, "test/fixture.js", `const fake = "${TOKEN}"; // harness:allow-secret\n`);
  git(dir, "add", "-A");
  const res = runScript(dir, "scan-secrets.mjs", ["--staged"]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /sf scan-secrets: OK/);
});

test("--diff <base> scans commits added since base", () => {
  const dir = repoWithBaseCommit();
  git(dir, "checkout", "-q", "-b", "feature");
  writeFile(dir, "notes.md", `key: ${TOKEN}\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "leak");
  const res = runScript(dir, "scan-secrets.mjs", ["--diff", "main"]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /notes\.md:1: looks like a GitHub token/);
});

test("usage errors exit 2", () => {
  const dir = repoWithBaseCommit();
  assert.equal(runScript(dir, "scan-secrets.mjs").status, 2);
  assert.equal(runScript(dir, "scan-secrets.mjs", ["--diff", "--staged"]).status, 2);
});
