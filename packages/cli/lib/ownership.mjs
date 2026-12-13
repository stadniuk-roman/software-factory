// Ownership map (docs/OWNERSHIP.md) and its coverage of high-risk files, used
// by check-risk. Zero dependencies. Node 18+.
//
// The "Owners" table lists, per load-bearing system, an owner and the path
// globs (in backticks, harness.guard.json syntax) the system covers.

import { spawnSync } from "node:child_process";
import { tableRows, sectionBody } from "./markdown.mjs";
import { matchesAny } from "./policy.mjs";
import { classifyFile } from "./review.mjs";

export const OWNERSHIP_FILE = "docs/OWNERSHIP.md";

// Rows of the Owners table: { system, owner, globs, designDoc }. The example row is skipped.
export function parseOwnership(text) {
  const body = sectionBody(text, "Owners");
  if (body === null) return [];
  return tableRows(body)
    .filter(([system = ""]) => system !== "" && !/^example/i.test(system.replace(/[`*_]/g, "")))
    .map(([system, owner = "", paths = "", designDoc = ""]) => ({
      system,
      owner,
      globs: [...paths.matchAll(/`([^`]+)`/g)].map((match) => match[1].trim()),
      designDoc,
    }));
}

// Paths of the files git tracks, as git prints them with -z.
export function trackedPaths(cwd = process.cwd()) {
  const res = spawnSync("git", ["ls-files", "-z"], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.error || res.status !== 0) {
    throw new Error(`cannot list tracked files (${res.error?.message ?? res.stderr.trim()}). Run it inside a git work tree.`);
  }
  return res.stdout.split("\0").filter(Boolean);
}

// Files the review config classifies high that no owner row's globs match. A
// row with an empty owner covers nothing.
export function unownedHighFiles(config, rows, files) {
  const ownedGlobs = rows.filter((row) => row.owner !== "").flatMap((row) => row.globs);
  return files.filter((file) => classifyFile(config, file) === "high" && !matchesAny(file, ownedGlobs));
}
