import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { chmodSync, existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { execFile, spawnSync } from "node:child_process";
import { evaluate, loadPolicy } from "../lib/policy.mjs";
import { GIT_TEST_OPTIONS, SF_BIN, installedProject, makeTempDir, readFile, runNode, sfWithPolicy, writeFile } from "./helpers.mjs";

const runHook = (dir, toolName, toolInput, rawInput, script = path.join(dir, "scripts/claude-pretool-hook.mjs")) =>
  runNode(script, {
    cwd: dir,
    input: rawInput ?? JSON.stringify({ tool_name: toolName, tool_input: toolInput, cwd: dir }),
    env: { CLAUDE_PROJECT_DIR: dir },
  });

const askOutput = (res) => {
  assert.equal(res.status, 0, res.output);
  const output = JSON.parse(res.stdout).hookSpecificOutput;
  assert.equal(output.hookEventName, "PreToolUse");
  assert.equal(output.permissionDecision, "ask");
  return output;
};

test("an allowed command passes silently", () => {
  const res = runHook(installedProject(), "Bash", { command: "ls -la" });
  assert.equal(res.status, 0, res.output);
  assert.equal(res.stdout, "");
});

test("a denied command exits 2 with the remediation on stderr", () => {
  const res = runHook(installedProject(), "Bash", { command: "git push origin main" });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /Blocked by harness guardrails:\nPushing to protected branch "main"/);
});

test("reading a sensitive file is denied for Read and Grep", () => {
  const dir = installedProject();
  assert.equal(runHook(dir, "Read", { file_path: path.join(dir, ".env") }).status, 2);
  assert.equal(runHook(dir, "Grep", { pattern: "KEY", path: path.join(dir, "secrets") }).status, 2);
  assert.equal(runHook(dir, "Grep", { pattern: "KEY", path: "secrets" }).status, 2);
  assert.equal(runHook(dir, "Read", { file_path: path.join(dir, ".env.example") }).status, 0);
  assert.equal(runHook(dir, "Grep", { pattern: "KEY", path: path.join(dir, "docs") }).status, 0);
});

test("a shell glob is judged by the files it matches in the cwd", () => {
  const dir = installedProject();
  writeFile(dir, "src/a.test.js", "");
  writeFile(dir, "src/b.js", "");
  assert.equal(runHook(dir, "Bash", { command: "cat src/*.test.*" }).status, 0);
  assert.equal(runHook(dir, "Bash", { command: "cat src/*" }).status, 0);
  writeFile(dir, "src/server.key", "");
  const res = runHook(dir, "Bash", { command: "cat src/*" });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /"src\/server\.key" matches sensitivePaths/);
});

test("writing a guardrail file asks the human", () => {
  const dir = installedProject();
  for (const [tool, input] of [
    ["Write", { file_path: path.join(dir, "harness.guard.json"), content: "{}" }],
    ["Edit", { file_path: path.join(dir, ".claude/settings.json"), old_string: "a", new_string: "b" }],
    ["MultiEdit", { file_path: path.join(dir, "scripts/lib/shell.mjs"), edits: [] }],
    ["NotebookEdit", { notebook_path: path.join(dir, ".github/workflows/x.ipynb"), new_source: "" }],
  ]) {
    assert.match(askOutput(runHook(dir, tool, input)).permissionDecisionReason, /guardrail file/);
  }
});

test("tools without a path or command pass", () => {
  const dir = installedProject();
  assert.equal(runHook(dir, "Glob", { pattern: "**/*.md" }).status, 0);
  assert.equal(runHook(dir, "WebFetch", { url: "https://example.com", prompt: "x" }).status, 0);
});

test("unreadable input blocks the call (fails closed)", () => {
  const dir = installedProject();
  for (const rawInput of ["not json", "", "null"]) {
    const res = runHook(dir, null, null, rawInput);
    assert.equal(res.status, 2, rawInput);
    assert.match(res.stderr, /could not read the hook input/);
  }
});

test("a bare git push on a protected branch is denied", () => {
  const dir = installedProject();
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  assert.equal(runHook(dir, "Bash", { command: "git push" }).status, 2);
  spawnSync("git", ["checkout", "-q", "-b", "feature"], { cwd: dir });
  assert.equal(runHook(dir, "Bash", { command: "git push" }).status, 0);
});

