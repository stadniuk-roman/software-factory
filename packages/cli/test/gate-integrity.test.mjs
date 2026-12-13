import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { findBarLowering } from "../lib/gates.mjs";

const PACKAGES_ROOT = path.join(import.meta.dirname, "..", "..");

const entry = (entryPath, status, added, removed = []) => ({
  path: entryPath,
  status,
  added: added.map((text, index) => ({ line: 1 + index, text })),
  removed: removed.map((text, index) => ({ line: 1 + index, text })),
});
const integrity = (entries) => findBarLowering(entries).filter((finding) => finding.rule === "gate-integrity");

// A PR runs its own workflows; every way it can change what harness-check means is a finding, however it is spelled.
test("a new workflow is a finding however its job is spelled", () => {
  for (const job of ["  harness-check:", "    harness-check:", "  'harness-check':", "jobs: {harness-check: {runs-on: x, steps: [{run: 'true'}]}}", "    name: harness-check # x", "    name: ${{ 'harness-check' }}", "    name: >-\n      harness-check"]) {
    const added = ["on: pull_request", "jobs:", ...job.split("\\n")];
    assert.equal(integrity([entry(".github/workflows/shadow.yml", "added", added)]).length, 1, job);
  }
});

test("a workflow-level shell, fewer needs or an aggregator skipped on PRs is a finding", () => {
  for (const [removed, added] of [
    [[], ["defaults:", "  run:", "    shell: true {0}"]],
    [["    needs: [static, api-tests, e2e-groups, e2e]"], ["    needs: [static]"]],
    [["    if: always()"], ["    if: github.event_name == 'push'"]],
  ]) {
    assert.equal(integrity([entry(".github/workflows/docs-check.yml", "modified", added, removed)]).length, 1, added.join(" "));
  }
});

test("a deleted or symlinked workflow and a changed setup action are findings", () => {
  assert.equal(integrity([entry(".github/workflows/docs-check.yml", "deleted", [], ["name: harness-check"])]).length, 1);
  assert.equal(integrity([entry(".github/workflows/link.yml", "added", ["../../trusted/.github/workflows/docs-check.yml"])]).length, 1);
  assert.equal(integrity([entry(".github/actions/setup/action.yml", "modified", ["      run: true"], ["      run: pnpm install --frozen-lockfile"])]).length, 1);
});

test("a comment-only change to a workflow, or a change elsewhere, is not a finding", () => {
  assert.deepEqual(integrity([entry(".github/workflows/docs-check.yml", "modified", ["    # why this job exists", ""], ["    # old note"])]), []);
  assert.deepEqual(integrity([entry("docs/TESTING.md", "modified", ["a"], ["b"])]), []);
});

const testingEntry = (removed, added) => ({
  path: "docs/TESTING.md",
  status: "modified",
  removed: removed.map((text, index) => ({ line: 10 + index, text })),
  added: added.map((text, index) => ({ line: 10 + index, text })),
});

test("renaming a commands-table row so a CI skip hits another row is a finding", () => {
  const entry = testingEntry(["| Type check | `pnpm typecheck` |"], ["| Unit tests | `pnpm typecheck` |"]);
  assert.ok(findBarLowering([entry]).some((finding) => finding.rule === "testing-row-changed"));
});

test("narrowing a command is a finding; adding a row or moving one unchanged is not", () => {
  const narrowed = testingEntry(["| Lint | `pnpm lint` |"], ["| Lint | `eslint apps/web/src/x.ts` |"]);
  assert.ok(findBarLowering([narrowed]).some((finding) => finding.rule === "testing-row-changed"));
  const added = testingEntry([], ["| New check | `node scripts/check-new.mjs` |"]);
  assert.deepEqual(findBarLowering([added]).filter((finding) => finding.rule === "testing-row-changed"), []);
  const moved = testingEntry(["| Lint | `pnpm lint` |"], ["| Lint |  `pnpm lint`  |"]);
  assert.deepEqual(findBarLowering([moved]).filter((finding) => finding.rule === "testing-row-changed"), []);
});

test("verify refuses a commands table that names a scope twice", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "verify-scopes-"));
  try {
    mkdirSync(path.join(dir, "docs"));
    writeFileSync(path.join(dir, "docs/TESTING.md"), "| Scope | Command |\n|---|---|\n| Unit tests | `true` |\n| Unit tests | `true` |\n");
    const result = spawnSync(process.execPath, [path.join(PACKAGES_ROOT, "cli/commands/verify.mjs")], { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /names a scope twice \(Unit tests\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
