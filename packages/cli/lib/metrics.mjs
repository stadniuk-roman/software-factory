// Metrics from git history and merged pull requests. Zero dependencies. Node 18+.

import { LARGE_PR_LABEL, GATE_CHANGE_LABEL } from "./review.mjs";

const CHURN_WINDOW_DAYS = 14;
const SECONDS_PER_DAY = 86400;
const SIZE_BUCKETS = [
  { label: "1-50", max: 50 },
  { label: "51-200", max: 200 },
  { label: "201-400", max: 400 },
  { label: "over 400", max: Infinity },
];
const AI_TRAILER = /^AI-Assisted:[ \t]*\S+/im;
const AI_COAUTHOR = /^Co-authored-by:.*\b(?:claude|copilot|codex|cursor|gemini|devin|aider)\b/im;
const REVERT_BODY = /^This reverts commit ([0-9a-f]{7,40})/im;
const REVERT_SUBJECT = /^(?:Revert|Reapply) "/;

const isRevertCommit = (commit) => REVERT_SUBJECT.test(commit.message.split("\n")[0]);

export const GIT_LOG_ARGS = ["log", "--numstat", "--no-renames", "--format=%x1e%H%x1f%P%x1f%ct%x1f%B%x1f"];

export function parseCommits(output) {
  return output
    .split("\x1e")
    .filter((record) => record.trim() !== "")
    .map((record) => {
      const [hash, parentText, epochText, message, statText = ""] = record.split("\x1f");
      const files = statText
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const [added, deleted, ...nameParts] = line.split("\t");
          return { path: nameParts.join("\t"), changedLines: (Number(added) || 0) + (Number(deleted) || 0) };
        });
      return {
        hash: hash.trim(),
        isMerge: parentText.trim().split(/\s+/).filter(Boolean).length > 1,
        epochSeconds: Number(epochText),
        message,
        files,
        changedLines: files.reduce((total, file) => total + file.changedLines, 0),
        isAiAssisted: AI_TRAILER.test(message) || AI_COAUTHOR.test(message),
      };
    });
}

const emptyBuckets = () => Object.fromEntries(SIZE_BUCKETS.map((bucket) => [bucket.label, 0]));
const bucketLabel = (changedLines) => SIZE_BUCKETS.find((bucket) => changedLines <= bucket.max).label;
const emptyGroup = () => ({ commits: 0, reverted: 0, withFiles: 0, churned: 0, sizeBuckets: emptyBuckets() });

function isChurned(commit, touchesByFile) {
  const windowEnd = commit.epochSeconds + CHURN_WINDOW_DAYS * SECONDS_PER_DAY;
  return commit.files.some((file) =>
    (touchesByFile.get(file.path) ?? []).some((touch) => touch.hash !== commit.hash && touch.epochSeconds > commit.epochSeconds && touch.epochSeconds <= windowEnd)
  );
}

export function summarizeCommits(commits, { nowSeconds, days }) {
  const windowStart = nowSeconds - days * SECONDS_PER_DAY;
  const work = commits.filter((commit) => !commit.isMerge && !isRevertCommit(commit));
  const revertedPrefixes = commits.filter(isRevertCommit).map((commit) => commit.message.match(REVERT_BODY)?.[1]).filter(Boolean);
  const touchesByFile = new Map();
  for (const commit of work) {
    for (const file of commit.files) {
      if (!touchesByFile.has(file.path)) touchesByFile.set(file.path, []);
      touchesByFile.get(file.path).push({ hash: commit.hash, epochSeconds: commit.epochSeconds });
    }
  }
  const groups = { ai: emptyGroup(), other: emptyGroup() };
  for (const commit of work.filter((entry) => entry.epochSeconds >= windowStart)) {
    const group = groups[commit.isAiAssisted ? "ai" : "other"];
    group.commits += 1;
    group.sizeBuckets[bucketLabel(commit.changedLines)] += 1;
    if (revertedPrefixes.some((prefix) => commit.hash.startsWith(prefix))) group.reverted += 1;
    if (commit.files.length > 0) {
      group.withFiles += 1;
      if (isChurned(commit, touchesByFile)) group.churned += 1;
    }
  }
  return { days, groups };
}

export function summarizePullRequests(pullRequests) {
  const sizeBuckets = emptyBuckets();
  for (const pullRequest of pullRequests) sizeBuckets[bucketLabel(pullRequest.additions + pullRequest.deletions)] += 1;
  const hasLabel = (pullRequest, name) => pullRequest.labels.some((label) => label.name === name);
  return {
    merged: pullRequests.length,
    sizeBuckets,
    zeroReviewMerges: pullRequests.filter((pullRequest) => !pullRequest.reviews.some((review) => review.state === "APPROVED")).length,
    gateOverrides: pullRequests.filter((pullRequest) => hasLabel(pullRequest, GATE_CHANGE_LABEL)).length,
    largePrApprovals: pullRequests.filter((pullRequest) => hasLabel(pullRequest, LARGE_PR_LABEL)).length,
  };
}

const percent = (part, whole) => (whole === 0 ? "n/a" : `${Math.round((part / whole) * 100)}%`);

export function renderCommitSummary(summary) {
  const { ai, other } = summary.groups;
  const row = (name, group) =>
    `| ${name} | ${group.commits} | ${percent(group.reverted, group.commits)} | ${percent(group.churned, group.withFiles)} |`;
  return [
    `Commits in the last ${summary.days} days (merge and revert commits left out). Churn: a later commit touched the same file within ${CHURN_WINDOW_DAYS} days.`,
    "",
    "| Group | Commits | Reverted | 14-day churn |",
    "|---|---|---|---|",
    row("AI-attributed", ai),
    row("Other", other),
    "",
    `Commit size (changed lines): ${SIZE_BUCKETS.map((bucket) => `${bucket.label}: ${ai.sizeBuckets[bucket.label] + other.sizeBuckets[bucket.label]}`).join(", ")}`,
  ].join("\n");
}

export function renderPullRequestSummary(summary) {
  return [
    `Merged pull requests: ${summary.merged}. Zero-review merges: ${summary.zeroReviewMerges}. Gate overrides (${GATE_CHANGE_LABEL}): ${summary.gateOverrides}. Large-PR approvals (${LARGE_PR_LABEL}): ${summary.largePrApprovals}.`,
    `Pull request size (changed lines): ${SIZE_BUCKETS.map((bucket) => `${bucket.label}: ${summary.sizeBuckets[bucket.label]}`).join(", ")}`,
  ].join("\n");
}

// harness-check runs from gh run list --json attempt,conclusion. A run with attempt above 1 was re-run, the usual way
// around a flaky test; agents may not re-run (ci-rerun rule), so this counts the human re-runs.
export function summarizeCiRuns(runs) {
  return {
    runs: runs.length,
    reRun: runs.filter((run) => run.attempt > 1).length,
    failed: runs.filter((run) => run.conclusion === "failure").length,
    cancelled: runs.filter((run) => run.conclusion === "cancelled").length,
  };
}

export function renderCiRunSummary(summary) {
  return `harness-check runs: ${summary.runs}. Re-run (attempt > 1): ${summary.reRun}. Failed: ${summary.failed}. Cancelled: ${summary.cancelled}.`;
}
