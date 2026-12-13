import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync } from "node:fs";
import path from "node:path";
import { installedProject, makeTempDir, runNode, writeFile, GIT_TEST_OPTIONS } from "./helpers.mjs";

const NOW = 1_800_000_000;
const DAY = 86400;

// The fixed clock is a test-only preload: the public CLI takes no clock flag or variable.
const FIXED_CLOCK = `--import=data:text/javascript,${encodeURIComponent(`Date.now = () => ${NOW * 1000};`)}`;

function runMetrics(dir, args, { cwd = dir, env = {} } = {}) {
  return runNode(path.join(dir, "scripts", "agent-metrics.mjs"), { cwd, args, env: { ...env, NODE_OPTIONS: FIXED_CLOCK } });
}

function git(dir, args, epochSeconds) {
  const date = epochSeconds ? `${epochSeconds} +0000` : undefined;
  return spawnSync("git", [...GIT_TEST_OPTIONS, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) },
  });
}

function commitFile(dir, relPath, content, message, epochSeconds) {
  writeFile(dir, relPath, content);
  git(dir, ["add", "-A"], epochSeconds);
  const res = git(dir, ["commit", "-m", message], epochSeconds);
  assert.equal(res.status, 0, res.stderr);
}

function metricsFixture() {
  const dir = installedProject();
  git(dir, ["init", "-q", "-b", "main"]);
  commitFile(dir, "src/a.js", "1", "feat: a\n\nAI-Assisted: tool-a", NOW - 10 * DAY);
  commitFile(dir, "src/a.js", "2", "fix: a again", NOW - 5 * DAY);
  commitFile(dir, "src/b.js", "1", "feat: b", NOW - 3 * DAY);
  return dir;
}

test("agent-metrics splits AI-attributed and other commits", () => {
  const dir = metricsFixture();
  const res = runMetrics(dir, ["--no-gh"]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /\| AI-attributed \| 1 \|/);
  assert.match(res.stdout, /\| Other \| /);
});

test("agent-metrics --json exposes the same numbers", () => {
  const dir = metricsFixture();
  const parsed = JSON.parse(runMetrics(dir, ["--no-gh", "--json"]).stdout);
  assert.equal(parsed.commits.groups.ai.commits, 1);
  assert.equal(parsed.pullRequests, null);
});

test("agent-metrics says why the pull request figures are missing without gh", () => {
  const dir = metricsFixture();
  const res = runMetrics(dir, ["--no-gh"]);
  assert.match(res.stdout, /Pull request figures need gh/);
});

test("agent-metrics --days narrows the window", () => {
  const dir = metricsFixture();
  const parsed = JSON.parse(runMetrics(dir, ["--days", "4", "--no-gh", "--json"]).stdout);
  assert.equal(parsed.commits.groups.ai.commits, 0);
  assert.equal(parsed.commits.groups.other.commits, 1);
});

test("agent-metrics --by-domain slices commits and keeps the domain quality columns", () => {
  const dir = metricsFixture();
  writeFile(dir, "arch.config.json", JSON.stringify({ domains: [{ name: "src", path: "src" }] }));
  const res = runMetrics(dir, ["--no-gh", "--by-domain"]);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /\| src \| /);
});

test("agent-metrics outside a git repository says what to do", () => {
  const dir = installedProject();
  const res = runMetrics(dir, ["--no-gh"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /sf metrics: not inside a git repository/);
});

test("a bad --days value exits 2", () => {
  const dir = metricsFixture();
  assert.equal(runMetrics(dir, ["--days", "0"]).status, 2);
});

test("agent-metrics reads no incident records", () => {
  const dir = metricsFixture();
  writeFile(dir, "docs/incidents/a.md", "# A\n\n- AI-related: yes\n");
  const parsed = JSON.parse(runMetrics(dir, ["--no-gh", "--json"]).stdout);
  assert.ok(!("incidents" in parsed));
  assert.doesNotMatch(runMetrics(dir, ["--no-gh"]).stdout, /Incidents/);
});

test("a domain whose path is the repository root covers every commit", () => {
  const dir = metricsFixture();
  writeFile(dir, "arch.config.json", JSON.stringify({ domains: [{ name: "root", path: "." }, { name: "empty", path: "" }, { name: "src", path: "src" }] }));
  const parsed = JSON.parse(runMetrics(dir, ["--no-gh", "--json", "--by-domain"]).stdout);
  const totalCommits = parsed.commits.groups.ai.commits + parsed.commits.groups.other.commits;
  const slice = (name) => parsed.domains.find((domain) => domain.name === name).slice.groups;
  for (const name of ["root", "empty"]) assert.equal(slice(name).ai.commits + slice(name).other.commits, totalCommits, name);
  assert.equal(slice("src").ai.commits + slice("src").other.commits, 3);
});

test("agent-metrics warns when the history is shallow", () => {
  const source = metricsFixture();
  const clone = makeTempDir();
  const cloned = spawnSync("git", ["clone", "-q", "--depth", "1", `file://${source}`, clone], { encoding: "utf8" });
  assert.equal(cloned.status, 0, cloned.stderr);
  writeFile(clone, "scripts/placeholder", "");
  const res = runMetrics(source, ["--no-gh"], { cwd: clone });
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /history is shallow: figures cover only the fetched commits/);
  assert.match(res.stdout, /Warning: history is shallow/);
  const json = JSON.parse(runMetrics(source, ["--no-gh", "--json"], { cwd: clone }).stdout);
  assert.match(json.warnings[0], /history is shallow/);
  const full = runMetrics(source, ["--no-gh"]);
  assert.doesNotMatch(full.output, /shallow/);
});

function fakeGh(pullRequestCount) {
  const binDir = makeTempDir();
  const pullRequests = JSON.stringify(Array.from({ length: pullRequestCount }, () => ({ additions: 1, deletions: 1, reviews: [], labels: [] })));
  const ghPath = path.join(binDir, "gh");
  writeFile(binDir, "gh", `#!/bin/sh\necho '${pullRequests}'\n`);
  chmodSync(ghPath, 0o755);
  return binDir;
}

test("agent-metrics warns when gh returned exactly the 500 pull request limit", () => {
  const dir = metricsFixture();
  const env = { PATH: `${fakeGh(500)}${path.delimiter}${process.env.PATH}` };
  const res = runMetrics(dir, [], { env });
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /truncated at 500 pull requests; narrow --days/);
  assert.match(res.stdout, /Warning: truncated at 500 pull requests/);
  const under = runMetrics(dir, [], { env: { PATH: `${fakeGh(3)}${path.delimiter}${process.env.PATH}` } });
  assert.doesNotMatch(under.output, /truncated/);
});

test("agent-metrics --json says why pull requests are unavailable", () => {
  const dir = metricsFixture();
  const parsed = JSON.parse(runMetrics(dir, ["--no-gh", "--json"]).stdout);
  assert.equal(parsed.pullRequestsUnavailable, "--no-gh was given");
  const withGh = JSON.parse(runMetrics(dir, ["--json"], { env: { PATH: `${fakeGh(2)}${path.delimiter}${process.env.PATH}` } }).stdout);
  assert.equal(withGh.pullRequestsUnavailable, null);
  assert.equal(withGh.pullRequests.merged, 2);
});
