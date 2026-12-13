#!/usr/bin/env node
// Bar-lowering detector. Zero dependencies. Node 18+.
//
// Usage: sf check gates [--base <git ref>] [--event <path>]
// Base defaults to origin/$GITHUB_BASE_REF in PR CI, else origin/main. The
// event payload defaults to $GITHUB_EVENT_PATH.
//
// Flags diffs that make a check easier to pass instead of meeting it: deleted
// or skipped tests, removed assertions beside unchanged code, lowered coverage
// thresholds, disabled lint rules, weakened workflows, removed TESTING.md
// rows, and any non-comment change to the workflows or the setup action
// (rules in scripts/lib/gates.mjs). The mechanical rules fail (exit 1) at
// any risk tier; the heuristic ones fail on a "high" change and warn (exit 0)
// on the others. A deliberate change is approved with the gate-change-approved
// label plus a "Gate change: <reason>" line in the PR body; approved findings
// are listed and do not fail. The tier comes from harness.review.json on the
// base branch. Exits 2 when the base cannot be diffed.

import { readDiff, parseUnifiedDiff, changedPaths } from "../lib/diff.mjs";
import { findBarLowering, BLOCKING_RULES } from "../lib/gates.mjs";
import { loadReviewConfigFromBase, classifyChange, readPullRequest, gateChangeApproval, GATE_CHANGE_LABEL } from "../lib/review.mjs";
import { escapeData, escapeProperty, printable } from "../lib/cli.mjs";
import { fail, readCommandLine, requireGitRepository } from "./command-line.mjs";

const { values: options } = readCommandLine("check gates");
const base = options.base ?? `origin/${process.env.GITHUB_BASE_REF || "main"}`;
const eventPath = options.event;
requireGitRepository("check gates");

let config;
let problems;
let files;
let tier;
try {
  ({ config, problems } = loadReviewConfigFromBase(base));
  files = parseUnifiedDiff(readDiff(base));
  tier = classifyChange(config, changedPaths(base)).tier;
} catch (err) {
  fail("check gates", err.message);
}

for (const problem of problems) console.warn(`WARN  harness.review.json on ${base}: ${problem}. Fix it on the base branch; the built-in default applies meanwhile.`);

const findings = findBarLowering(files);
if (findings.length === 0) {
  console.log("sf check gates: OK (no gate was lowered).");
  process.exit(0);
}

const annotate = (level, finding) => {
  if (process.env.GITHUB_ACTIONS) console.log(`::${level} file=${escapeProperty(finding.file)},line=${finding.line}::${escapeData(finding.message)}`);
};

const approvalReason = gateChangeApproval(readPullRequest(eventPath));
if (approvalReason) {
  const reason = printable(approvalReason.slice(0, 200));
  for (const finding of findings) console.log(`NOTE  ${printable(finding.file)}:${finding.line}: ${printable(finding.message)}`);
  console.log(`sf check gates: ${findings.length} finding(s) approved by the ${GATE_CHANGE_LABEL} label: ${reason}`);
  process.exit(0);
}

const blocking = findings.filter((finding) => tier === "high" || BLOCKING_RULES.has(finding.rule));
const advisory = findings.filter((finding) => !blocking.includes(finding));
for (const finding of advisory) {
  console.warn(`WARN  ${printable(finding.file)}:${finding.line}: ${printable(finding.message)}`);
  annotate("warning", finding);
}
for (const finding of blocking) {
  console.error(`ERROR ${printable(finding.file)}:${finding.line}: ${printable(finding.message)}`);
  annotate("error", finding);
}
if (blocking.length > 0) {
  console.error(
    `\nsf check gates: ${blocking.length} blocking finding(s). Fix them, or have a maintainer add the ` +
      `${GATE_CHANGE_LABEL} label and a "Gate change: <reason>" line to the PR body.`
  );
  process.exit(1);
}
console.log(`sf check gates: ${blocking.length} blocking, ${advisory.length} advisory finding(s), tier ${tier}: warnings only.`);
