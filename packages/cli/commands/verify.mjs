#!/usr/bin/env node
// Verify-before-PR orchestrator. Zero dependencies. Node 18+.
//
// Reads the commands table in docs/TESTING.md (the table whose second column
// header is "Command") and runs every command found in backticks, in order.
// Prints a pass/fail summary table; CI publishes it as the job summary. Rows
// whose command cell is not in backticks (e.g. "_fill in_") are skipped and
// reported, so an unconfigured project is visible rather than silently green.
// Write a literal pipe inside a command as "\|".
//
// --strict: unconfigured rows fail the run (use in CI).
// --summary-file <path>: also append the summary table to <path>
//   (CI passes "$GITHUB_STEP_SUMMARY").
// --skip <scope>: leave out the row with that scope (repeatable). CI runs the
//   unit tests and E2E rows in jobs of their own; an unknown scope fails.
//   A run with --skip neither reads nor writes a stamp.
// --force: run even when a stamp says this exact tree already passed.
// --keep-going: run the unit tests and E2E rows even when a static row (lint, type check, the check scripts) has failed.
//   Without it they are not started, because a run with a failed row cannot pass.
// --base <git ref>: the branch the work started from (default origin/main).
// A local run skips the row named by verify.e2eScope in harness.review.json when the diff against the base touches
//   nothing it can affect, and says so (see e2eNeeded). --full runs it anyway; --strict (CI) never skips it, and
//   nothing is skipped when the merge base is HEAD.
//
// The rows listed in STATIC_SCOPES (lib/verify-plan.mjs) run in parallel with their output buffered per
// row; every other row then runs alone, in table order. After a full, all-green run a stamp (tree hash, Node
// major) is written under .git/, and the next run on the same key exits at once.

import { readFileSync, existsSync, appendFileSync, writeFileSync, copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { E2E_SKIP_NOTE, STATIC_CONCURRENCY, buildStamp, e2eNeeded, failureLine, heldBackRows, namesATestRow, planSequential, shortKey, shouldReuseStamp, runPool, shouldWriteStamp, splitRows, stampKey, outcomeLine, styleSummary } from "../lib/verify-plan.mjs";
import { createStyle } from "../lib/prompt.mjs";
import { loadReviewConfigFromBase } from "../lib/review.mjs";
import { fail, readCommandLine } from "./command-line.mjs";

const ROOT = process.cwd();
const TESTING_PATH = path.join(ROOT, "docs", "TESTING.md");
const { values: options } = readCommandLine("verify");
const strict = Boolean(options.strict);
const summaryFile = options["summary-file"];
const skippedScopes = options.skip ?? [];

if (!existsSync(TESTING_PATH)) {
  fail("verify", "docs/TESTING.md not found. It defines what to run — restore it.");
}

function tableCells(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return null;
  return trimmed
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll("\\|", "|"));
}

const lines = readFileSync(TESTING_PATH, "utf8").split("\n");
const checks = [];
const unconfigured = [];
const skippedInThisRun = [];
let inCommandsTable = false;

