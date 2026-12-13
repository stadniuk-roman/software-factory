import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { GIT_TEST_OPTIONS, makeTempDir, writeFile } from "./helpers/harness.mjs";
import {
  DEFAULT_REVIEW_CONFIG,
  loadReviewConfig,
  loadReviewConfigFromBase,
  parseReviewConfig,
  classifyFile,
  classifyChange,
  countChangedLines,
  readPullRequest,
  gateChangeApproval,
} from "../lib/review.mjs";

const config = DEFAULT_REVIEW_CONFIG;

test("classifyFile: docs and tests are low, guard config and workflows are high, the rest is standard", () => {
  const expected = {
    "docs/guide.md": "low",
    "README.md": "low",
    "src/a.test.ts": "low",
    "test/helpers.mjs": "low",
    "src/__tests__/a.js": "low",
    "src/app.ts": "standard",
    ".github/workflows/docs-check.yml": "high",
    "harness.guard.json": "high",
    "harness.review.json": "high",
    "scripts/check-docs.mjs": "standard",
    ".claude/commands/fix.md": "high",
    "src/payments/charge.ts": "standard",
    "db/migrations/001.sql": "standard",
    "src/author.ts": "standard",
  };
  for (const [file, tier] of Object.entries(expected)) assert.equal(classifyFile(config, file), tier, file);
});

test("guardrail files are high even when the config claims nothing is", () => {
  const nothingHigh = { ...DEFAULT_REVIEW_CONFIG, tiers: { ...DEFAULT_REVIEW_CONFIG.tiers, high: { ...DEFAULT_REVIEW_CONFIG.tiers.high, globs: ["/nothing/"] } } };
  for (const file of [".github/workflows/x.yml", "harness.guard.json", "harness.review.json", ".claude/agents/a.md", ".claude/settings.json"]) {
    assert.equal(classifyFile(nothingHigh, file), "high", file);
  }
  assert.equal(classifyFile(nothingHigh, "scripts/check-docs.mjs"), "standard");
});

test("classifyChange takes the highest tier; low only when every file is low; empty is low", () => {
  assert.equal(classifyChange(config, ["docs/a.md", "test/a.test.js"]).tier, "low");
  assert.equal(classifyChange(config, ["docs/a.md", "src/app.ts"]).tier, "standard");
  assert.equal(classifyChange(config, ["docs/a.md", ".github/workflows/x.yml"]).tier, "high");
  assert.equal(classifyChange(config, []).tier, "low");
  assert.deepEqual(classifyChange(config, ["docs/a.md", "src/app.ts"]).byTier.standard, ["src/app.ts"]);
});

test("a missing file means the defaults, without problems", () => {
  const { config: loaded, problems } = loadReviewConfig(makeTempDir());
  assert.deepEqual(loaded, DEFAULT_REVIEW_CONFIG);
  assert.deepEqual(problems, []);
});

test("a valid file overrides only the keys it sets", () => {
  const dir = makeTempDir();
  writeFile(dir, "harness.review.json", JSON.stringify({ tiers: { high: { maxChangedLines: 50, globs: ["/core/"] } } }));
  const { config: loaded, problems } = loadReviewConfig(dir);
  assert.deepEqual(problems, []);
  assert.equal(loaded.tiers.high.maxChangedLines, 50);
  assert.deepEqual(loaded.tiers.high.globs, ["/core/"]);
  assert.deepEqual(loaded.tiers.high.gates, DEFAULT_REVIEW_CONFIG.tiers.high.gates);
  assert.equal(loaded.tiers.low.maxChangedLines, DEFAULT_REVIEW_CONFIG.tiers.low.maxChangedLines);
});

