import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync } from "node:fs";
import path from "node:path";
import { GIT_TEST_OPTIONS, installedProject, makeTempDir, runNode, writeFile } from "./helpers.mjs";

const git = (dir, ...args) =>
  spawnSync("git", [...GIT_TEST_OPTIONS, ...args], { cwd: dir, encoding: "utf8" });

const gitWithEnv = (dir, env, ...args) =>
  spawnSync("git", [...GIT_TEST_OPTIONS, ...args], { cwd: dir, encoding: "utf8", env });

const envWith = (overrides) => {
  const env = { ...process.env, ...overrides };
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
  return env;
};

const HOOK_ARGUMENTS = { "pre-commit": "", "pre-push": ' "$@"', "commit-msg": ' "$1"' };

// The stubs `sf init --git-hooks` writes, pointed at this checkout's sf.
function installHooks(dir) {
  const hooksDir = path.resolve(dir, git(dir, "rev-parse", "--git-path", "hooks").stdout.trim());
  for (const [hook, forwarded] of Object.entries(HOOK_ARGUMENTS)) {
    const stub = path.join(hooksDir, hook);
    writeFile(hooksDir, hook, `#!/bin/sh\ncd "$(git rev-parse --show-toplevel)" && exec node "$SF_BIN" git-hooks ${hook}${forwarded}\n`);
    chmodSync(stub, 0o755);
  }
}

// Project with the git hooks installed, an initial commit on main and a bare remote.
function hookedProject({ initArgs = [] } = {}) {
  const dir = installedProject();
  git(dir, "init", "-q", "-b", "main");
  for (const configArgs of initArgs) git(dir, "config", ...configArgs);
  installHooks(dir);
  const remote = makeTempDir();
  git(remote, "init", "-q", "--bare");
  git(dir, "remote", "add", "origin", remote);
  git(dir, "add", "-A");
  const commit = git(dir, "commit", "-q", "-m", "init");
  assert.equal(commit.status, 0, commit.stderr);
  return { dir, remote };
}

test("pre-commit blocks a staged secret", () => {
  const { dir } = hookedProject();
  writeFile(dir, "src/config.js", `export const token = "${"ghp_" + "A".repeat(36)}";\n`);
  git(dir, "add", "-A");
  const res = git(dir, "commit", "-q", "-m", "leak");
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /src\/config\.js:1: looks like a GitHub token/);
});

test("pre-commit runs check-docs", () => {
  const { dir } = hookedProject();
  writeFile(dir, "docs/references/orphan.md", "# Orphan\n");
  git(dir, "add", "-A");
  const res = git(dir, "commit", "-q", "-m", "orphan");
  assert.notEqual(res.status, 0);
  assert.match(res.stderr + res.stdout, /Orphaned doc: docs\/references\/orphan\.md/);
});

test("pre-commit passes a clean change", () => {
  const { dir } = hookedProject();
  writeFile(dir, "src/index.js", "export const answer = 42;\n");
  git(dir, "add", "-A");
  const res = git(dir, "commit", "-q", "-m", "clean");
  assert.equal(res.status, 0, res.stderr + res.stdout);
});

test("pre-push blocks pushes to a protected branch and allows feature branches", () => {
  const { dir } = hookedProject();
  const toMain = git(dir, "push", "-q", "origin", "main");
  assert.notEqual(toMain.status, 0);
  assert.match(toMain.stderr, /protected branch "main"/);
  git(dir, "checkout", "-q", "-b", "feature");
  assert.equal(git(dir, "push", "-q", "origin", "feature").status, 0);
});

test("pre-push blocks deleting a protected branch", () => {
  const { dir } = hookedProject();
  assert.equal(git(dir, "push", "-q", "--no-verify", "origin", "main").status, 0);
  const res = git(dir, "push", "-q", "origin", ":main");
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /delete protected branch "main"/);
  assert.equal(git(dir, "ls-remote", "--exit-code", "origin", "refs/heads/main").status, 0);
});

test("pre-push compares branch names case-sensitively", () => {
  const { dir } = hookedProject();
  assert.equal(git(dir, "push", "-q", "origin", "main:Main").status, 0);
});

test("pre-push ignores tag pushes", () => {
  const { dir } = hookedProject();
  git(dir, "tag", "v1.0.0");
  const res = git(dir, "push", "-q", "origin", "v1.0.0");
  assert.equal(res.status, 0, res.stderr);
});

test("pre-push allows a fast-forward push to a feature branch", () => {
  const { dir } = hookedProject();
  git(dir, "checkout", "-q", "-b", "feature");
  assert.equal(git(dir, "push", "-q", "origin", "feature").status, 0);
  writeFile(dir, "src/index.js", "export const answer = 42;\n");
  git(dir, "add", "-A");
  assert.equal(git(dir, "commit", "-q", "-m", "next").status, 0);
  const res = git(dir, "push", "-q", "origin", "feature");
  assert.equal(res.status, 0, res.stderr);
});

test("pre-push blocks a force push that rewrites remote history", () => {
  const { dir } = hookedProject();
  git(dir, "checkout", "-q", "-b", "feature");
  assert.equal(git(dir, "push", "-q", "origin", "feature").status, 0);
  git(dir, "commit", "-q", "--amend", "-m", "rewritten");
  const res = git(dir, "push", "-q", "--force", "origin", "feature");
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /rewrites remote history/);
  assert.match(res.stderr, /feature/);
});

