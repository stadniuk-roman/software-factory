#!/usr/bin/env node
// Architecture conformance checker.
//
// Opt-in: reads arch.config.json at the repo root; exits 0 with a note when the config is absent or names no domain.
// Config schema and rules: lib/arch.mjs.

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { checkArchitecture, isDomainList, readTsconfigAliases } from "../lib/arch.mjs";
import { fail, readCommandLine } from "./command-line.mjs";

readCommandLine("check arch");

const ROOT = process.cwd();
const CONFIG_PATH = path.join(ROOT, "arch.config.json");

if (!existsSync(CONFIG_PATH)) {
  console.log("sf check arch: no arch.config.json found — architecture check skipped (opt-in).");
  console.log('Create one with "domains": [{ "name": "<domain>", "path": "<directory>" }] to enable enforcement.');
  process.exit(0);
}

let config;
try {
  config = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
} catch (err) {
  fail("check arch", `arch.config.json is not valid JSON: ${err.message}`);
}

const domains = config.domains ?? [];
if (!isDomainList(domains)) {
  fail("check arch", 'arch.config.json "domains" must be an array of { "name": string, "path": string }.');
}

const aliases = config.aliases ?? readTsconfigAliases(ROOT, (message) => console.warn(`WARN  ${message}`));

// Evaluated before the opt-out below, so a malformed "layers" or "shared" fails even while no domain is listed.
const { errors, warnings, filesChecked, domainCount } = checkArchitecture(ROOT, { ...config, domains }, aliases);

if (domainCount === 0) {
  console.log(
    "sf check arch: arch.config.json has no domains — architecture rules are NOT enforced.\n" +
      "Add the domains from ARCHITECTURE.md to arch.config.json to turn enforcement on."
  );
  process.exit(0);
}

for (const warning of warnings) console.warn(`WARN  ${warning}`);
for (const error of errors) console.error(`ERROR ${error}`);

if (errors.length > 0) {
  console.error(`\nsf check arch: ${errors.length} violation(s) across ${filesChecked} file(s).`);
  process.exit(1);
}
console.log(`sf check arch: OK (${filesChecked} file(s) in ${domainCount} domain(s), ${warnings.length} warning(s)).`);