for (const line of lines) {
  const cells = tableCells(line);
  if (!cells || cells.length < 2) {
    inCommandsTable = false;
    continue;
  }
  const [scope, commandCell] = cells;
  if (/^command$/i.test(commandCell)) {
    inCommandsTable = true;
    continue;
  }
  if (!inCommandsTable || /^:?-+:?$/.test(scope)) continue;
  const cmd = commandCell.match(/^`([^`]+)`$/);
  if (skippedScopes.includes(scope)) skippedInThisRun.push(scope);
  else if (cmd) checks.push({ scope, command: cmd[1] });
  else unconfigured.push(scope);
}

const scopes = [...checks.map((check) => check.scope), ...skippedInThisRun, ...unconfigured];
const duplicateScopes = [...new Set(scopes.filter((scope, index) => scopes.indexOf(scope) !== index))];
if (duplicateScopes.length > 0) {
  fail("verify", `the docs/TESTING.md commands table names a scope twice (${duplicateScopes.join(", ")}); --skip and the summary go by scope, so each must be unique.`);
}

const unknownSkips = skippedScopes.filter((scope) => !skippedInThisRun.includes(scope));
if (unknownSkips.length > 0) {
  fail("verify", `--skip names no row of the docs/TESTING.md commands table: ${unknownSkips.join(", ")}.`);
}

if (checks.length === 0 && skippedInThisRun.length > 0) {
  fail("verify", "every runnable row of docs/TESTING.md was skipped with --skip; nothing to run.");
}
if (checks.length === 0) {
  fail(
    "verify",
    "no runnable commands in docs/TESTING.md. Fill the commands table (commands go in backticks) before relying on this script."
  );
}

// Rows left out with --skip run elsewhere (CI jobs of their own), so they still count as configured.
const hasTestRow = [...checks.map((check) => check.scope), ...skippedInThisRun].some(namesATestRow);
function warnWithoutTestRow() {
  if (hasTestRow) return;
  console.warn('WARN  sf verify: no test row is configured in docs/TESTING.md, so no tests were run. Put the test command in backticks in the "Unit tests" row.');
}

const force = Boolean(options.force);

function git(args, env = {}) {
  const res = spawnSync("git", args, { cwd: ROOT, encoding: "utf8", env: { ...process.env, ...env } });
  return res.status === 0 ? res.stdout.trim() : null;
}

function gitLines(args) {
  const output = git(args);
  return output === null ? null : output.split("\0").filter(Boolean);
}

// Files changed since the merge base (committed and uncommitted tracked changes) plus untracked files.
// Null when any git call is unavailable.
function changedSince(mergeBase) {
  const tracked = gitLines(["diff", "--name-only", "--no-renames", "-z", mergeBase]);
  const untracked = gitLines(["ls-files", "--others", "--exclude-standard", "-z"]);
  return tracked === null || untracked === null ? null : [...tracked, ...untracked];
}

const fullFlag = Boolean(options.full);
const keepGoing = Boolean(options["keep-going"]);
// Never fetches. A missing default base only means nothing is skipped; a base the caller named must resolve.
const mergeBase = git(["merge-base", "HEAD", options.base ?? "origin/main"]);
if (options.base && !mergeBase) {
  fail("verify", `cannot find a merge base with "${options.base}". Fetch the base branch or pass --base <ref>.`);
}

// Read from the merge base, like the tiers: a branch does not decide what its own run may skip. A merge base that is
// HEAD would be the branch's own config over a diff without its commits, so nothing is skipped then.
function baseVerifyConfig() {
  const { config, problems } = loadReviewConfigFromBase(mergeBase, ROOT);
  for (const problem of problems) console.warn(`WARN  harness.review.json on ${mergeBase}: ${problem}.`);
  return config.verify ?? {};
}
const maySkip = mergeBase !== null && mergeBase !== git(["rev-parse", "HEAD"]) && !fullFlag && !strict;
const { e2eScope, e2eUnaffected } = maySkip ? baseVerifyConfig() : {};
if (e2eUnaffected && !e2eScope) {
  console.warn("WARN  harness.review.json sets verify.e2eUnaffected without verify.e2eScope, so no row is skipped.");
}
if (e2eScope && !scopes.includes(e2eScope)) {
  console.warn(`WARN  harness.review.json: verify.e2eScope "${e2eScope}" names no row of the docs/TESTING.md commands table.`);
}
const changedFiles = checks.some((check) => check.scope === e2eScope) ? changedSince(mergeBase) : null;
const e2eSkipped = changedFiles !== null && !e2eNeeded(changedFiles, e2eUnaffected);
if (e2eSkipped) {
  const rowIndex = checks.findIndex((check) => check.scope === e2eScope);
  checks.splice(rowIndex, 1);
  console.log(`sf verify: skipping "${e2eScope}": ${E2E_SKIP_NOTE}. Use --full to run it.`);
  if (checks.length === 0) {
    fail("verify", "every runnable row of docs/TESTING.md was skipped; nothing to run.");
  }
}

// The hash of the tree as it is on disk now: tracked, modified and untracked files, built in a copy of the index
// so the real index is never touched.
function currentStampKey({ mergeBase, e2eSkipped }) {
  const indexPath = git(["rev-parse", "--path-format=absolute", "--git-path", "index"]);
  if (!indexPath || !existsSync(indexPath)) return null;
  const scratchDir = mkdtempSync(path.join(tmpdir(), "verify-index-"));
  try {
    const scratchIndex = path.join(scratchDir, "index");
    copyFileSync(indexPath, scratchIndex);
    const env = { GIT_INDEX_FILE: scratchIndex };
    if (git(["add", "-A"], env) === null) return null;
    const treeHash = git(["write-tree"], env);
    if (!treeHash) return null;
    return stampKey({ treeHash, nodeMajor: process.versions.node.split(".")[0], mergeBase: e2eSkipped ? mergeBase : null, e2eSkipped });
  } finally {
    rmSync(scratchDir, { recursive: true, force: true });
  }
}

const stampPath = (() => {
  const gitDir = git(["rev-parse", "--path-format=absolute", "--git-dir"]);
  return gitDir ? path.join(gitDir, "verify-stamp.json") : null;
})();

function readStamp() {
  if (!stampPath || !existsSync(stampPath)) return null;
  try {
    return JSON.parse(readFileSync(stampPath, "utf8"));
  } catch {
    return null;
  }
}

const stampsInUse = skippedScopes.length === 0 && stampPath !== null;
const keyAtStart = stampsInUse ? currentStampKey({ mergeBase, e2eSkipped }) : null;
if (shouldReuseStamp({ stamp: readStamp(), key: keyAtStart, force, skippedScopes })) {
  console.log(`sf verify: already verified on this tree (${shortKey(keyAtStart)}); use --force to run again.`);
  warnWithoutTestRow();
  process.exit(0);
}

function runRow({ scope, command }, { buffered }) {
  const started = Date.now();
  const finish = (status) => ({ scope, command, ok: status === 0, seconds: ((Date.now() - started) / 1000).toFixed(1) });
  if (!buffered) {
    console.log(`\n▶ ${scope}: ${command}`);
    return Promise.resolve(finish(spawnSync(command, { shell: true, stdio: "inherit", cwd: ROOT }).status));
  }
  return new Promise((resolve) => {
    const output = [];
    const child = spawn(command, { shell: true, cwd: ROOT });
    let settled = false;
    const settle = (status) => {
      if (settled) return;
      settled = true;
      resolve({ ...finish(status), output: Buffer.concat(output).toString() });
    };
    child.stdout.on("data", (chunk) => output.push(chunk));
    child.stderr.on("data", (chunk) => output.push(chunk));
    child.on("error", (error) => {
      output.push(Buffer.from(`could not run the command: ${error.message}\n`));
      settle(1);
    });
    child.on("close", settle);
  });
}

const rowGroups = splitRows(checks);
const resultByScope = new Map();
let staticResults = [];
if (rowGroups.parallel.length > 0) {
  console.log(`sf verify: running ${rowGroups.parallel.length} static rows in parallel (up to ${STATIC_CONCURRENCY} at a time); output follows when they finish.`);
  staticResults = await runPool(rowGroups.parallel, STATIC_CONCURRENCY, (row) => runRow(row, { buffered: true }));
  for (const result of staticResults) {
    process.stdout.write(`\n▶ ${result.scope}: ${result.command}\n${result.output}`);
    resultByScope.set(result.scope, result);
  }
}
const plan = planSequential({ staticResults, sequential: rowGroups.sequential, keepGoing });
if (plan.skipped.length > 0) {
  console.error(`\nsf verify: ${plan.failedStatic.join(", ")} failed, so ${plan.skipped.join(" and ")} did not start: a run with a failed row cannot pass. Fix it and rerun, or add --keep-going to run them anyway.`);
}
for (const row of plan.run) resultByScope.set(row.scope, await runRow(row, { buffered: false }));
const results = checks.filter((check) => resultByScope.has(check.scope)).map((check) => resultByScope.get(check.scope));

const summary = ["## Verification summary", "", "| Check | Command | Result | Time |", "|---|---|---|---|"];
for (const r of results) {
  summary.push(`| ${r.scope} | \`${r.command.replaceAll("|", "\\|")}\` | ${r.ok ? "PASS" : "FAIL"} | ${r.seconds}s |`);
}
for (const scope of skippedInThisRun) {
  summary.push(`| ${scope} | _skipped here (--skip)_ | SKIPPED | — |`);
}
summary.push(...heldBackRows(plan));
if (e2eSkipped) summary.push(`| ${e2eScope} | _skipped here: ${E2E_SKIP_NOTE}_ | SKIPPED | — |`);
for (const scope of unconfigured) {
  summary.push(`| ${scope} | _not configured_ | SKIPPED | — |`);
}
const out = createStyle(process.stdout);
const err = createStyle(process.stderr);
const passed = (text) => console.log(`\n${outcomeLine(text, out)}`);
console.log(`\n${styleSummary(summary, out).join("\n")}`);
if (summaryFile) appendFileSync(path.resolve(ROOT, summaryFile), `${summary.join("\n")}\n`);