test("a branch switch earlier in the command decides what a bare git push sends", () => {
  const dir = installedProject();
  spawnSync("git", ["init", "-q", "-b", "feature"], { cwd: dir });
  assert.equal(runHook(dir, "Bash", { command: "git checkout main && git pull && git push" }).status, 2);
  assert.equal(runHook(dir, "Bash", { command: "git checkout -b fix && git push -u origin fix" }).status, 0);
  assert.match(askOutput(runHook(dir, "Bash", { command: "git switch - && git push" })).permissionDecisionReason, /changed earlier in this command/);
});

test("deleting a directory of guardrail files and changing core.hooksPath are guarded", () => {
  const dir = installedProject();
  assert.match(askOutput(runHook(dir, "Bash", { command: "rm -rf .claude" })).permissionDecisionReason, /guardrail files/);
  assert.match(askOutput(runHook(dir, "Bash", { command: "mv scripts scripts.old" })).permissionDecisionReason, /guardrail files/);
  assert.equal(runHook(dir, "Bash", { command: "git config core.hooksPath /dev/null" }).status, 2);
  assert.equal(runHook(dir, "Bash", { command: 'echo ".env" >> .gitignore' }).status, 0);
});

test("the project's harness.guard.json is the policy", () => {
  const dir = installedProject();
  writeFile(dir, "harness.guard.json", JSON.stringify({ protectedBranches: ["release"] }));
  assert.equal(runHook(dir, "Bash", { command: "git push origin release" }).status, 2);
  assert.equal(runHook(dir, "Bash", { command: "git push origin main" }).status, 0);
});

test("a bare word naming an existing sensitive file is denied", () => {
  const dir = installedProject();
  writeFile(dir, "server.pem", "fake\n");
  assert.equal(runHook(dir, "Bash", { command: "cat server.pem" }).status, 2);
});

test("a symlink to a sensitive file is denied through its realpath", () => {
  const dir = installedProject();
  writeFile(dir, ".env", "FAKE=1\n");
  symlinkSync(path.join(dir, ".env"), path.join(dir, "notes.txt"));
  assert.equal(runHook(dir, "Bash", { command: "cat notes.txt" }).status, 2);
  assert.equal(runHook(dir, "Read", { file_path: path.join(dir, "notes.txt") }).status, 2);
});

test("an error inside the policy check blocks the call (fails closed)", () => {
  const dir = installedProject();
  const hook = sfWithPolicy(
    'export const loadPolicy = () => { throw new Error("policy exploded"); };\nexport const evaluate = () => ({ decision: "allow", message: "" });\n'
  );
  const res = runHook(dir, "Bash", { command: "ls" }, undefined, hook);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /the policy check failed \(policy exploded\).*sf check docs/);
});

test("a policy module that fails to load blocks the call (fails closed)", () => {
  const dir = installedProject();
  const hook = sfWithPolicy("export const = ;\n");
  const res = runHook(dir, "Bash", { command: "ls" }, undefined, hook);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /the policy check failed/);
});

test("a hook input with a non-string cwd blocks the call", () => {
  const dir = installedProject();
  const res = runHook(dir, null, null, JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls" }, cwd: 42 }));
  assert.equal(res.status, 2);
  assert.match(res.stderr, /could not read the hook input/);
});

test("an unreadable harness.guard.json applies the default policy and asks instead of allowing", () => {
  const dir = installedProject();
  const policyPath = path.join(dir, "harness.guard.json");
  rmSync(policyPath, { force: true });
  mkdirSync(policyPath);
  assert.equal(runHook(dir, "Bash", { command: "git push origin main" }).status, 2);
  assert.match(askOutput(runHook(dir, "Bash", { command: "ls" })).permissionDecisionReason, /sf check docs/);
});

test("a malformed tool input is denied", () => {
  const res = runHook(installedProject(), "Bash", { command: ["git", "push"] });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /malformed tool call/);
});

test("a command longer than 64 KB asks the human without parsing it", () => {
  const dir = installedProject();
  const started = Date.now();
  const output = askOutput(runHook(dir, "Bash", { command: `echo ${"a(".repeat(40000)}` }));
  assert.ok(Date.now() - started < 5000, "oversized command took too long");
  assert.match(output.permissionDecisionReason, /64 KB/);
});

const stubPolicy = (evaluateBody) =>
  sfWithPolicy(
    `export const loadPolicy = () => ({ policy: {}, problems: [] });\nexport const evaluate = () => ${evaluateBody};\n`
  );

