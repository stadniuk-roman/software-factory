import { test } from "node:test";
import assert from "node:assert/strict";
import { findSecrets, scanDiff, ALLOW_MARKER } from "../lib/secrets.mjs";

// Built by concatenation so this file never contains a literal credential.
const FAKE_SECRETS = {
  "GitHub token": "ghp_" + "A".repeat(36),
  "GitHub fine-grained token": "github_pat_" + "B".repeat(40),
  "Anthropic API key": "sk-ant-" + "c".repeat(30),
  "OpenAI API key": "sk-proj-" + "Ab1_-cD2".repeat(5) + "T3Blbk" + "FJ" + "Ab1_-cD2".repeat(5),
  "AWS access key id": "AKIA" + "ABCDEFGHIJKLMNOP",
  "Slack token": "xoxb-" + "1".repeat(12),
  "Stripe live key": "sk_live_" + "e".repeat(24),
  "Google API key": "AIza" + "F".repeat(35),
  "private key": "-----BEGIN RSA " + "PRIVATE KEY-----",
};

for (const [kind, value] of Object.entries(FAKE_SECRETS)) {
  test(`findSecrets recognizes a ${kind}`, () => {
    assert.deepEqual(findSecrets(`const value = "${value}";`), [kind]);
  });
}

test("findSecrets ignores ordinary code and short look-alikes", () => {
  assert.deepEqual(findSecrets('const sk = "sk-test"; const id = "AKIA123";'), []);
});

test("findSecrets recognizes PGP private key blocks, Slack app tokens and Google keys ending in a dash", () => {
  assert.deepEqual(findSecrets("-----BEGIN PGP " + "PRIVATE KEY BLOCK-----"), ["private key"]);
  assert.deepEqual(findSecrets("xapp-" + "1-A0123456789"), ["Slack token"]);
  assert.deepEqual(findSecrets(`"AIza${"F".repeat(34)}-"`), ["Google API key"]);
});

test("findSecrets does not flag test-mode keys or hex strings that merely start with sk-", () => {
  assert.deepEqual(findSecrets("sk_test_" + "e".repeat(24)), []);
  assert.deepEqual(findSecrets(`class="sk-${"a".repeat(32)}"`), []);
});

test("findSecrets ignores whitespace-only and padded literal values", () => {
  assert.deepEqual(findSecrets("a           b", ["          "]), []);
  assert.deepEqual(findSecrets("token=hunter2hunter2", ["  hunter2hunter2 "]), ["configured secret value"]);
});

test("findSecrets reports configured literal values of 8+ characters only", () => {
  assert.deepEqual(findSecrets("token=hunter2hunter2", ["hunter2hunter2"]), ["configured secret value"]);
  assert.deepEqual(findSecrets("short=abc", ["abc"]), []);
});

const diffOf = (file, addedLines, start = 1) =>
  [
    `diff --git a/${file} b/${file}`,
    "index 0000000..1111111 100644",
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -0,0 +${start},${addedLines.length} @@`,
    ...addedLines.map((line) => `+${line}`),
  ].join("\n");

test("scanDiff reports file, new line number and kind of each added secret", () => {
  const diff = diffOf("src/config.js", ["const a = 1;", `const token = "${FAKE_SECRETS["GitHub token"]}";`], 10);
  assert.deepEqual(scanDiff(diff), [{ file: "src/config.js", line: 11, kind: "GitHub token" }]);
});

test("scanDiff ignores removed lines and lines with the allow marker", () => {
  const token = FAKE_SECRETS["GitHub token"];
  const diff = [
    diffOf("a.js", [`const fake = "${token}"; // ${ALLOW_MARKER}`]),
    "diff --git a/b.js b/b.js",
    "--- a/b.js",
    "+++ b/b.js",
    "@@ -3 +2,0 @@",
    `-const old = "${token}";`,
  ].join("\n");
  assert.deepEqual(scanDiff(diff), []);
});

test("scanDiff reports a path with spaces without the tab git appends", () => {
  const diff = diffOf("my file.js", [`x = "${FAKE_SECRETS["GitHub token"]}"`]).replace("+++ b/my file.js", "+++ b/my file.js\t");
  assert.deepEqual(scanDiff(diff), [{ file: "my file.js", line: 1, kind: "GitHub token" }]);
});

test("scanDiff numbers lines across hunks, context lines and no-newline markers", () => {
  const token = FAKE_SECRETS["GitHub token"];
  const diff = [
    "diff --git a/a.js b/a.js",
    "--- a/a.js",
    "+++ b/a.js",
    "@@ -1,2 +1,3 @@",
    " keep",
    "+added",
    " keep",
    "@@ -10 +11,2 @@",
    "-old",
    "\\ No newline at end of file",
    "+new",
    `+leak = "${token}"`,
  ].join("\n");
  assert.deepEqual(scanDiff(diff), [{ file: "a.js", line: 12, kind: "GitHub token" }]);
});

test("scanDiff does not mistake an added '++' line for a file header", () => {
  const diff = diffOf("notes.md", [`++ ${FAKE_SECRETS["Slack token"]}`]);
  assert.deepEqual(scanDiff(diff), [{ file: "notes.md", line: 1, kind: "Slack token" }]);
});
