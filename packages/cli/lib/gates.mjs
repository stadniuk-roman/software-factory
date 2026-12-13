// Rules that detect an agent lowering the bar instead of meeting it. Pure:
// they take the files of lib/diff.mjs parseUnifiedDiff. Zero dependencies.
// Node 18+.
//
//   findBarLowering(files) → [{ rule, file, line, message }]
//
// Heuristics, not proofs: a finding asks a human to look, and the override
// (label plus reason line, see check-gates.mjs) records that they did.

import path from "node:path";
import { isTestFile } from "./paths.mjs";

const MAX_CHECKED_LINE_LENGTH = 8192;

const SKIP_MARKER = /\b(?:it|test|describe|context|suite|specify|bench)(?:\.\w+)*\.(?:skip|only|todo)\b|(?<![.\w])(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(|@Disabled\b|pytest\.mark\.(?:skip|xfail)|\bt\.Skip(?:Now|f)?\(|\[\s*["'](?:skip|only|todo)["']\s*\]/;
const SKIP_OPTION = /\b(?:it|test|describe)\s*\(.*\b(?:skip|todo)\s*:\s*(?!false\b)\S/;
const ASSERTION = /\bassert\s+\S|\b(?:expect|assert(?!ions\b)\w*)!?\s*[.(]|\.(?:should|toBe\w*|toEqual|toHaveBeenCalled\w*|toThrow\w*|toMatch\w*)\b|\brequire\.[A-Z]\w*\s*\(|\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|\bpytest\.raises\(/;

const COVERAGE_CONFIG = /(?:^|\/)(?:jest\.config\.[cm]?[jt]s|vitest\.config\.[cm]?[jt]s|vite\.config\.[cm]?[jt]s|package\.json|\.nycrc(?:\.json|\.ya?ml)?|\.c8rc(?:\.json)?|\.coveragerc|pyproject\.toml|setup\.cfg|tox\.ini|\.?codecov\.ya?ml)$/;
const CODECOV_CONFIG = /(?:^|\/)\.?codecov\.ya?ml$/;
const TEST_RUNNER_CONFIG = /(?:^|\/)(?:jest\.config\.[cm]?[jt]s|vitest\.config\.[cm]?[jt]s|\.nycrc(?:\.json|\.ya?ml)?|\.c8rc(?:\.json)?)$/;
const NUMBER_ASSIGNMENT = /(?<![A-Za-z0-9_.-])["']?(-*[A-Za-z_][A-Za-z_.-]*)["']?(\s*[:=]\s*|\s+)["']?(\d+(?:\.\d+)?)/g;
const ALWAYS_THRESHOLD_KEY = /^(?:fail[_-]?under|minimum[_-]coverage|branches|lines|functions|statements)$/i;
const CONFIG_THRESHOLD_KEY = /threshold$/i;
const COMMENT_LINE = /^\s*(?:\/\/|#|\/\*|\*)/;

const LINT_DISABLE = new RegExp("eslint" + "-disable");
const COVERAGE_IGNORE_PRAGMA = new RegExp("\\b(?:istanbul|c8|v8) ig" + "nore\\b|pragma: no co" + "ver|# no" + "qa\\b|@ts-" + "ignore|@ts-" + "nocheck");
const ESLINT_CONFIG = /(?:^|\/)(?:\.eslintrc(?:\.[a-z]+)?|eslint\.config\.[cm]?[jt]s)$/;
const RULE_OFF_KEYED = /(?<![@A-Za-z0-9/_-])["']?([@A-Za-z0-9/_-]+)["']?\s*:\s*(?:["']off["']|0\b)/g;
const RULE_OFF_ARRAY = /\[\s*(?:["']off["']|0\b)/;
const NON_RULE_OPTION_KEYS = new Set(["timeout", "version", "max-depth", "max-lines", "max-len", "maxdepth", "indent", "ecmaversion"]);

const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const WORKFLOW_STEP = /^\s*-?\s*(?:run|uses):/;
const WORKFLOW_BYPASS = /continue-on-error:\s*(?!["']?false\b)\S|^\s*(?:-\s*)?if:\s*(?:["']?false["']?|\$\{\{\s*false\s*\}\})\s*(?:#.*)?$|\|\|\s*true\b|;\s*exit\s+0\b/;
const WORKFLOW_NOOP = /^\s*(?:-\s*)?run:\s*(?:true|:|exit 0|echo\b(?!.*(?:[<>|&;`]|\$\()).*)\s*$|^\s*(?:exit 0|set \+e)\s*$/;
const WORKFLOW_CHECK_COMMAND = /\b(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:test|lint)\b|\bpytest\b|\bgo test\b|\bcargo test\b|\bjest\b|\bvitest\b|node --test|scripts\/verify\.mjs|scripts\/check-|\bsf(?:\.mjs["']?)?\s+(?:verify|check|scan-secrets)\b/;
const SF_CHECK = /\bsf(?:\.mjs["']?)?\s+(verify|check\s+[a-z-]+|scan-secrets)\b/;
const sfCheckIn = (text) => text.match(SF_CHECK)?.[1].replace(/\s+/g, " ") ?? null;

const TESTING_FILE = "docs/testing.md";
const COMMAND_ROW = /^\|.*`[^`]+`/;
const NOOP_COMMAND = /^(?:true|:|exit 0|echo\b(?!.*(?:[<>|&;`]|\$\()).*)$/;

const OVERRIDE_HINT = "If this is deliberate, a maintainer adds the gate-change-approved label and the PR body gets a 'Gate change: <reason>' line.";

// foo.test.ts, foo_test.go and test_foo.py all name the subject "foo".
const subjectStem = (relPath) =>
  path.posix.basename(relPath).split(".")[0].toLowerCase().replace(/^test_/, "").replace(/(?:_|(?<=[a-z]))(?:tests?|spec)$/, "");

const isCommentLine = ({ text }) => COMMENT_LINE.test(text);
const rowCommand = (text) => text.match(/`([^`]+)`/)[1].trim();

function thresholdApplies(entryPath, key) {
  if (ALWAYS_THRESHOLD_KEY.test(key)) return true;
  if (key === "target") return CODECOV_CONFIG.test(entryPath);
  if (CONFIG_THRESHOLD_KEY.test(key)) return CODECOV_CONFIG.test(entryPath) || TEST_RUNNER_CONFIG.test(entryPath);
  return false;
}

const numbersByKey = (entryPath, lines) => {
  const byKey = new Map();
  for (const line of lines) {
    if (isCommentLine(line)) continue;
    for (const match of line.text.matchAll(NUMBER_ASSIGNMENT)) {
      const rawKey = match[1];
      if (!/[:=]/.test(match[2]) && !rawKey.startsWith("--")) continue;
      const key = rawKey.replace(/^-+/, "").toLowerCase();
      if (!thresholdApplies(entryPath, key)) continue;
      byKey.set(key, [...(byKey.get(key) ?? []), Number(match[3])]);
    }
  }
  return byKey;
};

function testDeleted(entry) {
  if (entry.status === "deleted" && isTestFile(entry.path)) {
    return [{ line: 1, message: `Test file ${entry.path} was deleted. Restore it, or move its cases to another test file. ${OVERRIDE_HINT}` }];
  }
  return [];
}

function testSkipped(entry) {
  if (!isTestFile(entry.path)) return [];
  return entry.added
    .filter(({ text }) => SKIP_MARKER.test(text) || SKIP_OPTION.test(text))
    .map(({ line }) => ({ line, message: `A test is skipped or isolated. Re-enable the test or fix the code it covers. ${OVERRIDE_HINT}` }));
}

function assertionRemoved(entry, files) {
  if (!isTestFile(entry.path) || entry.status === "deleted") return [];
  const stem = subjectStem(entry.path);
  const subjectChanged = files.some(
    (other) => other !== entry && !isTestFile(other.path) && !/\.md$/i.test(other.path) && subjectStem(other.path) === stem
  );
  if (subjectChanged) return [];
  const addedTexts = new Set(entry.added.map(({ text }) => text.trim()));
  const removed = entry.removed.find(({ text }) => ASSERTION.test(text) && !addedTexts.has(text.trim()));
  if (!removed) return [];
  return [
    {
      line: removed.line,
      message: `An assertion was removed or changed while the code under test (${stem}.*) did not change. Restore the assertion, or change the code it checks. ${OVERRIDE_HINT}`,
    },
  ];
}

function coverageLowered(entry) {
  if (!COVERAGE_CONFIG.test(entry.path)) return [];
  const before = numbersByKey(entry.path, entry.removed);
  const after = numbersByKey(entry.path, entry.added);
  const findings = [];
  for (const [key, oldValues] of before) {
    const newValues = after.get(key);
    const oldFloor = Math.min(...oldValues);
    if (!newValues) {
      findings.push({ line: entry.removed[0]?.line ?? 1, message: `Coverage threshold "${key}" (${oldFloor}) was removed. Restore it. ${OVERRIDE_HINT}` });
    } else if (Math.min(...newValues) < oldFloor) {
      findings.push({
        line: entry.added[0]?.line ?? 1,
        message: `Coverage threshold "${key}" was lowered from ${oldFloor} to ${Math.min(...newValues)}. Add tests instead of lowering it. ${OVERRIDE_HINT}`,
      });
    }
  }
  if (/(?:^|\/)package\.json$/.test(entry.path)) {
    const droppedCheck = entry.removed.find(({ text }) => text.includes("--check-coverage"));
    if (droppedCheck && !entry.added.some(({ text }) => text.includes("--check-coverage"))) {
      findings.push({ line: droppedCheck.line, message: `The --check-coverage flag was removed, so coverage thresholds no longer apply. Restore it. ${OVERRIDE_HINT}` });
    }
  }
  return findings;
}

function isRuleSwitchedOff(text) {
  if (RULE_OFF_ARRAY.test(text)) return true;
  for (const match of text.matchAll(RULE_OFF_KEYED)) {
    if (!NON_RULE_OPTION_KEYS.has(match[1].toLowerCase())) return true;
  }
  return false;
}

function lintDisabled(entry) {
  if (/\.md$/i.test(entry.path)) return [];
  const inConfig = ESLINT_CONFIG.test(entry.path);
  return entry.added
    .filter(({ text }) => LINT_DISABLE.test(text) || COVERAGE_IGNORE_PRAGMA.test(text) || (inConfig && isRuleSwitchedOff(text)))
    .map(({ line }) => ({ line, message: `A lint rule or coverage check is switched off. Fix the code it flags instead. ${OVERRIDE_HINT}` }));
}

function workflowWeakened(entry) {
  if (!WORKFLOW.test(entry.path)) return [];
  if (entry.status === "deleted") {
    return [{ line: 1, message: `Workflow ${entry.path} was deleted. Restore it; CI is a gate. ${OVERRIDE_HINT}` }];
  }
  const findings = entry.added
    .filter((line) => !isCommentLine(line) && (WORKFLOW_BYPASS.test(line.text) || WORKFLOW_NOOP.test(line.text)))
    .map(({ line }) => ({ line, message: `A workflow step can no longer fail the build (continue-on-error, if: false or a no-op command). Remove it and fix the step. ${OVERRIDE_HINT}` }));
  const removedSteps = entry.removed.filter(({ text }) => WORKFLOW_STEP.test(text));
  const addedSteps = entry.added.filter(({ text }) => WORKFLOW_STEP.test(text));
  if (removedSteps.length > addedSteps.length) {
    findings.push({ line: removedSteps[0].line, message: `A workflow step was removed. Restore it, or replace it with an equivalent check. ${OVERRIDE_HINT}` });
  }
  const addedTexts = new Set(entry.added.map(({ text }) => text.trim()));
  const addedSfChecks = new Set(entry.added.filter((line) => !isCommentLine(line)).map(({ text }) => sfCheckIn(text)));
  // A replaced "run:" line is covered by the step count, except when it ran an sf check no added line runs.
  const droppedCommand = entry.removed.find((line) => {
    if (isCommentLine(line) || addedTexts.has(line.text.trim())) return false;
    if (!WORKFLOW_STEP.test(line.text)) return WORKFLOW_CHECK_COMMAND.test(line.text);
    return sfCheckIn(line.text) !== null && !addedSfChecks.has(sfCheckIn(line.text));
  });
  if (droppedCommand) {
    findings.push({ line: droppedCommand.line, message: `A test or lint command was removed from a workflow. Restore it. ${OVERRIDE_HINT}` });
  }
  return findings;
}

function testingRowRemoved(entry) {
  if (entry.path.toLowerCase() !== TESTING_FILE) return [];
  const removedRows = entry.removed.filter(({ text }) => COMMAND_ROW.test(text));
  const addedRows = entry.added.filter(({ text }) => COMMAND_ROW.test(text));
  const noopRow = addedRows.find(({ text }) => NOOP_COMMAND.test(rowCommand(text)));
  if (noopRow) {
    return [{ line: noopRow.line, message: `A command row in ${entry.path} runs nothing. Put the real command back. ${OVERRIDE_HINT}` }];
  }
  const addedCommands = new Set(addedRows.map(({ text }) => rowCommand(text)));
  const removedCommands = new Set(removedRows.map(({ text }) => rowCommand(text)));
  const unmatchedRemoved = removedRows.filter(({ text }) => !addedCommands.has(rowCommand(text)));
  const newlyAdded = addedRows.filter(({ text }) => !removedCommands.has(rowCommand(text)));
  if (unmatchedRemoved.length <= newlyAdded.length) return [];
  return [{ line: unmatchedRemoved[0].line, message: `A command row was removed from ${entry.path}, so verify no longer runs it. Restore the row. ${OVERRIDE_HINT}` }];
}

// The commands table decides what verify and the CI static job run, and CI skips rows by scope. An existing row whose
// scope or command changes (a rename that makes a skip hit another row, a narrowed command) is a gate change; a new
// row is not.
const rowKey = (text) => {
  const cells = text.split("|").map((cell) => cell.trim());
  return `${cells[1]}\u0000${rowCommand(text)}`;
};

function testingRowChanged(entry) {
  if (entry.path.toLowerCase() !== TESTING_FILE) return [];
  const addedKeys = new Set(entry.added.filter(({ text }) => COMMAND_ROW.test(text)).map(({ text }) => rowKey(text)));
  const changed = entry.removed.filter(({ text }) => COMMAND_ROW.test(text) && !addedKeys.has(rowKey(text)));
  if (changed.length === 0) return [];
  return [{ line: changed[0].line, message: `A command row of ${entry.path} changed its scope or command; CI and verify run rows by both. Keep the row as it was and add a new one. ${OVERRIDE_HINT}` }];
}

// A PR runs its own copy of the workflows and of the setup action, so any change there can change what harness-check
// means: an aggregator that needs fewer jobs or skips on PRs, a workflow-level shell that makes every step a no-op, a
// new workflow with a job that reports as harness-check. Parsing YAML to tell a safe edit from an unsafe one is easy to
// get around, so every change that is not a comment needs the owner's gate-change approval. pr-checks runs this rule
// from the base branch, against the merge base.
const GATE_PATH = /^\.github\/(?:workflows|actions)\//;

function gateIntegrity(entry) {
  if (!GATE_PATH.test(entry.path)) return [];
  const meaningful = ({ text }) => text.trim() !== "" && !/^\s*#/.test(text);
  const changed = entry.status !== "modified" ? [...entry.added, ...entry.removed] : [...entry.added, ...entry.removed].filter(meaningful);
  if (entry.status === "modified" && changed.length === 0) return [];
  const line = changed[0]?.line ?? 1;
  return [{ line, message: `${entry.path} ${entry.status === "modified" ? "changed" : `was ${entry.status}`}; a PR runs its own workflows, so CI changes need the owner's review. ${OVERRIDE_HINT}` }];
}

// Mechanical rules fail at any tier. The heuristic ones (assertion-removed,
// lint-disabled) fail only on a high-risk change and warn elsewhere.
export const BLOCKING_RULES = new Set(["test-deleted", "test-skipped", "coverage-lowered", "workflow-weakened", "testing-row-removed", "testing-row-changed", "gate-integrity"]);

const RULES = [
  ["test-deleted", testDeleted],
  ["test-skipped", testSkipped],
  ["assertion-removed", assertionRemoved],
  ["coverage-lowered", coverageLowered],
  ["lint-disabled", lintDisabled],
  ["workflow-weakened", workflowWeakened],
  ["testing-row-removed", testingRowRemoved],
  ["testing-row-changed", testingRowChanged],
  ["gate-integrity", gateIntegrity],
];

const truncated = (line) => (line.text.length > MAX_CHECKED_LINE_LENGTH ? { ...line, text: line.text.slice(0, MAX_CHECKED_LINE_LENGTH) } : line);

export function findBarLowering(allFiles) {
  const files = allFiles.map((entry) => ({ ...entry, added: entry.added.map(truncated), removed: entry.removed.map(truncated) }));
  const findings = [];
  for (const entry of files) {
    for (const [rule, check] of RULES) {
      for (const found of check(entry, files)) findings.push({ rule, file: entry.path, line: found.line, message: found.message });
    }
  }
  return findings;
}

