#!/usr/bin/env node
// Risk tier of a branch. Zero dependencies. Node 18+. Never fails on the tier.
//
// Usage: sf check risk [--base <git ref>] [--summary-file <path>]
// Base defaults to origin/$GITHUB_BASE_REF in PR CI, else origin/main.
//
// Classifies the diff against the base by harness.review.json as it is on the
// base branch (highest tier among the changed files; guardrail files are
// always high), prints the tier with the gates it requires and the
// diff budget, and appends the same to --summary-file (CI passes
// "$GITHUB_STEP_SUMMARY"). Exits 2 when the base cannot be diffed.
// Also warns (never fails) when a high-tier file in the work tree has no owner
// row in docs/OWNERSHIP.md; projects without that file, or with no row in it, are skipped.

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { loadReviewConfigFromBase, classifyChange, countChangedLines } from "../lib/review.mjs";
import { printable } from "../lib/cli.mjs";
import { readDiff, changedPaths } from "../lib/diff.mjs";
import { OWNERSHIP_FILE, parseOwnership, trackedPaths, unownedHighFiles } from "../lib/ownership.mjs";
import { fail, readCommandLine, requireGitRepository } from "./command-line.mjs";

const { values: options } = readCommandLine("check risk");
const base = options.base ?? `origin/${process.env.GITHUB_BASE_REF || "main"}`;
const summaryFile = options["summary-file"];
const MAX_LISTED_FILES = 15;

requireGitRepository("check risk");

let config;
let problems;
let paths;
let changedLines;
let tracked;
try {
  ({ config, problems } = loadReviewConfigFromBase(base));
  paths = changedPaths(base);
  changedLines = countChangedLines(readDiff(base, ["--numstat", "-z"]), config.budgetExclude);
  tracked = existsSync(OWNERSHIP_FILE) ? trackedPaths() : [];
} catch (err) {
  fail("check risk", err.message);
}

for (const problem of problems) console.warn(`WARN  harness.review.json on ${base}: ${problem}. Fix it on the base branch; the built-in default applies meanwhile.`);

const { tier, byTier } = classifyChange(config, paths);
const { gates, maxChangedLines } = config.tiers[tier];
console.log(`sf check risk: tier ${tier} (${paths.length} file(s), ${changedLines} changed lines); required gates: ${gates.join(", ")}.`);

if (existsSync(OWNERSHIP_FILE)) {
  const rows = parseOwnership(readFileSync(OWNERSHIP_FILE, "utf8"));
  // A map nobody has filled yet is not warned about.
  const unowned = rows.length > 0 ? unownedHighFiles(config, rows, tracked) : [];
  if (unowned.length > 0) {
    const sample = unowned.slice(0, 3).map(printable).join(", ");
    console.warn(
      `WARN  ${unowned.length} high-tier file(s) have no owner row in ${OWNERSHIP_FILE} (first: ${sample}). ` +
        `Add a row naming the owner and the paths, or narrow the high globs in harness.review.json.`
    );
  }
}

if (summaryFile) {
  const listed = byTier[tier].slice(0, MAX_LISTED_FILES).map((file) => `- \`${JSON.stringify(file).replaceAll("`", "'")}\``);
  if (byTier[tier].length > MAX_LISTED_FILES) listed.push(`- and ${byTier[tier].length - MAX_LISTED_FILES} more`);
  const lines = [
    `### Risk tier: ${tier}`,
    "",
    `- Required gates: ${gates.join(", ")}`,
    `- Diff budget: ${changedLines} of ${maxChangedLines} changed lines`,
    "- Files at this tier:",
    ...listed.map((item) => `  ${item}`),
    "",
  ];
  try {
    appendFileSync(summaryFile, lines.join("\n"));
  } catch (err) {
    fail("check risk", `cannot write ${summaryFile}: ${err.message}. Check the path.`);
  }
}
