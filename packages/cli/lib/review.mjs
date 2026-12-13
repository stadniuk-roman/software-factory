// Risk tiers and pull request context shared by check-risk, check-intake and
// check-gates. Zero dependencies. Node 18+.
//
// harness.review.json maps path globs to a tier. A change takes the highest
// tier among its files: "high" if any file matches the high globs, "low" only
// when every file matches the low globs, otherwise "standard". Globs use the
// gitignore subset of policy.mjs ("!" re-includes).

import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { matchesAny, DEFAULT_POLICY } from "./policy.mjs";
import { STATIC_SCOPES } from "./verify-plan.mjs";

const REVIEW_FILE = "harness.review.json";
const TIERS = Object.freeze(["low", "standard", "high"]);
export const LARGE_PR_LABEL = "large-pr-approved";
export const GATE_CHANGE_LABEL = "gate-change-approved";

function deepFreeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

export const DEFAULT_REVIEW_CONFIG = deepFreeze({
  tiers: {
    low: {
      globs: ["/docs/", "*.md", "/test/", "/tests/", "__tests__/", "*.test.*", "*.spec.*"],
      gates: ["verify"],
      maxChangedLines: 800,
    },
    standard: {
      gates: ["verify", "review-agent"],
      maxChangedLines: 400,
    },
    high: {
      globs: [
        "/harness.guard.json",
        "/harness.review.json",
        "/.claude/",
        "/.github/workflows/",
        "CODEOWNERS",
      ],
      gates: ["verify", "review-agent", "review-adversarial", "human-approval"],
      maxChangedLines: 200,
    },
  },
  budgetExclude: [
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "Cargo.lock",
    "poetry.lock",
    "uv.lock",
    "Gemfile.lock",
    "composer.lock",
    "go.sum",
  ],
});

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isStringList = (value) => Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim() !== "");

function isRegexSource(value) {
  if (typeof value !== "string" || value.trim() === "") return false;
  try {
    new RegExp(value);
    return true;
  } catch {
    return false;
  }
}

// No real file has these names, so a pattern that matches one would leave E2E out for any change.
const CANARY_PATHS = ["zzcanary-9q7.zzx", "zzcanary-dir/zzcanary-9q7.zzx"];

const isNarrowPathPattern = (value) => isRegexSource(value) && !CANARY_PATHS.some((canary) => new RegExp(value).test(canary));

// Skipping one of these rows would let a local run pass without the unit tests or a static check.
const isSkippableScope = (value) => typeof value === "string" && value.trim() !== "" && !["Unit tests", ...STATIC_SCOPES].includes(value.trim());

// Product facts a repo may add; absent from the config unless the file sets a valid value.
const OPTIONAL_SECTIONS = {
  verify: {
    e2eScope: { isValid: isSkippableScope, expected: "the scope name of a docs/TESTING.md row other than Unit tests and the static rows" },
    e2eUnaffected: { isValid: (value) => Array.isArray(value) && value.every(isNarrowPathPattern), expected: "an array of regex strings, none matching every path" },
  },
};

// Parses the text of harness.review.json (null means no file: the defaults).
// A key that is invalid keeps its default and is reported; text that does not
// parse is ignored. check-docs turns the problems into errors, so a typo fails
// CI instead of silently changing the tiers. The returned config is a fresh
// copy that callers may change.
export function parseReviewConfig(text) {
  const problems = [];
  const config = structuredClone(DEFAULT_REVIEW_CONFIG);
  if (text === null) return { config, problems };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { config, problems: [`${REVIEW_FILE} does not parse as JSON (${err.message})`] };
  }
  if (!isPlainObject(raw)) return { config, problems: [`${REVIEW_FILE} must hold a JSON object`] };
  for (const key of Object.keys(raw)) {
    if (!["$comment", "tiers", "budgetExclude", ...Object.keys(OPTIONAL_SECTIONS)].includes(key)) problems.push(`unknown key "${key}"`);
  }
  if ("budgetExclude" in raw) {
    if (isStringList(raw.budgetExclude)) config.budgetExclude = raw.budgetExclude;
    else problems.push('"budgetExclude" must be an array of non-empty strings');
  }
  if ("tiers" in raw) {
    if (!isPlainObject(raw.tiers)) problems.push('"tiers" must be an object');
    else {
      for (const [tier, settings] of Object.entries(raw.tiers)) {
        if (!TIERS.includes(tier)) {
          problems.push(`unknown tier "${tier}" (use low, standard or high)`);
          continue;
        }
        if (!isPlainObject(settings)) {
          problems.push(`tier "${tier}" must be an object`);
          continue;
        }
        for (const [field, value] of Object.entries(settings)) {
          if (field === "globs" && tier !== "standard") {
            if (isStringList(value)) config.tiers[tier].globs = value;
            else problems.push(`"${tier}.globs" must be an array of non-empty strings`);
          } else if (field === "gates") {
            if (isStringList(value) && value.length > 0) config.tiers[tier].gates = value;
            else problems.push(`"${tier}.gates" must be a non-empty array of non-empty strings`);
          } else if (field === "maxChangedLines") {
            if (Number.isInteger(value) && value > 0) config.tiers[tier].maxChangedLines = value;
            else problems.push(`"${tier}.maxChangedLines" must be a positive integer`);
          } else if (field === "globs") {
            problems.push('standard has no globs: it is every change that no other tier claims');
          } else {
            problems.push(`unknown field "${tier}.${field}"`);
          }
        }
      }
    }
  }
  for (const [section, fields] of Object.entries(OPTIONAL_SECTIONS)) {
    if (!(section in raw)) continue;
    if (!isPlainObject(raw[section])) {
      problems.push(`"${section}" must be an object`);
      continue;
    }
    for (const [field, value] of Object.entries(raw[section])) {
      if (!Object.hasOwn(fields, field)) problems.push(`unknown field "${section}.${field}"`);
      else if (fields[field].isValid(value)) config[section] = { ...config[section], [field]: value };
      else problems.push(`"${section}.${field}" must be ${fields[field].expected}`);
    }
  }
  return { config, problems };
}

