import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommits, summarizeCommits, summarizePullRequests, GIT_LOG_ARGS } from "../lib/metrics.mjs";

const DAY = 86400;
const NOW = 1_800_000_000;

const record = ({ hash, parents = "p", at, message, stats = "" }) => `\x1e${hash}\x1f${parents}\x1f${at}\x1f${message}\x1f\n${stats}\n`;

test("parseCommits reads hash, parents, time, message, files and attribution", () => {
  const output =
    record({ hash: "aaa", at: NOW, message: "feat: x\n\nAI-Assisted: tool-a\n", stats: "3\t1\tsrc/a.js\n-\t-\timg.png" }) +
    record({ hash: "bbb", parents: "p1 p2", at: NOW, message: "Merge branch x\n" }) +
    record({ hash: "ccc", at: NOW, message: "fix: y\n\nCo-authored-by: Some Bot <b@x> claude\n" });
  const [first, merge, third] = parseCommits(output);
  assert.equal(first.hash, "aaa");
  assert.equal(first.isAiAssisted, true);
  assert.equal(first.changedLines, 4);
  assert.deepEqual(first.files.map((file) => file.path), ["src/a.js", "img.png"]);
  assert.equal(merge.isMerge, true);
  assert.equal(third.isAiAssisted, true);
});

test("a human commit with no trailer is not AI-assisted", () => {
  const [commit] = parseCommits(record({ hash: "aaa", at: NOW, message: "feat: x\n" }));
  assert.equal(commit.isAiAssisted, false);
});

const commit = (overrides) => ({
  hash: "h",
  isMerge: false,
  epochSeconds: NOW - DAY,
  message: "feat: x",
  files: [{ path: "a.js", changedLines: 10 }],
  changedLines: 10,
  isAiAssisted: false,
  ...overrides,
});

test("revert rate is counted against the group of the reverted commit", () => {
  const commits = [
    commit({ hash: "aaa1111", isAiAssisted: true }),
    commit({ hash: "bbb2222", isAiAssisted: false }),
    commit({ hash: "ccc3333", message: "Revert \"feat: x\"\n\nThis reverts commit aaa1111.", files: [{ path: "z.js", changedLines: 1 }] }),
  ];
  const { groups } = summarizeCommits(commits, { nowSeconds: NOW, days: 30 });
  assert.equal(groups.ai.commits, 1);
  assert.equal(groups.ai.reverted, 1);
  assert.equal(groups.other.commits, 1);
  assert.equal(groups.other.reverted, 0);
});

test("a squash commit that only lists a revert line in its body stays counted as work", () => {
  const commits = [
    commit({ hash: "aaa1111" }),
    commit({ hash: "ddd4444", message: "feat: squash of three changes\n\n* Revert \"feat: x\"\n\nThis reverts commit aaa1111." }),
  ];
  const { groups } = summarizeCommits(commits, { nowSeconds: NOW, days: 30 });
  assert.equal(groups.other.commits, 2);
  assert.equal(groups.other.reverted, 0);
});

test("a Reapply commit is left out of the work and a revert of it is attributed", () => {
  const commits = [
    commit({ hash: "aaa1111" }),
    commit({ hash: "eee5555", message: "Reapply \"feat: x\"\n\nThis reverts commit fff6666." }),
  ];
  const { groups } = summarizeCommits(commits, { nowSeconds: NOW, days: 30 });
  assert.equal(groups.other.commits, 1);
});

test("a commit is churned when a later commit touches its file within 14 days", () => {
  const commits = [
    commit({ hash: "a1", epochSeconds: NOW - 20 * DAY }),
    commit({ hash: "a2", epochSeconds: NOW - 10 * DAY }),
    commit({ hash: "a3", epochSeconds: NOW - 2 * DAY, files: [{ path: "other.js", changedLines: 1 }] }),
  ];
  const { groups } = summarizeCommits(commits, { nowSeconds: NOW, days: 30 });
  assert.equal(groups.other.commits, 3);
  assert.equal(groups.other.churned, 1);
  const farApart = [commit({ hash: "b1", epochSeconds: NOW - 25 * DAY }), commit({ hash: "b2", epochSeconds: NOW - 5 * DAY })];
  assert.equal(summarizeCommits(farApart, { nowSeconds: NOW, days: 30 }).groups.other.churned, 0);
});

test("commits outside the window and merge commits are left out", () => {
  const commits = [commit({ hash: "old", epochSeconds: NOW - 90 * DAY }), commit({ hash: "mrg", isMerge: true })];
  const { groups } = summarizeCommits(commits, { nowSeconds: NOW, days: 30 });
  assert.equal(groups.other.commits, 0);
});

test("size buckets split commits by changed lines", () => {
  const commits = [30, 120, 300, 900].map((changedLines, index) => commit({ hash: `s${index}`, changedLines, files: [{ path: `f${index}.js`, changedLines }] }));
  const { groups } = summarizeCommits(commits, { nowSeconds: NOW, days: 30 });
  assert.deepEqual(groups.other.sizeBuckets, { "1-50": 1, "51-200": 1, "201-400": 1, "over 400": 1 });
});

test("pull request summary counts zero-review merges, overrides and sizes", () => {
  const summary = summarizePullRequests([
    { additions: 10, deletions: 5, reviews: [{ state: "COMMENTED" }], labels: [{ name: "gate-change-approved" }] },
    { additions: 300, deletions: 200, reviews: [{ state: "APPROVED" }], labels: [] },
  ]);
  assert.equal(summary.merged, 2);
  assert.equal(summary.zeroReviewMerges, 1);
  assert.equal(summary.gateOverrides, 1);
  assert.deepEqual(summary.sizeBuckets, { "1-50": 1, "51-200": 0, "201-400": 0, "over 400": 1 });
});

test("the git log arguments request numstat and the record format", () => {
  assert.ok(GIT_LOG_ARGS.includes("--numstat"));
});
