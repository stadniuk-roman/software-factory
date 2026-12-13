// Proposes the format version 1 harness.guard.json that matches a legacy one (no "version"). sf init --update prints
// it; the file is guard-protected, so a human writes it.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BUILTIN_RULES, DEFAULT_POLICY, loadPolicy, POLICY_FILE, PROTECTED_FLOOR } from "./policy.mjs";

// Defaults that sf 0.9 did not have. A legacy list could not leave them out on purpose, so the proposal keeps them on
// instead of writing "!entry" for them.
const DEFAULTS_ADDED_IN_1_0 = new Set(["guard-package", "node_modules/sf-harness/", "node_modules/sf-harness-core/"]);

const LIST_KEYS = ["sensitivePaths", "protectedBranches", "selfProtected"];

function migrateList(key, entries) {
  const defaults = DEFAULT_POLICY[key];
  const alwaysOn = (entry) => DEFAULTS_ADDED_IN_1_0.has(entry) || (key === "selfProtected" && PROTECTED_FLOOR.includes(entry));
  return {
    list: [...defaults.filter((entry) => !entries.includes(entry) && !alwaysOn(entry)).map((entry) => `!${entry}`), ...entries.filter((entry) => !defaults.includes(entry))],
    addedDefaults: defaults.filter((entry) => !entries.includes(entry) && DEFAULTS_ADDED_IN_1_0.has(entry)),
  };
}

function migrateDeniedCommands(rules) {
  const listed = new Set(rules.filter((rule) => typeof rule === "string"));
  return {
    list: [...BUILTIN_RULES.filter((id) => !listed.has(id) && !DEFAULTS_ADDED_IN_1_0.has(id)).map((id) => `!${id}`), ...rules.filter((rule) => typeof rule === "object")],
    addedDefaults: BUILTIN_RULES.filter((id) => !listed.has(id) && DEFAULTS_ADDED_IN_1_0.has(id)),
  };
}

// Order matters only between a "!" re-include and another entry: the last match wins.
function flipsReInclude(before, after) {
  const position = new Map(after.map((entry, index) => [entry, index]));
  const kept = before.filter((entry) => position.has(entry));
  return kept.some((first, i) =>
    kept.slice(i + 1).some((second) => (first.startsWith("!") || second.startsWith("!")) && position.get(first) > position.get(second))
  );
}

// A legacy "!x" naming a default x was a re-include; version 1 reads it as removing x.
function sameEntries(before, after, addedDefaults) {
  const extra = new Set([...addedDefaults, ...PROTECTED_FLOOR]);
  const kept = new Set(after.filter((entry) => !extra.has(entry) || before.includes(entry)));
  return kept.size === new Set(before).size && before.every((entry) => kept.has(entry));
}

function loadProposal(proposed) {
  const directory = mkdtempSync(path.join(tmpdir(), "sf-guard-"));
  try {
    writeFileSync(path.join(directory, POLICY_FILE), JSON.stringify(proposed));
    return loadPolicy(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

// raw is a parsed legacy file that loadPolicy read without problems. Returns the proposed file, the defaults it turns
// on, the lists whose effect may differ (version 1 puts the defaults first and the last match wins, so a "!" entry can
// mean something else), and the problems loadPolicy finds in the proposal, if any.
export function proposeVersion1Guard(raw) {
  const proposed = {};
  for (const key of ["$schema", "$comment"]) if (Object.hasOwn(raw, key)) proposed[key] = raw[key];
  proposed.version = 1;
  const addedDefaults = [];
  for (const [key, value] of Object.entries(raw)) {
    if (!LIST_KEYS.includes(key) && key !== "deniedCommands") continue;
    const migrated = key === "deniedCommands" ? migrateDeniedCommands(value) : migrateList(key, value);
    proposed[key] = migrated.list;
    addedDefaults.push(...migrated.addedDefaults);
  }
  if (Object.hasOwn(raw, "acknowledged")) proposed.acknowledged = raw.acknowledged;
  const { policy, problems } = loadProposal(proposed);
  const checkByHand = LIST_KEYS.filter((key) => Object.hasOwn(raw, key) && (flipsReInclude(raw[key], policy[key]) || !sameEntries(raw[key], policy[key], addedDefaults)));
  return { proposed, addedDefaults, checkByHand, problems };
}