test("a policy result without a known decision blocks the call (fails closed)", () => {
  for (const evaluateBody of ["undefined", '({ decision: "block", message: "" })', "null", '({ message: "x" })']) {
    const dir = installedProject();
    const res = runHook(dir, "Bash", { command: "ls" }, undefined, stubPolicy(evaluateBody));
    assert.equal(res.status, 2, evaluateBody);
    assert.match(res.stderr, /the policy check failed.*sf check docs/, evaluateBody);
  }
});

const GREP_GLOB_CASES = [
  [{ pattern: "BEGIN", glob: "*.pem", output_mode: "content" }, 2],
  [{ pattern: "KEY", path: ".", glob: ".env*" }, 2],
  [{ pattern: "KEY", glob: ".env" }, 2],
  [{ pattern: "KEY", glob: "secrets/**" }, 2],
  [{ pattern: "KEY", glob: "*.{md,pem}" }, 2],
  [{ pattern: "KEY", glob: "*.md" }, 0],
  [{ pattern: "KEY", glob: "**/*.ts" }, 0],
  [{ pattern: "KEY", glob: ".env.example" }, 0],
  [{ pattern: "KEY", path: "docs", glob: "*.md" }, 0],
  [{ pattern: "KEY", glob: "!*.pem" }, 0],
];
for (const [input, expectedStatus] of GREP_GLOB_CASES) {
  test(`Grep glob: ${JSON.stringify(input)} exits ${expectedStatus}`, () => {
    const res = runHook(installedProject(), "Grep", input);
    assert.equal(res.status, expectedStatus, res.output);
    if (expectedStatus === 2) assert.match(res.stderr, /matches sensitivePaths/);
  });
}

test("a Grep glob that is not a string is denied", () => {
  const res = runHook(installedProject(), "Grep", { pattern: "KEY", glob: ["*.pem"] });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /malformed tool call/);
});

test("Glob is not hooked: it lists file names, not contents", () => {
  const dir = installedProject();
  const settings = JSON.parse(readFile(dir, ".claude/settings.json"));
  assert.ok(!settings.hooks.PreToolUse[0].matcher.split("|").includes("Glob"));
  assert.equal(runHook(dir, "Glob", { pattern: "*", path: path.join(dir, "secrets") }).status, 0);
});

test("a tool_input that is not an object is denied for a hooked tool", () => {
  const dir = installedProject();
  for (const toolInput of ["git push origin main", null, ["ls"], 42]) {
    for (const tool of ["Bash", "Read", "Write"]) {
      const res = runHook(dir, tool, toolInput);
      assert.equal(res.status, 2, `${tool} ${JSON.stringify(toolInput)}`);
      assert.match(res.stderr, /tool_input/);
    }
  }
  assert.equal(runHook(dir, "WebFetch", "x").status, 0);
});

test("a path longer than 64 KB asks the human without running the policy", () => {
  const dir = installedProject();
  stubPolicy(dir, '{ throw new Error("evaluate must not run"); }');
  const longPath = "a/".repeat(40000);
  for (const [tool, input] of [
    ["Read", { file_path: longPath }],
    ["Write", { file_path: longPath, content: "" }],
    ["Grep", { pattern: "x", path: longPath }],
    ["Grep", { pattern: "x", glob: longPath }],
  ]) {
    assert.match(askOutput(runHook(dir, tool, input)).permissionDecisionReason, /64 KB/, tool);
  }
});

function git(repository, ...args) {
  const res = spawnSync("git", [...GIT_TEST_OPTIONS, ...args], { cwd: repository, encoding: "utf8" });
  assert.equal(res.status, 0, `git ${args.join(" ")}: ${res.stderr}`);
}

function repositoryOn(branch, repository = makeTempDir()) {
  mkdirSync(repository, { recursive: true });
  git(repository, "init", "-q", "-b", branch);
  return repository;
}

const commit = (repository) => git(repository, "commit", "-q", "--allow-empty", "-m", "initial");

function sessionWithOtherRepository(sessionBranch, otherBranch) {
  const dir = repositoryOn(sessionBranch, installedProject());
  mkdirSync(path.join(dir, "sub"));
  return { dir, other: repositoryOn(otherBranch) };
}

