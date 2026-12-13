// Test helpers ported from harness-starter 3.4.0. A "script" a ported test names (scripts/<name>.mjs) runs as the sf
// command that replaced it.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";

export const REPO_ROOT = path.join(import.meta.dirname, "..", "..", "..", "..");
export const SF_BIN = path.join(REPO_ROOT, "packages", "cli", "bin", "sf.mjs");
const FIXTURES = path.join(REPO_ROOT, "packages", "cli", "test", "fixtures");
export const FIXTURE_PROJECT = path.join(FIXTURES, "harness-project");

const SF_WORDS = {
  verify: ["verify"],
  "check-arch": ["check", "arch"],
  "check-docs": ["check", "docs"],
  "check-specs": ["check", "specs"],
  "check-gates": ["check", "gates"],
  "check-intake": ["check", "intake"],
  "check-risk": ["check", "risk"],
  "check-drift": ["check", "drift"],
  "scan-secrets": ["scan-secrets"],
  "agent-metrics": ["metrics"],
  "git-hooks": ["git-hooks"],
  "claude-pretool-hook": ["hook", "pretool"],
  "claude-stop-hook": ["hook", "stop"],
};

// The contributor's global and system git config and a surrounding git hook's GIT_DIR must not change what the tests
// see. A test that needs a global config passes GIT_CONFIG_GLOBAL explicitly.
process.env.GIT_CONFIG_GLOBAL = devNull;
process.env.GIT_CONFIG_NOSYSTEM = "1";
delete process.env.GITHUB_EVENT_PATH;
// check-gates prints workflow annotations when it sees this; the tests that want them pass it explicitly.
delete process.env.GITHUB_ACTIONS;
for (const name of Object.keys(process.env)) {
  if (/^GIT_(?:CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)|DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)$/.test(name)) delete process.env[name];
}
process.env.SF_BIN = SF_BIN;

const CHILD_TIMEOUT_MS = 60_000;

export const GIT_TEST_OPTIONS = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false"];

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

export function makeTempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "harness-test-"));
  tempDirs.push(dir);
  return dir;
}

export function runNode(scriptPath, { cwd, args = [], input, env } = {}) {
  const script = scriptPath.match(/[\\/]scripts[\\/]([\w-]+)\.mjs$/)?.[1];
  const command = script && SF_WORDS[script] ? [SF_BIN, ...SF_WORDS[script]] : [scriptPath];
  // The timeout turns a child that never sees the end of its input into a failed test instead of a suite that hangs.
  const res = spawnSync(process.execPath, [...command, ...args], { cwd, input, encoding: "utf8", env: { ...process.env, ...env }, timeout: CHILD_TIMEOUT_MS });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, output: res.stdout + res.stderr };
}

// Fresh copy of a project with the harness installed; the starting point for checker tests.
export function installedProject() {
  const dir = makeTempDir();
  cpSync(FIXTURE_PROJECT, dir, { recursive: true });
  return dir;
}

// A private copy of sf whose policy module is replaced; returns the path of its pretool hook.
export function sfWithPolicy(policySource) {
  const root = makeTempDir();
  for (const part of ["packages/cli/bin", "packages/cli/commands", "packages/cli/command-table.mjs", "packages/cli/lib"]) {
    cpSync(path.join(REPO_ROOT, part), path.join(root, part), { recursive: true });
  }
  writeFile(root, "packages/cli/lib/policy.mjs", policySource);
  return path.join(root, "packages/cli/commands/claude-pretool-hook.mjs");
}

export function runScript(projectDir, scriptName, args = []) {
  return runNode(path.join(projectDir, "scripts", scriptName), { cwd: projectDir, args });
}

export function writeFile(dir, relPath, content) {
  const full = path.join(dir, relPath);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
}

export function readFile(dir, relPath) {
  return readFileSync(path.join(dir, relPath), "utf8");
}

export function appendLink(dir, relPath, linkText, target) {
  writeFile(dir, relPath, `${readFile(dir, relPath)}\n- [${linkText}](${target})\n`);
}
