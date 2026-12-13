#!/usr/bin/env node
// Git hooks for every agent and human, installed by `init.mjs --git-hooks`.
// Zero dependencies. Node 18+. The hook stubs cd to the top of the work tree
// (also in linked worktrees) before running this script.
//
//   pre-commit  secret scan of the staged diff, then check-docs
//   commit-msg  keeps the AI-Assisted: trailer
//   pre-push    blocks pushes to or deletions of protectedBranches and pushes
//               that rewrite remote history (harness.guard.json). A human can
//               bypass with git push --no-verify; the Claude PreToolUse hook
//               denies that flag to agents.

import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { loadPolicy } from "../lib/policy.mjs";

const ROOT = process.cwd();
const ZERO_SHA = /^0+$/;
const BRANCH_PREFIX = "refs/heads/";
const hook = process.argv[2];

const runScript = (name, args = []) =>
  spawnSync(process.execPath, [path.join(import.meta.dirname, name), ...args], { cwd: ROOT, stdio: "inherit" }).status;

if (hook === "pre-commit") {
  if (runScript("scan-secrets.mjs", ["--staged"]) !== 0) process.exit(1);
  process.exit(runScript("check-docs.mjs") === 0 ? 0 : 1);
}

if (hook === "commit-msg") {
  const messageFile = process.argv[3];
  if (!messageFile) {
    console.error("usage: sf git-hooks commit-msg <message file>");
    process.exit(2);
  }
  const message = readFileSync(messageFile, "utf8");
  if (/^AI-Assisted:[ \t]*$/m.test(message)) {
    console.error("ERROR commit-msg: the AI-Assisted trailer names no tool. Write AI-Assisted: <tool>, or delete the line.");
    process.exit(1);
  }
  // HARNESS_AI_TOOL is the name used before 1.0.0.
  const tool = (process.env.SF_AI_TOOL ?? process.env.HARNESS_AI_TOOL ?? "").replace(/[\r\n]+/g, " ").trim();
  if (tool !== "" && !/^AI-Assisted:/im.test(message)) {
    const appended = spawnSync("git", ["interpret-trailers", "--in-place", "--trailer", `AI-Assisted: ${tool}`, messageFile], { cwd: ROOT });
    if (appended.status !== 0) console.error(`WARN commit-msg: could not add the trailer. Add "AI-Assisted: ${tool}" to the message yourself.`);
  }
  process.exit(0);
}

if (hook === "pre-push") {
  const { policy } = loadPolicy(ROOT);
  const guardsProtectedBranches = policy.deniedCommands.includes("push-protected-branch");
  const guardsForcePush = policy.deniedCommands.includes("force-push");
  const problems = [];
  // stdin: "<local ref> <local sha> <remote ref> <remote sha>" per pushed ref
  for (const line of readFileSync(0, "utf8").split("\n")) {
    const [localRef, localSha, remoteRef, remoteSha] = line.trim().split(/\s+/);
    if (!remoteRef?.startsWith(BRANCH_PREFIX)) continue;
    const branch = remoteRef.slice(BRANCH_PREFIX.length);
    const isDeletion = ZERO_SHA.test(localSha);
    if (guardsProtectedBranches && policy.protectedBranches.includes(branch)) {
      problems.push(
        isDeletion
          ? `delete protected branch "${branch}". Protected branches are deleted by a human in the hosting UI, if ever.`
          : `push to protected branch "${branch}". Push a feature branch and open a PR.`
      );
      continue;
    }
    if (!guardsForcePush || isDeletion || ZERO_SHA.test(remoteSha)) continue;
    // Status 1: the remote tip is not an ancestor. Status 128: the remote tip
    // is not in the local repository, so the push cannot be verified.
    if (spawnSync("git", ["merge-base", "--is-ancestor", remoteSha, localSha], { cwd: ROOT }).status !== 0) {
      problems.push(
        `${localRef} → ${branch} rewrites remote history (force push), or the remote tip is not fetched. ` +
          `Run git fetch, then push new commits on top instead.`
      );
    }
  }
  for (const problem of problems) console.error(`ERROR pre-push: ${problem}`);
  if (problems.length > 0) {
    console.error("\nPush blocked by harness.guard.json.");
    process.exit(1);
  }
  process.exit(0);
}

console.error("usage: sf git-hooks pre-commit | commit-msg <file> | pre-push <remote> <url>");
process.exit(2);