const SHAPES = [(target, tail = "push") => `cd ${target} && git ${tail}`, (target, tail = "push") => `git -C ${target} ${tail}`];
const PUSH_TAILS = ["push", "push -u", "push --set-upstream", "push origin", "push origin HEAD", "push -u origin HEAD"];

const pushEnvironment = (dir, env) => ({ cwd: dir, env: { CLAUDE_PROJECT_DIR: dir, ...env } });
const hookCall = (dir, command) => JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: dir });

const runCommand = (dir, command, env) =>
  runNode(path.join(dir, "scripts/claude-pretool-hook.mjs"), { ...pushEnvironment(dir, env), input: hookCall(dir, command) });

function decisionOf(res) {
  if (res.status === 2) return "deny";
  assert.equal(res.status, 0, res.output);
  return res.stdout === "" ? "allow" : askOutput(res).permissionDecision;
}

function assertDecision(dir, command, expected, env) {
  const res = runCommand(dir, command, env);
  assert.equal(decisionOf(res), expected, `${command.slice(0, 300)}\n${res.output}`);
  return res;
}

// What the hook decides when only the session repository's branch and policy count.
const sessionOnlyDecision = (dir, command, sessionBranch) =>
  evaluate(loadPolicy(dir).policy, { kind: "command", value: command }, {
    root: dir,
    cwd: dir,
    currentBranch: sessionBranch,
    pathExists: (p) => existsSync(path.resolve(dir, p)),
  }).decision;

const NOT_A_SHAPE = [
  (other) => `cd ${other} && git status && git push`,
  (other) => `cd ${other}; git push`,
  (other) => `cd ${other}\ngit push origin HEAD`,
  (other) => `cd "${other}" && git push -u origin @`,
  (other) => `pushd ${other} && git push`,
  (other) => `(cd ${other} && git push)`,
  (other, dir) => `git -C ${path.relative(dir, other)} push`,
  (other) => `git --git-dir=${other}/.git --work-tree=${other} push`,
  (other) => `bash -c "cd ${other} && git push"`,
  (other) => `eval "cd ${other}" && git push`,
  (other) => `git status && cd ${other} && git push`,
  (other) => `command cd ${other}; git push`,
  (other) => `(cd ${other} && git status); git push`,
  (other) => `(cd ${other}) && git push`,
  (other) => `echo $(cd ${other} && pwd) && git push`,
  (other) => `cd ${other} & git push`,
  (other) => `cd ${other} | git push`,
  (other) => `false && cd ${other}; git push`,
  (other) => `true || cd ${other} && git push`,
  (other) => `if false; then cd ${other}; fi; git push`,
  (other) => `f() { cd ${other}; }; git push`,
  (other) => `(case x in x) true;; esac; cd ${other}); git push`,
  (other) => `for i in 1 2; do git push; cd ${other}; done`,
  (other) => `cd ${other} > /nonexistent/x || git push`,
  (other) => `X=$(git push) cd ${other}`,
  (other) => `HOME=${other} cd; git push`,
  (other) => `env -iC ${other} git push`,
  (other) => `GIT_DIR=${other}/.git git push`,
  (other) => `export GIT_DIR=${other}/.git; git push`,
  () => 'cd "$TARGET" && git push',
  () => "cd - && git push",
  () => "cd sub && git push",
  () => "command -v cd; git push",
  (other) => `cd ${other} && git push --force`,
  (other) => `git -C ${other} push -f`,
  (other) => `cd ${other} && git push --no-verify`,
  (other) => `git -C ${other} push origin +HEAD`,
  (other) => `git -C ${other} push origin main`,
  (other) => `git -C ${other} push origin topic`,
  (other) => `git -C ${other}/../${path.basename(other)} push`,
  (other) => `cd ${other}/.. && git push`,
  (other) => `cd  ${other} && git push`,
  (other) => `cd ${other} &&  git push`,
  (other) => ` git -C ${other} push`,
  (other) => `git -C ${other} push `,
  (other) => `git -C ${other} push\n`,
  (other) => `cd ${other} && git push\ngit push`,
  (other) => `git push\ngit -C ${other} push`,
  (other) => `git -C ${other} push -u -u`,
  (other) => `git -C ${other} push -origin`,
  (other) => `git -C ${other} -C ${other} push`,
];

const SHELL_CHARACTERS = [";", "&", "|", "(", ")", "<", ">", "$", "'", '"', "`", "\\", "#", "\n", "\t"];

