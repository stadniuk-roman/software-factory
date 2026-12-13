import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { evaluate, loadPolicy } from "../lib/policy.mjs";

// A repo root holding a product's harness.guard.json, so the test checks a real policy, not the defaults.
const root = path.join(import.meta.dirname, "fixtures", "product-guard");
assert.ok(existsSync(path.join(root, "harness.guard.json")));
const loaded = loadPolicy(root);
const policy = loaded.policy ?? loaded;
const decide = (command) => evaluate(policy, { kind: "command", value: command }, { root }).decision;

// A re-run turns a red harness-check green without a record.
test("agents may not re-run CI", () => {
  for (const command of [
    "gh run rerun 44022178118",
    "gh run rerun 44022178118 --failed",
    "gh run rerun --job 133821467014",
    "gh api -X POST repos/o/r/actions/runs/44022178118/rerun",
    "gh api -X POST repos/o/r/actions/runs/44022178118/rerun-failed-jobs",
    "gh api --method POST repos/o/r/actions/jobs/133821467014/rerun",
    "curl -X POST https://api.github.com/repos/o/r/actions/runs/1/rerun",
    "bash -c 'gh run rerun 1'",
  ]) {
    assert.equal(decide(command), "deny", command);
  }
});

test("reading runs and their logs is allowed", () => {
  for (const command of ["gh run view 44022178118", "gh run list --limit 5", "gh run watch 1 --exit-status", "gh api repos/o/r/actions/runs/1/jobs"]) {
    assert.equal(decide(command), "allow", command);
  }
});

test("the metrics readout counts re-run, failed and cancelled harness-check runs", async () => {
  const { summarizeCiRuns, renderCiRunSummary } = await import("../lib/metrics.mjs");
  const summary = summarizeCiRuns([
    { attempt: 1, conclusion: "success" },
    { attempt: 2, conclusion: "success" },
    { attempt: 1, conclusion: "failure" },
    { attempt: 1, conclusion: "cancelled" },
  ]);
  assert.deepEqual(summary, { runs: 4, reRun: 1, failed: 1, cancelled: 1 });
  assert.match(renderCiRunSummary(summary), /Re-run \(attempt > 1\): 1/);
});
