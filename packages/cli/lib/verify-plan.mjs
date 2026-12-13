// Pure parts of sf verify: which rows run together, and when a stamp lets a run be skipped.

// Rows that are cheap to overlap. Unit tests and E2E are load-sensitive and never
// appear here: they run one after another, only after the static group has finished.
export const STATIC_SCOPES = [
  "Lint",
  "Type check",
  "Docs integrity",
  "Architecture rules",
  "Spec coverage",
  "Spec lifecycle (warnings)",
];

// Lint alone takes a 6 GB heap, so the static group runs through a small pool.
export const STATIC_CONCURRENCY = 4;

export async function runPool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

export function splitRows(rows, staticScopes = STATIC_SCOPES) {
  return {
    parallel: rows.filter((row) => staticScopes.includes(row.scope)),
    sequential: rows.filter((row) => !staticScopes.includes(row.scope)),
  };
}

// Fail fast: a run that already has a failed static row cannot pass, so the unit tests and the E2E
// suite, which take most of the time, do not start. keepGoing (--keep-going) runs them anyway, to see every failure at once.
export function planSequential({ staticResults, sequential, keepGoing }) {
  const failedStatic = staticResults.filter((result) => !result.ok).map((result) => result.scope);
  if (keepGoing || failedStatic.length === 0) return { run: sequential, skipped: [], failedStatic };
  return { run: [], skipped: sequential.map((row) => row.scope), failedStatic };
}

// The summary rows of the rows that were not started, and the closing failure line.
export function heldBackRows({ skipped, failedStatic }) {
  return skipped.map((scope) => `| ${scope} | _not started: ${failedStatic.join(", ")} failed_ | SKIPPED | — |`);
}

export function failureLine({ failed, ran, notStarted }) {
  return `sf verify: ${failed} of ${ran} check(s) failed${notStarted > 0 ? `; ${notStarted} row(s) not started` : ""}.`;
}

export const namesATestRow = (scope) => /\btests?\b/i.test(scope);

export const E2E_SKIP_NOTE = "diff touches only paths that cannot affect E2E";

// Paths, from the repository root, that cannot change what an E2E suite sees in any repo: Markdown only at the root,
// under docs/ or under .claude/. A repo names its E2E row in
// harness.review.json, verify.e2eScope, and adds its own patterns as regex strings in verify.e2eUnaffected.
const E2E_UNAFFECTED_PATTERNS = [/^docs\//, /^[^/]+\.md$/, /^\.claude\//, /^\.github\//];

function isPlainRepoPath(file) {
  if (typeof file !== "string" || file === "" || file.startsWith("/") || file.includes("\\") || file.includes("\0")) return false;
  return file.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

export function e2eNeeded(changedFiles, repoUnaffected = []) {
  if (!Array.isArray(changedFiles) || changedFiles.length === 0) return true;
  const patterns = [...E2E_UNAFFECTED_PATTERNS, ...repoUnaffected.map((source) => new RegExp(source))];
  const allUnaffected = changedFiles.every((file) => isPlainRepoPath(file) && patterns.some((pattern) => pattern.test(file)));
  return !allUnaffected;
}

export function stampKey({ treeHash, nodeMajor, mergeBase = null, e2eSkipped = false }) {
  return `${treeHash}|node${nodeMajor}|base:${mergeBase ?? "none"}|e2e:${e2eSkipped ? "skipped" : "run"}`;
}

export function shortKey(key) {
  return key.split("|")[0].slice(0, 12);
}

function isFullRun({ skippedScopes, unconfiguredScopes }) {
  return skippedScopes.length === 0 && unconfiguredScopes.length === 0;
}

// A run with any --skip neither reads nor writes a stamp; --force ignores an existing one.
export function shouldReuseStamp({ stamp, key, force, skippedScopes }) {
  if (force || skippedScopes.length > 0 || !key || !stamp) return false;
  return stamp.key === key;
}

export function shouldWriteStamp({ key, keyAfterRun, results, skippedScopes, unconfiguredScopes, heldBackScopes = [] }) {
  if (!key || key !== keyAfterRun) return false;
  // A held-back row is a row that did not run: a stamp would say the tree passed the whole table.
  if (heldBackScopes.length > 0) return false;
  if (!isFullRun({ skippedScopes, unconfiguredScopes })) return false;
  return results.length > 0 && results.every((result) => result.ok);
}

export function buildStamp({ key, results, now = new Date() }) {
  return {
    key,
    time: now.toISOString(),
    rows: results.map(({ scope, ok, seconds }) => ({ scope, ok, seconds })),
  };
}

// The console copy of the summary table, with the Result cell colored. The summary file keeps the plain table.
export function styleSummary(lines, style) {
  const paint = { PASS: style.green, FAIL: (text) => style.bold(style.red(text)), SKIPPED: style.dim };
  // Anchored to the last two cells: a scope cell is not escaped and could read "PASS" too.
  return lines.map((line) => line.replace(/\| (PASS|FAIL|SKIPPED) \|([^|]*\|)$/, (_, result, time) => `| ${paint[result](result)} |${time}`));
}

// The last line of a run: plain when colors are off, else marked, and a failure names its rows.
export function outcomeLine(text, style, failedScopes = []) {
  if (!style.enabled) return text;
  if (failedScopes.length === 0) return `${style.green("✔")} ${style.bold(text)}`;
  return `${style.red("✖")} ${style.bold(text)} ${style.dim(`(${failedScopes.join(", ")})`)}`;
}
