#!/usr/bin/env node
// Pull request intake bar. Zero dependencies. Node 18+.
//
// Usage: sf check intake [--base <git ref>] [--event <path>]
// Base defaults to origin/$GITHUB_BASE_REF in PR CI, else origin/main. The
// event payload defaults to $GITHUB_EVENT_PATH; outside a pull request event
// the check is skipped (exit 0).
//
// Fails (exit 1) when the "What" or "Implements" section of the PR description
// is missing or holds only template comments, or when the diff exceeds the
// budget of its risk tier (harness.review.json on the base branch; lockfiles
// and generated docs do not count). A human can allow an oversized PR with the large-pr-approved
// label. Exits 2 when the base cannot be diffed.

import { sectionBody, stripCode } from "../lib/markdown.mjs";
import { loadReviewConfigFromBase, classifyChange, countChangedLines, readPullRequest, LARGE_PR_LABEL } from "../lib/review.mjs";
import { readDiff, changedPaths } from "../lib/diff.mjs";
import { fail, readCommandLine, requireGitRepository } from "./command-line.mjs";

const { values: options } = readCommandLine("check intake");
const base = options.base ?? `origin/${process.env.GITHUB_BASE_REF || "main"}`;

const pullRequest = readPullRequest(options.event);
if (!pullRequest) {
  console.log("sf check intake: no pull request event. Skipped.");
  process.exit(0);
}

const visibleBody = stripCode(pullRequest.body.replace(/<!--[\s\S]*?(?:-->|$)/g, ""));

const errors = [];
for (const heading of ["What", "Implements"]) {
  const body = sectionBody(visibleBody, heading);
  if (body === null) errors.push(`PR description: add and fill the "## ${heading}" section (the PR template has it).`);
  else if (!/[A-Za-z0-9]/.test(body)) errors.push(`PR description: fill the "## ${heading}" section; the template comment alone does not count.`);
}

requireGitRepository("check intake");

let config;
let problems;
let tier;
let changedLines;
try {
  ({ config, problems } = loadReviewConfigFromBase(base));
  tier = classifyChange(config, changedPaths(base)).tier;
  changedLines = countChangedLines(readDiff(base, ["--numstat", "-z"]), config.budgetExclude);
} catch (err) {
  fail("check intake", err.message);
}

for (const problem of problems) console.warn(`WARN  harness.review.json on ${base}: ${problem}. Fix it on the base branch; the built-in default applies meanwhile.`);

const budget = config.tiers[tier].maxChangedLines;
if (changedLines > budget && !pullRequest.labels.includes(LARGE_PR_LABEL)) {
  errors.push(
    `PR changes ${changedLines} lines, over the ${budget}-line budget of a ${tier} change. ` +
      `Split the PR, or a human adds the "${LARGE_PR_LABEL}" label.`
  );
}

for (const error of errors) console.error(`ERROR ${error}`);
if (errors.length > 0) {
  console.error(`\nsf check intake: ${errors.length} problem(s). Fix the PR description or size, then push or edit the PR to re-run.`);
  process.exit(1);
}
console.log(`sf check intake: OK (${changedLines} changed lines, budget ${budget} for a ${tier} change).`);
