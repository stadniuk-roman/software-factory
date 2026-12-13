import { test } from "node:test";
import assert from "node:assert/strict";
import { isTestFile } from "../lib/paths.mjs";

test("isTestFile recognizes test files of common ecosystems", () => {
  for (const file of ["a.test.js", "src/a.spec.ts", "pkg/a_test.go", "src/test_a.py", "src/test/java/FooTest.java", "e2e/login.js", "src/__tests__/a.js"]) {
    assert.ok(isTestFile(file), file);
  }
});

test("isTestFile rejects source files that only mention tests", () => {
  for (const file of ["src/a.js", "src/latest.js", "docs/testing.md", "scripts/contest.mjs", "src/inspect/a.js", "src/attest.js"]) {
    assert.ok(!isTestFile(file), file);
  }
});
