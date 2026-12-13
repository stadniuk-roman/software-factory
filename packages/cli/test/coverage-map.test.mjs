import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const PACKAGES_ROOT = path.join(import.meta.dirname, "..", "..");
const PORTED = [
  "policy", "shell", "secrets", "gates", "diff", "markdown", "paths", "ownership", "review", "metrics", "cli",
  "agent-metrics", "check-docs", "check-drift", "check-gates", "check-intake", "check-risk", "check-specs", "claude-pretool-hook",
  "claude-stop-hook", "git-hooks", "scan-secrets", "verify",
];

const testFile = (name) => path.join(PACKAGES_ROOT, "cli", "test", `${name}.test.mjs`);

test("7-2-harness-starter-tests:AC-1 the ported test files of the kept commands are here", () => {
  const files = PORTED.map(testFile);
  assert.equal(files.length, 23);
  assert.deepEqual(files.filter((file) => !existsSync(file)), []);
});

test("7-2-harness-starter-tests:AC-3 each guard module has a test file importing it", () => {
  for (const guard of ["policy", "shell", "secrets"]) {
    assert.match(readFileSync(testFile(guard), "utf8"), new RegExp(`from "\\.\\./lib/${guard}\\.mjs"`), guard);
  }
});