test("invalid keys are reported and fall back to the default", () => {
  const dir = makeTempDir();
  writeFile(
    dir,
    "harness.review.json",
    JSON.stringify({
      extra: 1,
      budgetExclude: "lock",
      tiers: { urgent: {}, standard: { globs: ["x"] }, low: { maxChangedLines: -1, gates: [""] }, high: { color: "red" } },
    })
  );
  const { config: loaded, problems } = loadReviewConfig(dir);
  const text = problems.join("\n");
  assert.match(text, /unknown key "extra"/);
  assert.match(text, /"budgetExclude" must be an array/);
  assert.match(text, /unknown tier "urgent"/);
  assert.match(text, /standard has no globs/);
  assert.match(text, /"low\.maxChangedLines" must be a positive integer/);
  assert.match(text, /"low\.gates" must be a non-empty array/);
  assert.match(text, /unknown field "high\.color"/);
  assert.deepEqual(loaded, DEFAULT_REVIEW_CONFIG);
});

test("parseReviewConfig(null) is the defaults", () => {
  assert.deepEqual(parseReviewConfig(null), { config: DEFAULT_REVIEW_CONFIG, problems: [] });
});

test("loadReviewConfigFromBase reads the base branch's file, not the working tree's", () => {
  const dir = makeTempDir();
  const git = (...args) => spawnSync("git", [...GIT_TEST_OPTIONS, ...args], { cwd: dir, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  assert.deepEqual(loadReviewConfigFromBase("main", dir).config, DEFAULT_REVIEW_CONFIG, "no commit yet: defaults");
  writeFile(dir, "harness.review.json", JSON.stringify({ tiers: { high: { maxChangedLines: 50 } } }));
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "feature");
  writeFile(dir, "harness.review.json", JSON.stringify({ tiers: { high: { maxChangedLines: 99999 } } }));
  assert.equal(loadReviewConfigFromBase("main", dir).config.tiers.high.maxChangedLines, 50);
  assert.equal(loadReviewConfig(dir).config.tiers.high.maxChangedLines, 99999);
});

test("a file that does not parse is reported and ignored", () => {
  const dir = makeTempDir();
  writeFile(dir, "harness.review.json", "{ nope");
  const { config: loaded, problems } = loadReviewConfig(dir);
  assert.match(problems[0], /does not parse as JSON/);
  assert.deepEqual(loaded, DEFAULT_REVIEW_CONFIG);
});

test("the loaded config is a copy callers may change", () => {
  loadReviewConfig(makeTempDir()).config.tiers.high.globs.length = 0;
  assert.ok(DEFAULT_REVIEW_CONFIG.tiers.high.globs.length > 0);
});

test("countChangedLines sums added and deleted lines and skips excluded paths and counts a binary as one line", () => {
  const numstat = ["10\t2\tsrc/a.ts", "5000\t0\tpackage-lock.json", "300\t1\tdocs/generated/schema.md", "-\t-\timg.png", "3\t3\tweb/yarn.lock", "4\t0\ttest/we\"ird.js", ""].join("\0");
  assert.equal(countChangedLines(numstat, [...DEFAULT_REVIEW_CONFIG.budgetExclude, "/docs/generated/"]), 17);
});

function eventFile(payload) {
  const dir = makeTempDir();
  writeFile(dir, "event.json", JSON.stringify(payload));
  return path.join(dir, "event.json");
}

test("readPullRequest reads body and label names, normalizing CRLF", () => {
  const pullRequest = readPullRequest(eventFile({ pull_request: { body: "## What\r\nx", labels: [{ name: "a" }, { name: "b" }] } }));
  assert.deepEqual(pullRequest, { body: "## What\nx", labels: ["a", "b"] });
});

test("readPullRequest returns null outside a pull request event", () => {
  assert.equal(readPullRequest(eventFile({ ref: "refs/heads/main" })), null);
  assert.equal(readPullRequest(path.join(makeTempDir(), "missing.json")), null);
});

test("readPullRequest treats a null body as empty", () => {
  assert.deepEqual(readPullRequest(eventFile({ pull_request: { body: null } })), { body: "", labels: [] });
});

test("gateChangeApproval needs the label and a real reason line", () => {
  const reason = "Gate change: dropped the flaky e2e suite, tracked in TD-4";
  assert.equal(gateChangeApproval({ labels: ["gate-change-approved"], body: `x\n${reason}\n` }), "dropped the flaky e2e suite, tracked in TD-4");
  assert.equal(gateChangeApproval({ labels: [], body: reason }), null);
  assert.equal(gateChangeApproval({ labels: ["gate-change-approved"], body: "no reason here" }), null);
  assert.equal(gateChangeApproval({ labels: ["gate-change-approved"], body: "Gate change: <reason>" }), null);
  assert.equal(gateChangeApproval({ labels: ["gate-change-approved"], body: "<!-- Gate change: because -->" }), null);
  assert.equal(gateChangeApproval({ labels: ["gate-change-approved"], body: "<!-- unclosed\nGate change: hidden from reviewers\n" }), null);
  assert.equal(gateChangeApproval(null), null);
});

test("template harness.review.json equals the built-in default config", () => {
  const { $comment, ...installed } = JSON.parse(readFileSync(new URL("../../cli/templates/harness/harness.review.json", import.meta.url), "utf8"));
  assert.ok($comment, "keep the $comment documenting the syntax");
  assert.deepEqual(installed, DEFAULT_REVIEW_CONFIG);
});

test("loadReviewConfigFromBase rejects a base that git would parse as an option", () => {
  const dir = makeTempDir();
  const target = path.join(dir, "x");
  assert.throws(() => loadReviewConfigFromBase(`--output=${target}`, dir), /invalid base/);
  assert.equal(existsSync(target), false);
});

test("loadReviewConfigFromBase reports a failure other than an absent file", () => {
  const dir = makeTempDir();
  const git = (...args) => spawnSync("git", [...GIT_TEST_OPTIONS, ...args], { cwd: dir, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  writeFile(dir, "a.txt", "x");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  assert.deepEqual(loadReviewConfigFromBase("main", dir).problems, [], "file absent on base: defaults");
  const { config: loaded, problems } = loadReviewConfigFromBase("main", path.join(dir, "missing-dir"));
  assert.match(problems[0], /cannot read harness\.review\.json on main/);
  assert.deepEqual(loaded, DEFAULT_REVIEW_CONFIG);
});

test("verify.e2eScope is read as a non-empty row name", () => {
  assert.deepEqual(parseReviewConfig(JSON.stringify({ verify: { e2eScope: "Browser tests" } })).config.verify, { e2eScope: "Browser tests" });
  for (const e2eScope of ["", "  ", 3, ["Browser tests"], "Unit tests", "Lint", "Type check", "Spec coverage"]) {
    const { config: read, problems } = parseReviewConfig(JSON.stringify({ verify: { e2eScope } }));
    assert.equal(read.verify?.e2eScope, undefined);
    assert.match(problems.join("\n"), /"verify\.e2eScope" must be the scope name/);
  }
});

test("verify.e2eUnaffected is read as regex strings", () => {
  const valid = { verify: { e2eUnaffected: ["^tools/(?!e2e/)"] } };
  const read = parseReviewConfig(JSON.stringify(valid));
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.config.verify, valid.verify);
  const broken = parseReviewConfig(JSON.stringify({ verify: { e2eUnaffected: ["^ok/", "("], extra: 1 } }));
  assert.equal(broken.config.verify, undefined);
  assert.match(broken.problems.join("\n"), /"verify\.e2eUnaffected" must be an array of regex strings/);
  assert.match(broken.problems.join("\n"), /unknown field "verify\.extra"/);
  assert.match(parseReviewConfig(JSON.stringify({ verify: [] })).problems[0], /"verify" must be an object/);
});

test("verify.e2eUnaffected rejects patterns that match every path", () => {
  for (const pattern of [".*", "^", "a*", "|", "(?:)", ".", "/|^"]) {
    const { config: read, problems } = parseReviewConfig(JSON.stringify({ verify: { e2eUnaffected: ["^tools/", pattern] } }));
    assert.equal(read.verify, undefined, pattern);
    assert.match(problems[0], /"verify\.e2eUnaffected" must be/, pattern);
  }
  assert.deepEqual(parseReviewConfig(JSON.stringify({ verify: { e2eUnaffected: ["\\.md$", "^tools/(?!e2e/)"] } })).problems, []);
});

test("countChangedLines handles rename rows and counts the new path", () => {
  const numstat = ["31\t0\t", "big", "big2", "5\t1\tsrc/a.ts", "40\t0\t", "x", "package-lock.json", ""].join("\0");
  assert.equal(countChangedLines(numstat, DEFAULT_REVIEW_CONFIG.budgetExclude), 37);
});

test("budgetExclude is anchored: a nested docs/generated is counted, the root one is not", () => {
  const numstat = ["1\t0\tx/docs/generated/y", "7\t0\tdocs/generated/y", ""].join("\0");
  assert.equal(countChangedLines(numstat, ["/docs/generated/"]), 1);
});

test("classifyFile: guardrail directories are high in other letter cases", () => {
  assert.equal(classifyFile(config, ".GitHub/workflows/x.yml"), "high");
  assert.equal(classifyFile(config, ".Claude/settings.json"), "high");
});

test("readPullRequest tolerates malformed payloads", () => {
  assert.equal(readPullRequest(eventFile({ pull_request: "x" })), null);
  assert.deepEqual(readPullRequest(eventFile({ pull_request: { labels: "abc" } })).labels, []);
  assert.deepEqual(readPullRequest(eventFile({ pull_request: { labels: [null] } })).labels, []);
  assert.deepEqual(readPullRequest(eventFile({ pull_request: { labels: [{}, { name: "a" }] } })).labels, ["a"]);
});

test("an empty gates array is rejected, an empty globs array is allowed", () => {
  const { config: loaded, problems } = parseReviewConfig(JSON.stringify({ tiers: { low: { gates: [] }, high: { globs: [] } } }));
  assert.match(problems.join("\n"), /"low\.gates" must be a non-empty array/);
  assert.equal(problems.length, 1);
  assert.deepEqual(loaded.tiers.low.gates, DEFAULT_REVIEW_CONFIG.tiers.low.gates);
  assert.deepEqual(loaded.tiers.high.globs, []);
});

test("gateChangeApproval needs a reason of substance, on any line of the body", () => {
  assert.equal(gateChangeApproval({ labels: ["gate-change-approved"], body: "Gate change: ." }), null);
  assert.equal(
    gateChangeApproval({ labels: ["gate-change-approved"], body: "## What\nstuff\n\nGate change: removed flaky test\n\n## Why\nx" }),
    "removed flaky test"
  );
});

test("readPullRequest lowercases label names", () => {
  const pullRequest = readPullRequest(eventFile({ pull_request: { body: "", labels: [{ name: "Large-PR-Approved" }] } }));
  assert.deepEqual(pullRequest.labels, ["large-pr-approved"]);
});

test("countChangedLines counts a binary row as one line and a mode-only row as zero", () => {
  const numstat = ["-\t-\ta.png", "-\t-\tb.png", "0\t0\tscript.sh", ""].join("\0");
  assert.equal(countChangedLines(numstat, []), 2);
});

test("gateChangeApproval ignores a reason inside a code fence", () => {
  const labels = ["gate-change-approved"];
  assert.equal(gateChangeApproval({ labels, body: "```\nGate change: hidden\n```\n" }), null);
  assert.equal(gateChangeApproval({ labels, body: "~~~\nGate change: hidden\n~~~\n" }), null);
  assert.equal(gateChangeApproval({ labels, body: "```\nx\n```\nGate change: real reason\n" }), "real reason");
});
