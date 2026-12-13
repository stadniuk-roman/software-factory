#!/usr/bin/env node
// Blocks credentials before they reach git history. Zero dependencies. Node 18+.
//
// Usage:
//   sf scan-secrets --staged        added lines in the index (pre-commit hook)
//   sf scan-secrets --diff <base>   added lines in <base>...HEAD (CI on PRs)
//
// Patterns live in scripts/lib/secrets.mjs. Exits 1 listing file:line and the
// kind of secret, never the value; a line containing "harness:allow-secret" is
// skipped (fake values in tests and docs). Exits 2 on usage or git errors.

import { spawnSync } from "node:child_process";
import { scanDiff, ALLOW_MARKER } from "../lib/secrets.mjs";
import { fail, failUsage, readCommandLine, requireGitRepository } from "./command-line.mjs";

// Fixed prefixes and unquoted paths: the user's diff.mnemonicPrefix and core.quotePath must not change the reported file names.
const DIFF = ["-c", "core.quotePath=false", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", "-U0"];
const { values: { staged, diff: base } } = readCommandLine("scan-secrets");
if (Boolean(staged) === (base !== undefined)) failUsage("scan-secrets", "pass --staged or --diff <base>.");
requireGitRepository("scan-secrets");

const res = spawnSync("git", [...DIFF, staged ? "--cached" : `${base}...HEAD`], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
if (res.status !== 0) {
  const reason = (res.error?.message ?? res.stderr).trim().split("\n")[0].replace(/^fatal: |\.$/g, "");
  fail("scan-secrets", `git diff failed: ${reason}. Fetch the base branch or pass --diff <ref>.`);
}

const findings = scanDiff(res.stdout);
for (const { file, line, kind } of findings) console.error(`ERROR ${file}:${line}: looks like a ${kind}.`);
if (findings.length > 0) {
  console.error(
    `\nsf scan-secrets: ${findings.length} possible secret(s). Remove them and rotate any real credential: ` +
      `it counts as leaked once pushed. For a fake value in a test or doc, add "${ALLOW_MARKER}" to that line.`
  );
  process.exit(1);
}
console.log("sf scan-secrets: OK.");