function mutationsOf(shape, target) {
  const command = shape(target, "push origin HEAD");
  const pathAt = command.indexOf(target);
  const pushAt = command.lastIndexOf("push");
  const positions = [0, pathAt - 1, pathAt, pathAt + 3, pathAt + target.length, pushAt - 1, pushAt, pushAt + 4, command.length];
  return positions.flatMap((at) => SHELL_CHARACTERS.map((character) => command.slice(0, at) + character + command.slice(at)));
}

function runCommandAsync(dir, command) {
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      [SF_BIN, "hook", "pretool"],
      { cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, timeout: 60000 },
      (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr, output: stdout + stderr })
    );
    child.stdin.end(hookCall(dir, command));
  });
}

test("a command outside the two shapes is judged by the session repository alone", async () => {
  for (const [sessionBranch, otherBranch] of [["main", "feature"], ["feature", "main"]]) {
    const { dir, other } = sessionWithOtherRepository(sessionBranch, otherBranch);
    const pending = [...NOT_A_SHAPE.map((commandFor) => commandFor(other, dir)), ...SHAPES.flatMap((shape) => mutationsOf(shape, other))];
    const compareNext = async () => {
      for (let command = pending.pop(); command !== undefined; command = pending.pop()) {
        const res = await runCommandAsync(dir, command);
        assert.equal(decisionOf(res), sessionOnlyDecision(dir, command, sessionBranch), `${sessionBranch} session: ${JSON.stringify(command)}\n${res.output}`);
      }
    };
    await Promise.all(Array.from({ length: 8 }, compareNext));
  }
});

const TARGETS = {
  main: () => ({ target: repositoryOn("main"), expected: () => "deny" }),
  feature: () => ({ target: repositoryOn("feature"), expected: () => "allow" }),
  detached: () => {
    const target = repositoryOn("main");
    commit(target);
    git(target, "checkout", "-q", "--detach");
    return { target, expected: () => "ask" };
  },
  "not a repository": () => ({ target: makeTempDir(), expected: () => "ask" }),
  missing: () => ({ target: path.join(makeTempDir(), "missing"), expected: () => "ask" }),
  "symlink to main": () => ({ target: linkTo(repositoryOn("main")), expected: () => "deny" }),
  "symlink to feature": () => ({ target: linkTo(repositoryOn("feature")), expected: () => "allow" }),
  "linked worktree": () => {
    const repository = repositoryOn("main");
    commit(repository);
    const target = path.join(makeTempDir(), "worktree");
    git(repository, "worktree", "add", "-q", "-b", "topic", target);
    return { target, expected: () => "allow" };
  },
};

function linkTo(directory) {
  const link = path.join(makeTempDir(), "link");
  symlinkSync(directory, link);
  return link;
}

for (const [name, makeTarget] of Object.entries(TARGETS)) {
  test(`a push shape aimed at another directory (${name}) is judged by that directory, or asks`, () => {
    const { target, expected } = makeTarget();
    for (const sessionBranch of ["main", "feature"]) {
      const dir = repositoryOn(sessionBranch, installedProject());
      for (const shape of SHAPES) assertDecision(dir, shape(target), expected(sessionBranch));
    }
  });
}

test("every accepted push tail is judged by the target branch", () => {
  for (const [sessionBranch, otherBranch, expected] of [["main", "feature", "allow"], ["feature", "main", "deny"]]) {
    const { dir, other } = sessionWithOtherRepository(sessionBranch, otherBranch);
    for (const shape of SHAPES) for (const tail of PUSH_TAILS) assertDecision(dir, shape(other, tail), expected);
  }
});

test("a tag named like the target branch does not hide a protected branch", () => {
  const { dir, other } = sessionWithOtherRepository("feature", "main");
  commit(other);
  git(other, "tag", "main");
  assertDecision(dir, SHAPES[1](other), "deny");
});

test("a target whose git config can redirect a push asks, and one that cannot is allowed", () => {
  for (const [key, value, expected] of [
    ["push.default", "upstream", "ask"],
    ["push.default", "matching", "ask"],
    ["push.default", "tracking", "ask"],
    ["push.default", "simple", "allow"],
    ["push.default", "current", "allow"],
    ["push.default", "nothing", "allow"],
    ["remote.origin.push", "refs/heads/feature:refs/heads/main", "ask"],
    ["remote.my.fork.push", "HEAD:main", "ask"],
    ["remote.origin.mirror", "true", "ask"],
    ["remote.origin.pushurl", "../elsewhere", "allow"],
    ["remote.pushdefault", "origin", "allow"],
  ]) {
    const { dir, other } = sessionWithOtherRepository("main", "feature");
    git(other, "config", key, value);
    for (const shape of SHAPES) assertDecision(dir, shape(other), expected);
  }
});

