#!/usr/bin/env node
// Docs drift warnings for a branch. Zero dependencies. Node 18+. Warnings never fail.
//
// Usage: sf check drift [--base <git ref>]
// Base defaults to origin/$GITHUB_BASE_REF in PR CI, else origin/main.
//
// Warns when the branch changes a domain's structure without touching its
// docs. Structure means files added, deleted or renamed under the domain's
// path; edits inside existing files do not count (too noisy to be useful).
// A domain's docs are ARCHITECTURE.md plus the optional "docs" list on the
// domain in arch.config.json:
//   { "name": "billing", "path": "src/billing", "docs": ["docs/billing.md"] }
// Also warns when arch.config.json changes without ARCHITECTURE.md.
// Exits 2 when the base cannot be diffed.

import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fail, readCommandLine, requireGitRepository } from "./command-line.mjs";

const ROOT = process.cwd();
const CONFIG_PATH = path.join(ROOT, "arch.config.json");

const { values: options } = readCommandLine("check drift");
const base = options.base ?? `origin/${process.env.GITHUB_BASE_REF || "main"}`;
requireGitRepository("check drift");

function changedFiles() {
  const out = execFileSync("git", ["diff", "--name-status", "-M", `${base}...HEAD`], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [status, ...paths] = line.split("\t");
      return { status: status[0], paths };
    });
}

let changes;
try {
  changes = changedFiles();
} catch (err) {
  const reason = (err.stderr || err.message).trim().split("\n")[0].replace(/^fatal: |\.$/g, "");
  fail("check drift", `cannot diff against "${base}": ${reason}. Fetch the base branch or pass --base <ref>.`);
}

const touched = new Set(changes.flatMap((c) => c.paths));
const structural = changes.filter((c) => ["A", "D", "R"].includes(c.status));
const warnings = [];

if (touched.has("arch.config.json") && !touched.has("ARCHITECTURE.md")) {
  warnings.push({
    file: "arch.config.json",
    message: "arch.config.json changed but ARCHITECTURE.md did not. Keep the two in sync.",
  });
}

let domains = [];
if (existsSync(CONFIG_PATH)) {
  try {
    const configured = JSON.parse(readFileSync(CONFIG_PATH, "utf8")).domains ?? [];
    domains = Array.isArray(configured) ? configured.filter((d) => typeof d?.path === "string") : [];
  } catch (err) {
    warnings.push({ file: "arch.config.json", message: `arch.config.json is not valid JSON (${err.message}); domains not checked.` });
  }
}

for (const domain of domains) {
  const prefix = domain.path.replace(/^\.\//, "").replace(/\/?$/, "/");
  const moved = structural.filter((c) => c.paths.some((p) => p.startsWith(prefix)));
  if (moved.length === 0) continue;
  const docs = ["ARCHITECTURE.md", ...(domain.docs ?? [])];
  if (docs.some((doc) => touched.has(doc))) continue;
  const examples = moved.slice(0, 3).map((c) => `${c.status} ${c.paths.at(-1)}`);
  warnings.push({
    file: docs.at(-1),
    message:
      `domain "${domain.name}" gained, lost or renamed ${moved.length} file(s) ` +
      `(${examples.join(", ")}${moved.length > 3 ? ", ..." : ""}) but none of ${docs.join(", ")} changed. ` +
      `Update the docs if the structure or responsibilities moved; ignore if not.`,
  });
}

for (const w of warnings) {
  if (process.env.GITHUB_ACTIONS) console.log(`::warning file=${w.file}::${w.message}`);
  else console.warn(`WARN  ${w.message}`);
}
console.log(`sf check drift: ${warnings.length} warning(s) against ${base}.`);