// The project's file, for check-docs and init.
export function loadReviewConfig(root) {
  const file = path.join(root, REVIEW_FILE);
  return parseReviewConfig(existsSync(file) ? readFileSync(file, "utf8") : null);
}

const FILE_ABSENT_ON_BASE = /does not exist|exists on disk, but not in|unknown revision|bad revision|invalid object name|Not a valid object name/i;

// The file as it is on the base branch: the checks judge a PR by the tiers it
// does not control, so a PR cannot reclassify itself. A base without the file
// (or an unreachable base, which the diff read reports) means the defaults.
export function loadReviewConfigFromBase(base, cwd = process.cwd()) {
  if (base.startsWith("-")) throw new Error(`invalid base "${base}": pass a branch or commit, not an option`);
  const res = spawnSync("git", ["show", `${base}:${REVIEW_FILE}`], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (res.status === 0) return parseReviewConfig(res.stdout);
  const reason = res.error ? res.error.message : (res.stderr ?? "").trim().split("\n")[0];
  const result = parseReviewConfig(null);
  if (!res.error && FILE_ABSENT_ON_BASE.test(res.stderr ?? "")) return result;
  result.problems.push(`cannot read ${REVIEW_FILE} on ${base}: ${reason}`);
  return result;
}

// Paths must be git-relative with "/" separators.
// Guardrail files (guard config, review config, workflows, harness scripts and
// hooks) are high whatever the config says.
export function classifyFile(config, relPath) {
  if (matchesAny(relPath, DEFAULT_POLICY.selfProtected) || matchesAny(relPath, config.tiers.high.globs)) return "high";
  if (matchesAny(relPath, config.tiers.low.globs)) return "low";
  return "standard";
}

export function classifyChange(config, paths) {
  const byTier = { low: [], standard: [], high: [] };
  for (const relPath of paths) byTier[classifyFile(config, relPath)].push(relPath);
  const tier = byTier.high.length > 0 ? "high" : byTier.standard.length > 0 ? "standard" : "low";
  return { tier, byTier };
}

// Added plus deleted lines of `git diff --numstat -z` output, without the
// paths matching `excludeGlobs` (lockfiles, generated docs). A binary file
// counts as one line.
export function countChangedLines(numstat, excludeGlobs = []) {
  let total = 0;
  const tokens = numstat.split("\0");
  for (let index = 0; index < tokens.length; index++) {
    const [added, deleted, ...nameParts] = tokens[index].split("\t");
    let file = nameParts.join("\t");
    if (nameParts.length > 0 && file === "") {
      file = tokens[index + 2] ?? "";
      index += 2;
    }
    if (!file || matchesAny(file, excludeGlobs)) continue;
    total += added === "-" && deleted === "-" ? 1 : (Number(added) || 0) + (Number(deleted) || 0);
  }
  return total;
}

// { body, labels } of the pull request in a GitHub event payload, or null
// outside a pull request event. The payload is the trusted source: never
// interpolate the body or labels through ${{ }} in a workflow run step.
export function readPullRequest(eventPath = process.env.GITHUB_EVENT_PATH) {
  if (!eventPath || !existsSync(eventPath)) return null;
  let event;
  try {
    event = JSON.parse(readFileSync(eventPath, "utf8"));
  } catch {
    return null;
  }
  const pullRequest = event?.pull_request;
  if (pullRequest === null || typeof pullRequest !== "object") return null;
  return {
    body: typeof pullRequest.body === "string" ? pullRequest.body.replace(/\r\n/g, "\n") : "",
    labels: (Array.isArray(pullRequest.labels) ? pullRequest.labels : []).map((label) => label?.name).filter((name) => typeof name === "string").map((name) => name.toLowerCase()),
  };
}

// The reason of an approved gate change, or null: it takes the label and a
// "Gate change: <reason>" line in the body.
export function gateChangeApproval(pullRequest) {
  if (!pullRequest?.labels.includes(GATE_CHANGE_LABEL)) return null;
  const visibleBody = pullRequest.body
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, "");
  const reason = visibleBody.match(/^Gate change:[ \t]*(\S.*)$/m)?.[1].trim();
  return reason && reason.replace(/\s/g, "").length >= 3 && !/^<.*>$/.test(reason) ? reason : null;
}