const failed = results.filter((r) => !r.ok);
if (stampsInUse && stampPath) {
  const writeStamp = shouldWriteStamp({
    key: keyAtStart,
    keyAfterRun: currentStampKey({ mergeBase, e2eSkipped }),
    results,
    skippedScopes,
    unconfiguredScopes: unconfigured,
    heldBackScopes: plan.skipped,
  });
  if (writeStamp) {
    writeFileSync(stampPath, `${JSON.stringify(buildStamp({ key: keyAtStart, results }), null, 2)}\n`);
    console.log(`\nsf verify: stamped ${shortKey(keyAtStart)} as verified.`);
  }
}
if (failed.length > 0) {
  const line = failureLine({ failed: failed.length, ran: results.length, notStarted: plan.skipped.length });
  console.error(`\n${outcomeLine(line, err, failed.map(({ scope }) => scope))}`);
  process.exit(1);
}
if (unconfigured.length > 0 && strict) {
  console.error(
    `\nsf verify: --strict: ${unconfigured.length} row(s) not configured (${unconfigured.join(", ")}). ` +
      `Put a command in backticks, or delete the row if the project has no such check.`
  );
  process.exit(1);
}
if (unconfigured.length > 0) {
  passed(`sf verify: all ${results.length} configured check(s) passed; ${unconfigured.length} row(s) not configured yet.`);
} else {
  passed(`sf verify: all ${results.length} check(s) passed.`);
}
if (skippedInThisRun.length > 0) console.log(`sf verify: ${skippedInThisRun.length} row(s) skipped with --skip; this is not a full verify.`);
warnWithoutTestRow();
if (e2eSkipped) console.log(`sf verify: "${e2eScope}" was skipped (${E2E_SKIP_NOTE}); run with --full for a complete verify.`);
