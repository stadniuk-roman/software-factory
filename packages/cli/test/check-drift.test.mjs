import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { GIT_TEST_OPTIONS, installedProject, runNode, writeFile, readFile } from "./helpers.mjs";

function git(dir, ...args) {
  const res = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")}: ${res.stderr}`);
  return res.stdout;
}

// Project on branch "feature", forked from "main" with billing already in place.
function repoWithBillingDomain(domainExtras = {}) {
  const dir = installedProject();
  writeFile(
    dir,
    "arch.config.json",
    JSON.stringify({ layers: ["service"], domains: [{ name: "billing", path: "src/billing", ...domainExtras }] })
  );
  writeFile(dir, "src/billing/service/charge.ts", "export const charge = 1;\n");
  git(dir, "init", "-q", "-b", "main");
  git(dir, ...GIT_TEST_OPTIONS, "add", "-A");
  git(dir, ...GIT_TEST_OPTIONS, "commit", "-q", "-m", "base");
  git(dir, "checkout", "-q", "-b", "feature");
  return dir;
}

function commit(dir) {
  git(dir, "add", "-A");
  git(dir, ...GIT_TEST_OPTIONS, "commit", "-q", "-m", "change");
}

const checkDrift = (dir, env = {}) =>
  runNode(path.join(dir, "scripts/check-drift.mjs"), { cwd: dir, args: ["--base", "main"], env: { GITHUB_ACTIONS: "", ...env } });

test("editing an existing domain file does not warn", () => {
  const dir = repoWithBillingDomain();
  writeFile(dir, "src/billing/service/charge.ts", "export const charge = 2;\n");
  commit(dir);
  const res = checkDrift(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /sf check drift: 0 warning\(s\) against main/);
});

test("adding a domain file without touching docs warns", () => {
  const dir = repoWithBillingDomain();
  writeFile(dir, "src/billing/service/refund.ts", "export const refund = 1;\n");
  commit(dir);
  const res = checkDrift(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /domain "billing" gained, lost or renamed 1 file\(s\) \(A src\/billing\/service\/refund\.ts\)/);
});

test("deleting and renaming domain files warns", () => {
  const dir = repoWithBillingDomain();
  writeFile(dir, "src/billing/service/other.ts", "export const other = 'long enough content to detect a rename';\n");
  commit(dir);
  git(dir, "checkout", "-q", "main");
  git(dir, "merge", "-q", "feature");
  git(dir, "checkout", "-q", "feature");
  git(dir, "mv", "src/billing/service/other.ts", "src/billing/service/renamed.ts");
  rmSync(path.join(dir, "src/billing/service/charge.ts"));
  commit(dir);
  const res = checkDrift(dir);
  assert.match(res.stderr, /2 file\(s\) \(.*D src\/billing\/service\/charge\.ts.*R src\/billing\/service\/renamed\.ts/);
});

test("changing ARCHITECTURE.md alongside satisfies the check", () => {
  const dir = repoWithBillingDomain();
  writeFile(dir, "src/billing/service/refund.ts", "export const refund = 1;\n");
  writeFile(dir, "ARCHITECTURE.md", readFile(dir, "ARCHITECTURE.md") + "\nRefunds live in billing.\n");
  commit(dir);
  assert.match(checkDrift(dir).stdout, /0 warning\(s\)/);
});

test("changing a doc listed on the domain satisfies the check", () => {
  const dir = repoWithBillingDomain({ docs: ["docs/design-docs/billing.md"] });
  writeFile(dir, "src/billing/service/refund.ts", "export const refund = 1;\n");
  writeFile(dir, "docs/design-docs/billing.md", "# Billing\n");
  commit(dir);
  assert.match(checkDrift(dir).stdout, /0 warning\(s\)/);
});

test("arch.config.json changing without ARCHITECTURE.md warns", () => {
  const dir = repoWithBillingDomain();
  writeFile(dir, "arch.config.json", JSON.stringify({ layers: ["service", "ui"], domains: [] }));
  commit(dir);
  assert.match(checkDrift(dir).stderr, /arch\.config\.json changed but ARCHITECTURE\.md did not/);
});

test("in GitHub Actions, warnings are PR annotations", () => {
  const dir = repoWithBillingDomain();
  writeFile(dir, "src/billing/service/refund.ts", "export const refund = 1;\n");
  commit(dir);
  const res = checkDrift(dir, { GITHUB_ACTIONS: "true" });
  assert.match(res.stdout, /^::warning file=ARCHITECTURE\.md::domain "billing"/m);
});

test("an unknown base ref is an environment error, exit 2", () => {
  const dir = repoWithBillingDomain();
  const res = runNode(path.join(dir, "scripts/check-drift.mjs"), { cwd: dir, args: ["--base", "nope"] });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /sf check drift: cannot diff against "nope"/);
});

test("invalid arch.config.json warns instead of failing", () => {
  const dir = repoWithBillingDomain();
  writeFile(dir, "arch.config.json", "{ nope");
  commit(dir);
  const res = checkDrift(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /arch\.config\.json is not valid JSON/);
});

test("domains without a path or a non-array domains value are ignored, not fatal", () => {
  for (const domains of [[{ name: "x" }, { name: "billing", path: "src/billing" }], { billing: "src/billing" }]) {
    const dir = repoWithBillingDomain();
    writeFile(dir, "arch.config.json", JSON.stringify({ domains }));
    writeFile(dir, "ARCHITECTURE.md", readFile(dir, "ARCHITECTURE.md") + "\nconfig changed\n");
    commit(dir);
    const res = checkDrift(dir);
    assert.equal(res.status, 0, res.output);
  }
});