test("global git config counts, and a redirecting config never softens a deny", () => {
  const { dir, other } = sessionWithOtherRepository("main", "feature");
  const home = makeTempDir();
  writeFile(home, ".gitconfig", "[push]\n\tdefault = matching\n");
  const env = { HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: undefined };
  const res = assertDecision(dir, SHAPES[0](other), "ask", env);
  assert.match(res.stdout, /push\.default/);
  git(other, "config", "push.default", "simple");
  assertDecision(dir, SHAPES[0](other), "allow", env);
  git(other, "config", "push.default", "upstream");
  git(other, "symbolic-ref", "HEAD", "refs/heads/main");
  assertDecision(dir, SHAPES[0](other), "deny", env);
});

test("the target repository's policy can add protected branches but not remove the session's", () => {
  const { dir, other } = sessionWithOtherRepository("feature", "release");
  writeFile(other, "harness.guard.json", JSON.stringify({ protectedBranches: ["release"] }));
  mkdirSync(path.join(other, "nested"));
  for (const target of [other, path.join(other, "nested")]) {
    for (const shape of SHAPES) assertDecision(dir, shape(target), "deny");
  }
  writeFile(other, "harness.guard.json", JSON.stringify({ protectedBranches: [], deniedCommands: [] }));
  git(other, "symbolic-ref", "HEAD", "refs/heads/main");
  assertDecision(dir, SHAPES[1](other), "deny");
  assertDecision(dir, SHAPES[1](other, "push --force"), "deny");
});

test("a target without a policy file adds no protected branches", () => {
  const { dir, other } = sessionWithOtherRepository("feature", "main");
  writeFile(dir, "harness.guard.json", JSON.stringify({ protectedBranches: ["release"] }));
  assertDecision(dir, SHAPES[1](other), "allow");
});

test("the session's other rules still apply to a matching shape", () => {
  const { dir, other } = sessionWithOtherRepository("main", "feature");
  writeFile(dir, "harness.guard.json", JSON.stringify({ deniedCommands: ["push-protected-branch", { pattern: "git -C", message: "no -C here" }] }));
  assert.match(assertDecision(dir, SHAPES[1](other), "deny").stderr, /no -C here/);
});

test("git location variables in the hook environment make a push into another directory ask", () => {
  for (const [sessionBranch, otherBranch, expected] of [["main", "feature", "ask"], ["feature", "main", "ask"]]) {
    const { dir, other } = sessionWithOtherRepository(sessionBranch, otherBranch);
    for (const env of [{ GIT_DIR: path.join(dir, ".git") }, { GIT_WORK_TREE: dir }, { GIT_COMMON_DIR: path.join(dir, ".git") }]) {
      for (const shape of SHAPES) assertDecision(dir, shape(other), expected, env);
    }
  }
});

test("a push into a directory that cannot be looked up asks", () => {
  for (const [sessionBranch, expected] of [["main", "ask"], ["feature", "ask"]]) {
    const { dir, other } = sessionWithOtherRepository(sessionBranch, sessionBranch === "main" ? "feature" : "main");
    writeFile(other, ".git/config", "[broken\n");
    const unreadable = path.join(makeTempDir(), "locked");
    mkdirSync(path.join(unreadable, "inside"), { recursive: true });
    chmodSync(unreadable, 0);
    try {
      for (const target of [other, path.join(unreadable, "inside"), `/${"a".repeat(5000)}`, "/dev/null"]) {
        for (const shape of SHAPES) assertDecision(dir, shape(target), expected);
      }
    } finally {
      chmodSync(unreadable, 0o700);
    }
  }
});

test("a blocked push says how to push another repository", () => {
  const dir = repositoryOn("main", installedProject());
  assert.match(assertDecision(dir, "git push", "deny").stderr, /git -C \/abs\/path push.*as its own command/);
});

