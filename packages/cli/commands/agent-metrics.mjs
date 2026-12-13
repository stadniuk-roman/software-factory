#!/usr/bin/env node
// Agent metrics readout from git, plus merged pull requests when gh is
// available. Zero dependencies. Node 18+. Read-only.
//
//   sf metrics [--days 30] [--by-domain] [--json] [--no-gh]
//
// AI-attributed = an AI-Assisted: trailer or a Co-authored-by: naming a known
// AI tool (docs/SECURITY.md, "AI authorship and IP"). These are proxies for
// trend watching, not a performance review of people.

import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { domainMetrics } from "../lib/domain-metrics.mjs";
import {
  GIT_LOG_ARGS,
  parseCommits,
  summarizeCommits,
  summarizePullRequests,
  summarizeCiRuns,
  renderCiRunSummary,
  renderCommitSummary,
  renderPullRequestSummary,
} from "../lib/metrics.mjs";
import { fail, readCommandLine, requireGitRepository } from "./command-line.mjs";

const ROOT = process.cwd();
const { values: options } = readCommandLine("metrics");
const SECONDS_PER_DAY = 86400;
const PULL_REQUEST_LIMIT = 500;

const days = options.days === undefined ? 30 : Number(options.days);
if (!Number.isInteger(days) || days < 1) fail("metrics", `--days takes a whole number of days, 1 or more, got "${options.days}".`);
requireGitRepository("metrics");
// Tests pin the clock by overriding Date.now, so read the time only through Date.now().
const nowSeconds = Math.floor(Date.now() / 1000);
const windowStartIso = new Date((nowSeconds - days * SECONDS_PER_DAY) * 1000).toISOString();

const untilIso = new Date(nowSeconds * 1000).toISOString();
const gitResult = spawnSync("git", [...GIT_LOG_ARGS, `--since=${windowStartIso}`, `--until=${untilIso}`], {
  cwd: ROOT,
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
});
if (gitResult.error || gitResult.status !== 0) {
  const reason = (gitResult.error?.message ?? gitResult.stderr).trim().split("\n")[0].replace(/^fatal: |\.$/g, "");
  fail("metrics", `cannot read git history (${reason}). Run it in a repository with commits.`);
}
const shallowResult = spawnSync("git", ["rev-parse", "--is-shallow-repository"], { cwd: ROOT, encoding: "utf8" });
const shallowWarning = shallowResult.status === 0 && shallowResult.stdout.trim() === "true"
  ? "history is shallow: figures cover only the fetched commits; fetch more or use fetch-depth: 0"
  : null;
if (shallowWarning) console.error(`sf metrics: warning: ${shallowWarning}`);
const commits = parseCommits(gitResult.stdout);
const commitSummary = summarizeCommits(commits, { nowSeconds, days });

function fetchMergedPullRequests() {
  const since = windowStartIso.slice(0, 10);
  const result = spawnSync(
    "gh",
    ["pr", "list", "--state", "merged", "--limit", String(PULL_REQUEST_LIMIT), "--search", `merged:>=${since}`, "--json", "additions,deletions,reviews,labels"],
    { cwd: ROOT, encoding: "utf8" }
  );
  if (result.error || result.status !== 0) return { summary: null, reason: result.error?.code === "ENOENT" ? "gh is not installed" : "gh could not list pull requests (not logged in, or no GitHub remote)" };
  try {
    const listed = JSON.parse(result.stdout);
    return { summary: summarizePullRequests(listed), reason: null, truncated: listed.length >= PULL_REQUEST_LIMIT };
  } catch {
    return { summary: null, reason: "gh returned output that is not JSON" };
  }
}
const pullRequests = options["no-gh"] ? { summary: null, reason: "--no-gh was given" } : fetchMergedPullRequests();

function fetchCiRuns() {
  const since = windowStartIso.slice(0, 10);
  const result = spawnSync(
    "gh",
    ["run", "list", "--workflow", "harness-check", "--limit", String(PULL_REQUEST_LIMIT), "--created", `>=${since}`, "--json", "attempt,conclusion"],
    { cwd: ROOT, encoding: "utf8" }
  );
  if (result.error || result.status !== 0) return null;
  try {
    return summarizeCiRuns(JSON.parse(result.stdout));
  } catch {
    return null;
  }
}
const ciRuns = options["no-gh"] ? null : fetchCiRuns();

function domainSlices() {
  const configPath = path.join(ROOT, "arch.config.json");
  if (!existsSync(configPath)) return [];
  const domains = JSON.parse(readFileSync(configPath, "utf8")).domains ?? [];
  return domains.map((domain) => {
    const normalizedPath = path.posix.normalize(domain.path || ".").replace(/^\.\//, "").replace(/\/+$/, "");
    const prefix = normalizedPath === "." || normalizedPath === "" ? "" : `${normalizedPath}/`;
    const inDomain = commits.filter((commit) => commit.files.some((file) => file.path.startsWith(prefix)));
    const slice = summarizeCommits(inDomain, { nowSeconds, days });
    return { name: domain.name, slice, quality: domainMetrics(ROOT, { name: domain.name, path: domain.path }) };
  });
}
const pullRequestWarning = pullRequests.truncated ? `truncated at ${PULL_REQUEST_LIMIT} pull requests; narrow --days` : null;
if (pullRequestWarning) console.error(`sf metrics: warning: ${pullRequestWarning}`);

const domains = options["by-domain"] ? domainSlices() : [];

if (options.json) {
  console.log(JSON.stringify({ days, commits: commitSummary, pullRequests: pullRequests.summary, ciRuns, pullRequestsUnavailable: pullRequests.reason, warnings: [shallowWarning, pullRequestWarning].filter(Boolean), domains }, null, 2));
  process.exit(0);
}

const sections = [renderCommitSummary(commitSummary)];
for (const warning of [shallowWarning, pullRequestWarning]) if (warning) sections.push(`Warning: ${warning}.`);
sections.push(pullRequests.summary ? renderPullRequestSummary(pullRequests.summary) : `Pull request figures need gh: ${pullRequests.reason}. Run it where gh is logged in, or read them in the hosting UI.`);
if (ciRuns) sections.push(renderCiRunSummary(ciRuns));
if (options["by-domain"]) {
  if (domains.length === 0) {
    sections.push("No domains: add them to arch.config.json to slice the readout.");
  } else {
    const rows = domains.map(({ name, slice, quality }) => {
      const total = slice.groups.ai.commits + slice.groups.other.commits;
      return `| ${name} | ${total} | ${slice.groups.ai.commits} | ${quality.sourceFiles} | ${quality.testFiles} | ${quality.testRatio} | ${quality.todoCount} |`;
    });
    sections.push(["| Domain | Commits | AI-attributed | Source files | Test files | Test ratio | TODOs |", "|---|---|---|---|---|---|---|", ...rows].join("\n"));
  }
}
console.log(sections.join("\n\n"));
