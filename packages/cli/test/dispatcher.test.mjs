import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { COMMANDS, COMMAND_HELP, resolveCommand } from "../command-table.mjs";

const CLI_ROOT = path.join(import.meta.dirname, "..");
const SF = path.join(CLI_ROOT, "bin", "sf.mjs");
const sf = (args, cwd) => spawnSync(process.execPath, [SF, ...args], { cwd, encoding: "utf8" });

test("every command maps to an existing module", () => {
  for (const [words, moduleName] of COMMANDS) {
    assert.ok(existsSync(path.join(CLI_ROOT, "commands", `${moduleName}.mjs`)), `${words} -> ${moduleName}.mjs missing`);
  }
});

test("no one-word command is the first word of a two-word command", () => {
  const oneWord = [...COMMANDS.keys()].filter((key) => !key.includes(" "));
  const firstWords = [...COMMANDS.keys()].filter((key) => key.includes(" ")).map((key) => key.split(" ")[0]);
  assert.deepEqual(oneWord.filter((word) => firstWords.includes(word)), []);
});

test("arguments are forwarded unchanged", () => {
  assert.deepEqual(resolveCommand(["verify", "--skip", "Unit tests", "--full"]), { moduleName: "verify", forwardedArgs: ["--skip", "Unit tests", "--full"] });
  assert.deepEqual(resolveCommand(["check", "specs", "--lifecycle"]), { moduleName: "check-specs", forwardedArgs: ["--lifecycle"] });
});

test("unknown and prototype words are refused as unknown commands", () => {
  for (const word of ["nope", "constructor", "toString", "maturity", "gardening-guard", "evals"]) {
    const result = sf([word], tmpdir());
    assert.equal(result.status, 2, word);
    assert.match(result.stderr, /unknown command/);
  }
});

test("the pre-commit hook runs its sibling commands in a repo with no scripts/ folder", () => {
  const repo = mkdtempSync(path.join(tmpdir(), "sf-hooks-"));
  spawnSync("git", ["init", "-q"], { cwd: repo });
  mkdirSync(path.join(repo, "docs"));
  writeFileSync(path.join(repo, "AGENTS.md"), "# Agents\n");
  const result = sf(["git-hooks", "pre-commit"], repo);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /Cannot find module|ENOENT.*scripts/);
});

const runModule = (moduleName, args, cwd) => spawnSync(process.execPath, [path.join(CLI_ROOT, "commands", `${moduleName}.mjs`), ...args], { cwd, encoding: "utf8" });
function repoWithUntestedSpec() {
  const repo = mkdtempSync(path.join(tmpdir(), "sf-specs-"));
  mkdirSync(path.join(repo, "docs", "product-specs"), { recursive: true });
  writeFileSync(path.join(repo, "docs", "product-specs", "badge.md"), "# Badge\n\nStatus: done\n\n- AC-1: the badge shows the count\n");
  return repo;
}

// 1-1-harness-extraction:AC-1
test("a check run through sf prints and exits the same as the command module run directly", () => {
  const repo = repoWithUntestedSpec();
  for (const [words, moduleName] of [[["check", "specs"], "check-specs"], [["check", "specs", "--lifecycle"], "check-specs"]]) {
    const throughSf = sf(words, repo);
    const direct = runModule(moduleName, words.slice(2), repo);
    assert.deepEqual(
      { status: throughSf.status, stdout: throughSf.stdout, stderr: throughSf.stderr },
      { status: direct.status, stdout: direct.stdout, stderr: direct.stderr },
      words.join(" ")
    );
  }
});

// 1-1-harness-extraction:AC-2
test("sf verify prints the same summary rows and results as the verify module run directly", () => {
  const repo = mkdtempSync(path.join(tmpdir(), "sf-verify-"));
  mkdirSync(path.join(repo, "docs"));
  writeFileSync(
    path.join(repo, "docs", "TESTING.md"),
    "| Scope | Command |\n|---|---|\n| Passing | `node -e \"process.exit(0)\"` |\n| Failing | `node -e \"process.exit(3)\"` |\n| Later | _fill in_ |\n"
  );
  const withoutTimes = (text) => text.replace(/\b\d+(?:\.\d+)?\s?m?s\b/g, "<time>");
  const throughSf = sf(["verify", "--keep-going"], repo);
  const direct = runModule("verify", ["--keep-going"], repo);
  assert.equal(throughSf.status, direct.status);
  assert.notEqual(throughSf.status, 0);
  assert.equal(withoutTimes(throughSf.stdout), withoutTimes(direct.stdout));
  assert.match(throughSf.stdout, /\| Passing \|/);
  assert.match(throughSf.stdout, /\| Failing \|/);
});
