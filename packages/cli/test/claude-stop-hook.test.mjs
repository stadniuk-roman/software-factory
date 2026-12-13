import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { GIT_TEST_OPTIONS, installedProject, runNode, writeFile } from "./helpers.mjs";

const runHook = (dir, input) =>
  runNode(path.join(dir, "scripts/claude-stop-hook.mjs"), {
    cwd: dir,
    input: JSON.stringify(input),
    env: { CLAUDE_PROJECT_DIR: dir },
  });

test("clean docs let the agent stop", () => {
  const dir = installedProject();
  assert.equal(runHook(dir, { stop_hook_active: false }).status, 0);
});

test("broken docs block the stop with exit 2 and the report on stderr", () => {
  const dir = installedProject();
  writeFile(dir, "docs/references/orphan.md", "# Orphan\n");
  const res = runHook(dir, { stop_hook_active: false });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /Harness docs check failed[\s\S]*Orphaned doc: docs\/references\/orphan\.md/);
});

test("a second stop attempt is let through to avoid loops", () => {
  const dir = installedProject();
  writeFile(dir, "docs/references/orphan.md", "# Orphan\n");
  assert.equal(runHook(dir, { stop_hook_active: true }).status, 0);
});

test("falls back to the cwd from hook input when CLAUDE_PROJECT_DIR is unset", () => {
  const dir = installedProject();
  writeFile(dir, "docs/references/orphan.md", "# Orphan\n");
  const res = runNode(path.join(dir, "scripts/claude-stop-hook.mjs"), {
    cwd: "/",
    input: JSON.stringify({ cwd: dir }),
    env: { CLAUDE_PROJECT_DIR: "" },
  });
  assert.equal(res.status, 2);
});

function commitAll(dir) {
  spawnSync("git", ["add", "-A"], { cwd: dir });
  spawnSync("git", [...GIT_TEST_OPTIONS, "commit", "-q", "-m", "c"], { cwd: dir });
}

test("in a git repo, broken docs committed before the session do not block", () => {
  const dir = installedProject();
  spawnSync("git", ["init", "-q"], { cwd: dir });
  writeFile(dir, "docs/references/orphan.md", "# Orphan\n");
  commitAll(dir);
  assert.equal(runHook(dir, { stop_hook_active: false }).status, 0);
});

test("in a git repo, uncommitted doc changes are checked", () => {
  const dir = installedProject();
  spawnSync("git", ["init", "-q"], { cwd: dir });
  commitAll(dir);
  writeFile(dir, "docs/references/orphan.md", "# Orphan\n");
  const res = runHook(dir, { stop_hook_active: false });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /Orphaned doc: docs\/references\/orphan\.md/);
});

test("in a git repo, code-only changes skip the docs check", () => {
  const dir = installedProject();
  spawnSync("git", ["init", "-q"], { cwd: dir });
  writeFile(dir, "docs/references/orphan.md", "# Orphan\n");
  commitAll(dir);
  writeFile(dir, "src/index.ts", "export {};\n");
  assert.equal(runHook(dir, { stop_hook_active: false }).status, 0);
});
