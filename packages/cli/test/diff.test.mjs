import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { parseUnifiedDiff, readDiff, changedPaths } from "../lib/diff.mjs";
import { GIT_TEST_OPTIONS, makeTempDir } from "./helpers/harness.mjs";

const DIFF = [
  "diff --git a/src/a.js b/src/a.js",
  "index 111..222 100644",
  "--- a/src/a.js",
  "+++ b/src/a.js",
  "@@ -2,1 +2,2 @@",
  "-const a = 1;",
  "+const a = 2;",
  "+const b = 3;",
  "diff --git a/old.txt b/old.txt",
  "deleted file mode 100644",
  "index 111..000",
  "--- a/old.txt",
  "+++ /dev/null",
  "@@ -1,1 +0,0 @@",
  "-gone",
  "diff --git a/new file.txt b/new file.txt",
  "new file mode 100644",
  "index 000..111",
  "--- /dev/null",
  "+++ b/new file.txt\t",
  "@@ -0,0 +1 @@",
  "+hello",
  "",
].join("\n");

test("parseUnifiedDiff returns one entry per file with line numbers", () => {
  const files = parseUnifiedDiff(DIFF);
  assert.deepEqual(files.map((f) => [f.path, f.status]), [
    ["src/a.js", "modified"],
    ["old.txt", "deleted"],
    ["new file.txt", "added"],
  ]);
  assert.deepEqual(files[0].removed, [{ line: 2, text: "const a = 1;" }]);
  assert.deepEqual(files[0].added, [
    { line: 2, text: "const a = 2;" },
    { line: 3, text: "const b = 3;" },
  ]);
  assert.deepEqual(files[1].removed, [{ line: 1, text: "gone" }]);
  assert.deepEqual(files[2].added, [{ line: 1, text: "hello" }]);
});

test("an added line that looks like a file header is content, not a header", () => {
  const diff = ["diff --git a/x.md b/x.md", "--- a/x.md", "+++ b/x.md", "@@ -1,0 +1,1 @@", "+++ not a header", ""].join("\n");
  assert.deepEqual(parseUnifiedDiff(diff)[0].added, [{ line: 1, text: "++ not a header" }]);
});

test("quoted header paths are decoded", () => {
  const quoted = [
    'diff --git "a/test/we\\"ird\\tname.test.js" "b/test/we\\"ird\\tname.test.js"',
    "deleted file mode 100644",
    'diff --git "a/caf\\303\\251.js" "b/caf\\303\\251.js"',
    "new file mode 100644",
    "",
  ].join("\n");
  assert.deepEqual(parseUnifiedDiff(quoted).map((f) => [f.path, f.status]), [
    ['test/we"ird\tname.test.js', "deleted"],
    ["café.js", "added"],
  ]);
});

test("a binary file has a path and no lines", () => {
  const diff = ["diff --git a/img.png b/img.png", "index 1..2 100644", "Binary files a/img.png and b/img.png differ", ""].join("\n");
  assert.deepEqual(parseUnifiedDiff(diff), [{ path: "img.png", status: "modified", added: [], removed: [] }]);
});

test("an empty diff has no files", () => {
  assert.deepEqual(parseUnifiedDiff(""), []);
});

test("a no-newline marker does not shift numbering", () => {
  const diff = ["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -1,1 +1,2 @@", "-a", "\\ No newline at end of file", "+a", "+b", ""].join("\n");
  assert.deepEqual(parseUnifiedDiff(diff)[0].added, [{ line: 1, text: "a" }, { line: 2, text: "b" }]);
});

test("a plain header path may contain ' b/'", () => {
  const diff = ["diff --git a/x b/y b/x b/y", "new file mode 100644", ""].join("\n");
  assert.equal(parseUnifiedDiff(diff)[0].path, "x b/y");
});

test("a 4-byte UTF-8 octal escape in a quoted header is decoded", () => {
  const diff = ['diff --git "a/\\360\\237\\230\\200.js" "b/\\360\\237\\230\\200.js"', "new file mode 100644", ""].join("\n");
  assert.equal(parseUnifiedDiff(diff)[0].path, "\u{1F600}.js");
});

test("a mode-only change is modified with no lines", () => {
  const diff = ["diff --git a/run.sh b/run.sh", "old mode 100644", "new mode 100755", ""].join("\n");
  assert.deepEqual(parseUnifiedDiff(diff), [{ path: "run.sh", status: "modified", added: [], removed: [] }]);
});

test("a path with U+2028 is kept", () => {
  const name = "test/a b.test.js";
  const diff = [`diff --git a/${name} b/${name}`, "deleted file mode 100644", ""].join("\n");
  assert.deepEqual(parseUnifiedDiff(diff).map((f) => [f.path, f.status]), [[name, "deleted"]]);
});

test("context lines keep numbering correct", () => {
  const diff = ["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -1,3 +1,3 @@", " keep", "-old", "+new", " keep2", "+tail", ""].join("\n");
  const [file] = parseUnifiedDiff(diff);
  assert.deepEqual(file.removed, [{ line: 2, text: "old" }]);
  assert.deepEqual(file.added, [{ line: 2, text: "new" }, { line: 4, text: "tail" }]);
});

test("an unmatched header throws", () => {
  assert.throws(() => parseUnifiedDiff("diff --git something odd\n"), /cannot parse the diff header/);
});

function gitRepo() {
  const dir = makeTempDir();
  const git = (...args) => spawnSync("git", [...GIT_TEST_OPTIONS, ...args], { cwd: dir, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  writeFileSync(path.join(dir, "base.txt"), "base\n");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  return { dir, git };
}

function inDir(dir, fn) {
  const previous = process.cwd();
  process.chdir(dir);
  try {
    return fn();
  } finally {
    process.chdir(previous);
  }
}

test("readDiff reports an unreachable base and rejects option-like bases", () => {
  const { dir } = gitRepo();
  inDir(dir, () => {
    assert.throws(() => readDiff("no-such-branch"), /Fetch the base branch/);
    assert.throws(() => readDiff("--output=x"), /invalid base/);
  });
});

test("changedPaths returns names with a quote or a newline intact", (t) => {
  const { dir, git } = gitRepo();
  git("checkout", "-q", "-b", "feature");
  const names = ['we"ird.test.js', "line\nbreak.test.js"];
  const written = [];
  for (const name of names) {
    try {
      writeFileSync(path.join(dir, name), "x\n");
      written.push(name);
    } catch {
      t.diagnostic(`platform refused ${JSON.stringify(name)}`);
    }
  }
  git("add", "-A");
  git("commit", "-q", "-m", "files");
  assert.deepEqual(inDir(dir, () => changedPaths("main")).sort(), written.sort());
});
