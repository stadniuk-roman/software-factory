#!/usr/bin/env node
// Claude Code Stop hook (wired in .claude/settings.json). Zero dependencies.
//
// Runs check-docs when the agent tries to finish. On errors it exits 2, which
// blocks the stop and hands the report back to the agent to fix. When the
// agent is already continuing because of this hook (stop_hook_active), it
// lets the stop through, so a problem the agent cannot fix never loops.
//
// Only runs when the working tree has uncommitted changes to the docs map
// (AGENTS.md, ARCHITECTURE.md, docs/): errors that predate the session would
// otherwise bounce every turn. Outside a git repo it always runs.

import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const DOC_PATHS = ["AGENTS.md", "ARCHITECTURE.md", "docs"];

let hookInput = {};
if (!process.stdin.isTTY) {
  try {
    hookInput = JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {}
}

if (hookInput.stop_hook_active) process.exit(0);

const projectDir = process.env.CLAUDE_PROJECT_DIR || hookInput.cwd || process.cwd();

const gitStatus = spawnSync("git", ["status", "--porcelain", "--", ...DOC_PATHS], {
  cwd: projectDir,
  encoding: "utf8",
});
if (gitStatus.status === 0 && gitStatus.stdout.trim() === "") process.exit(0);

const res = spawnSync(process.execPath, [path.join(import.meta.dirname, "check-docs.mjs")], {
  cwd: projectDir,
  encoding: "utf8",
});

if (res.status === 0) process.exit(0);

process.stderr.write(
  `Harness docs check failed. Fix these before finishing (AGENTS.md rule 4):\n\n${res.stdout}${res.stderr}`
);
process.exit(2);