test("a tag named like the session branch does not hide a protected branch", () => {
  const dir = repositoryOn("main", installedProject());
  commit(dir);
  git(dir, "tag", "main");
  assertDecision(dir, "git push", "deny");
  git(dir, "checkout", "-q", "-b", "feature");
  git(dir, "tag", "feature");
  assertDecision(dir, "git push", "allow");
});

test("an invalid harness.guard.json turns allow into ask, lists the problems and keeps deny", () => {
  const dir = installedProject();
  for (const [content, problem] of [
    ["{ nope", /not valid JSON/],
    [JSON.stringify({ version: 1, protectedBranchs: ["release"] }), /unknown key "protectedBranchs"/],
    [JSON.stringify({ version: 1, deniedCommands: [{ pattern: "(", message: "m" }] }), /not a valid regex/],
    [JSON.stringify({ version: 1, sensitivePaths: "x" }), /must be an array of strings/],
  ]) {
    writeFile(dir, "harness.guard.json", content);
    const reason = askOutput(runHook(dir, "Bash", { command: "ls" })).permissionDecisionReason;
    assert.match(reason, problem);
    assert.match(reason, /sf check docs/);
    assert.match(askOutput(runHook(dir, "Read", { file_path: path.join(dir, "README.md") })).permissionDecisionReason, problem);
    assert.equal(runHook(dir, "Bash", { command: "git push origin main" }).status, 2);
    assert.equal(runHook(dir, "Read", { file_path: path.join(dir, ".env") }).status, 2);
  }
});

test("the valid keys of an invalid harness.guard.json still apply", () => {
  const dir = installedProject();
  writeFile(dir, "harness.guard.json", JSON.stringify({ version: 1, protectedBranches: ["release"], extra: true }));
  assert.equal(runHook(dir, "Bash", { command: "git push origin release" }).status, 2);
});

test("an ask from the policy also names the problems of an invalid harness.guard.json", () => {
  const dir = installedProject();
  writeFile(dir, "harness.guard.json", JSON.stringify({ version: 1, extra: true }));
  const reason = askOutput(runHook(dir, "Write", { file_path: path.join(dir, "harness.guard.json"), content: "{}" })).permissionDecisionReason;
  assert.match(reason, /guardrail file/);
  assert.match(reason, /unknown key "extra"/);
});

test("a harness.guard.json from a newer sf makes every allowed call ask", () => {
  const dir = installedProject();
  writeFile(dir, "harness.guard.json", JSON.stringify({ version: 2 }));
  assert.match(askOutput(runHook(dir, "Bash", { command: "ls" })).permissionDecisionReason, /harness\.guard\.json needs a newer sf \(version 2/);
  assert.equal(runHook(dir, "Bash", { command: "git push origin main" }).status, 2);
});

test("an invalid policy in the target repository turns an allowed push into ask", () => {
  const { dir, other } = sessionWithOtherRepository("main", "feature");
  writeFile(other, "harness.guard.json", "{ nope");
  const reason = askOutput(assertDecision(dir, SHAPES[1](other), "ask")).permissionDecisionReason;
  assert.match(reason, /not valid JSON/);
  assert.ok(reason.includes(`${path.join(other, "harness.guard.json")} has a problem`), reason);
  assert.ok(!reason.includes(path.join(dir, "harness.guard.json")), reason);
});

test("the ask names the policy file that has the problem", () => {
  const dir = installedProject();
  writeFile(dir, "harness.guard.json", "{ nope");
  const reason = askOutput(runHook(dir, "Bash", { command: "ls" })).permissionDecisionReason;
  assert.ok(reason.includes(`${path.join(dir, "harness.guard.json")} has a problem`), reason);
});

test("changing the sf package through a package manager asks", () => {
  const dir = installedProject();
  assert.match(askOutput(runHook(dir, "Bash", { command: "pnpm add sf-harness@0.0.1" })).permissionDecisionReason, /guard code/);
  assert.match(askOutput(runHook(dir, "Bash", { command: "pnpm add @stadniuk-roman/sf@0.0.1" })).permissionDecisionReason, /guard code/);
  assert.equal(runHook(dir, "Bash", { command: "pnpm install" }).status, 0);
});

test("the session branch is read for every command, so a quoted or escaped git is still judged by it", () => {
  const dir = repositoryOn("main", installedProject());
  for (const command of ["g''it push", 'g""it push', "gi\\t push", "'git' push", "\\git push"]) assertDecision(dir, command, "deny");
});