test("pre-push blocks a force push over remote commits that were never fetched", () => {
  const { dir, remote } = hookedProject();
  git(dir, "checkout", "-q", "-b", "feature");
  assert.equal(git(dir, "push", "-q", "origin", "feature").status, 0);
  const otherClone = path.join(makeTempDir(), "other");
  assert.equal(git(path.dirname(otherClone), "clone", "-q", "-b", "feature", remote, otherClone).status, 0);
  writeFile(otherClone, "src/other.js", "export const other = 1;\n");
  git(otherClone, "add", "-A");
  assert.equal(git(otherClone, "commit", "-q", "--no-verify", "-m", "remote work").status, 0);
  assert.equal(git(otherClone, "push", "-q", "--no-verify", "origin", "feature").status, 0);
  const res = git(dir, "push", "-q", "--force", "origin", "feature");
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /git fetch/);
});

test("pre-push follows protectedBranches in harness.guard.json", () => {
  const { dir } = hookedProject();
  writeFile(dir, "harness.guard.json", JSON.stringify({ protectedBranches: ["release"] }));
  assert.equal(git(dir, "push", "-q", "origin", "main").status, 0);
});

test("hooks installed under core.hooksPath run", () => {
  const { dir } = hookedProject({ initArgs: [["core.hooksPath", ".githooks"]] });
  const res = git(dir, "push", "-q", "origin", "main");
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /protected branch "main"/);
});

test("hooks run from a linked worktree", () => {
  const { dir } = hookedProject();
  const worktree = path.join(makeTempDir(), "wt");
  assert.equal(git(dir, "worktree", "add", "-q", "-b", "wt-branch", worktree).status, 0);
  writeFile(worktree, "src/config.js", `export const token = "${"ghp_" + "A".repeat(36)}";\n`);
  git(worktree, "add", "-A");
  const commit = git(path.join(worktree, "src"), "commit", "-q", "-m", "leak");
  assert.notEqual(commit.status, 0);
  assert.match(commit.stderr, /src\/config\.js:1: looks like a GitHub token/);
  const push = git(path.join(worktree, "src"), "push", "-q", "origin", "HEAD:main");
  assert.notEqual(push.status, 0);
  assert.match(push.stderr, /protected branch "main"/);
});

const lastMessage = (dir) => git(dir, "log", "-1", "--format=%B").stdout;

const AI_TOOL_ENVIRONMENTS = [
  ["SF_AI_TOOL is set", { SF_AI_TOOL: "tool-a", HARNESS_AI_TOOL: undefined }],
  ["only the old HARNESS_AI_TOOL is set", { SF_AI_TOOL: undefined, HARNESS_AI_TOOL: "tool-a" }],
  ["SF_AI_TOOL and the old name disagree", { SF_AI_TOOL: "tool-a", HARNESS_AI_TOOL: "tool-old" }],
];
const NO_AI_TOOL = { SF_AI_TOOL: undefined, HARNESS_AI_TOOL: undefined };

for (const [situation, environment] of AI_TOOL_ENVIRONMENTS) {
  test(`commit-msg appends the AI-Assisted trailer when ${situation}`, () => {
    const { dir } = hookedProject();
    const res = gitWithEnv(dir, envWith(environment), "commit", "-q", "--allow-empty", "-m", "feat: x");
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(lastMessage(dir).match(/AI-Assisted: .*/g), ["AI-Assisted: tool-a"]);
  });
}

test("commit-msg leaves a message that already has the trailer alone", () => {
  const { dir } = hookedProject();
  const res = gitWithEnv(
    dir,
    envWith({ SF_AI_TOOL: "tool-a" }),
    "commit", "-q", "--allow-empty", "-m", "feat: x\n\nAI-Assisted: tool-b"
  );
  assert.equal(res.status, 0, res.stderr);
  const message = lastMessage(dir);
  assert.match(message, /AI-Assisted: tool-b/);
  assert.doesNotMatch(message, /tool-a/);
});

test("commit-msg does nothing without an AI tool variable", () => {
  const { dir } = hookedProject();
  const res = gitWithEnv(dir, envWith(NO_AI_TOOL), "commit", "-q", "--allow-empty", "-m", "feat: x");
  assert.equal(res.status, 0, res.stderr);
  assert.equal(lastMessage(dir).trim(), "feat: x");
});

test("commit-msg without a message file prints usage and exits 2", () => {
  const { dir } = hookedProject();
  const res = runNode(path.join(dir, "scripts/git-hooks.mjs"), { cwd: dir, args: ["commit-msg"] });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /usage: .*commit-msg <message file>/);
  assert.doesNotMatch(res.stderr, /at |ENOENT|TypeError/);
});

test("commit-msg rejects an empty AI-Assisted line with a fix", () => {
  const { dir } = hookedProject();
  const res = gitWithEnv(
    dir,
    envWith(NO_AI_TOOL),
    "commit", "-q", "--allow-empty", "-m", "feat: x\n\nAI-Assisted:"
  );
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /names no tool\. Write AI-Assisted: <tool>, or delete the line/);
});
