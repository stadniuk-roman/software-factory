#!/usr/bin/env node
// Spec checker. Zero dependencies. Node 18+.
//
// Default (coverage, exits 1 on failure): for every product spec with
// "Status: done", each criterion must be named by at least one test file as "<name>:<id>".
// <name> is the file name without .md (docs/product-specs/checkout.md → checkout:AC-2); a criterion is a list
// item starting with its id ("- AC-2: ..."). Criteria marked "[manual]" or "[retired]" are exempt.
// Coverage mode also fails on a spec status outside SPEC_STATUSES.
//
// Test files are recognized by name, for any language: *.test.* / *.spec.*,
// *_test.* / *_spec.*, test_*.py, and anything under a tests/, test/,
// __tests__/, spec/ or e2e/ directory.
//
// --lifecycle (warnings only, always exits 0):
//   - product specs without numbered acceptance criteria
//   - product specs with an unknown status, done without a Shipped: date,
//     or done over OUTCOME_DUE_DAYS ago with an empty Outcome section
//   - active exec plans without a Spec: header, or citing AC ids no linked spec defines

import { readFileSync, readdirSync, lstatSync, existsSync } from "node:fs";
import path from "node:path";
import { AC_ID, INLINE_LINK, walkMarkdown, stripCode, extractLinks, statusHeader, sectionBody } from "../lib/markdown.mjs";
import { TEST_FILE } from "../lib/paths.mjs";
import { readCommandLine } from "./command-line.mjs";

const { values: options } = readCommandLine("check specs");

const ROOT = process.cwd();
const SPECS_DIR = path.join(ROOT, "docs", "product-specs");
// No longer scaffolded: plan checks serve installs that still have exec-plans/.
const ACTIVE_PLANS_DIR = path.join(ROOT, "docs", "exec-plans", "active");
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage", "vendor", "docs"]);
const MAX_TEST_FILE_BYTES = 2_000_000;
const OUTCOME_DUE_DAYS = 30;
const SPEC_STATUSES = ["draft", "ready-for-dev", "in-progress", "in-review", "done", "superseded"];
// Characters that may continue a spec name, for "<name>:<id>" boundaries in test text.
const NAME_CHAR = String.raw`[\p{L}\p{N}_-]`;

const rel = (p) => path.relative(ROOT, p);

function specFiles() {
  if (!existsSync(SPECS_DIR)) return [];
  return walkMarkdown(SPECS_DIR).filter((f) => !["index.md", "TEMPLATE.md"].includes(path.basename(f)));
}

// --- Lifecycle mode ------------------------------------------------------------

function warnOutcomeDue(file, text, shipped, warnings) {
  const ageDays = (Date.now() - new Date(shipped).getTime()) / 86_400_000;
  if (Number.isNaN(ageDays)) {
    warnings.push(`${rel(file)} has an invalid Shipped date "${shipped}". Use a real YYYY-MM-DD date.`);
    return;
  }
  if (ageDays > OUTCOME_DUE_DAYS && !sectionBody(text, "Outcome")) {
    warnings.push(
      `${rel(file)} shipped ${shipped} (>${OUTCOME_DUE_DAYS} days ago) with no Outcome recorded. ` +
        `Fill "## Outcome": did the success signal move, and does the spec still hold?`
    );
  }
}

function checkSpecLifecycle(spec, text, warnings) {
  if (!stripCode(text).match(AC_ID)) {
    warnings.push(
      `${rel(spec)} has no numbered acceptance criteria. Number each criterion ` +
        `"AC-1: ...", "AC-2: ..." so plans and PRs can cite what they deliver.`
    );
  }
  const status = statusHeader(text);
  if (status && !SPEC_STATUSES.includes(status)) {
    warnings.push(`${rel(spec)} has unknown status "${status}". Use one of: ${SPEC_STATUSES.join(", ")}.`);
  }
  if (status !== "done") return;
  const shipped = text.match(/^Shipped:[ \t]*(\d{4}-\d{2}-\d{2})/m)?.[1];
  if (!shipped) {
    warnings.push(
      `${rel(spec)} is done but has no "Shipped: YYYY-MM-DD" header. ` +
        `Add the release date so the outcome review can be scheduled.`
    );
    return;
  }
  warnOutcomeDue(spec, text, shipped, warnings);
}

// Spec: header ties a plan to what it delivers: links to product specs or
// design docs plus the AC ids it covers, or "none — <reason>".
function checkPlanSpec(plan, text, warnings) {
  const header = text.match(/^Spec:[ \t]*(.*)$/m);
  if (!header) {
    warnings.push(
      `Active plan ${rel(plan)} has no "Spec:" header. Add "Spec: [name](../../product-specs/x.md) AC-1, AC-2" ` +
        `naming what it delivers, or "Spec: none — <reason>".`
    );
    return;
  }
  const value = stripCode(header[1]);
  const links = extractLinks(plan, value);
  if (links.length === 0) {
    if (!/^none\b/i.test(value.trim())) {
      warnings.push(
        `Active plan ${rel(plan)}: Spec: header links no spec or design doc. ` +
          `Link the file it implements, or write "Spec: none — <reason>".`
      );
    }
    return;
  }
  const definedIds = new Set();
  // Missing targets are reported as dead links by check-docs.
  for (const { resolved } of links) {
    if (!existsSync(resolved)) continue;
    for (const id of stripCode(readFileSync(resolved, "utf8")).match(AC_ID) ?? []) definedIds.add(id);
  }
  for (const id of new Set(value.replace(INLINE_LINK, "").match(AC_ID) ?? [])) {
    if (!definedIds.has(id)) {
      warnings.push(
        `Active plan ${rel(plan)} cites ${id}, which no linked spec defines. ` +
          `Fix the id, or add the criterion to the spec first.`
      );
    }
  }
}

if (options.lifecycle) {
  const warnings = [];
  for (const spec of specFiles()) checkSpecLifecycle(spec, readFileSync(spec, "utf8"), warnings);
  if (existsSync(ACTIVE_PLANS_DIR)) {
    for (const plan of walkMarkdown(ACTIVE_PLANS_DIR)) checkPlanSpec(plan, readFileSync(plan, "utf8"), warnings);
  }
  for (const w of warnings) console.warn(`WARN  ${w}`);
  console.log(`sf check specs: --lifecycle OK (${warnings.length} warning(s)).`);
  process.exit(0);
}

// --- Coverage mode (default) -----------------------------------------------------

function walk(dir, keep) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = lstatSync(full);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(entry)) out.push(...walk(full, keep));
    } else if (keep(full, st)) out.push(full);
  }
  return out;
}

const CRITERION = /^\s*[-*+]\s+(?:\*\*)?(AC-\d+)\b(.*)$/;

// Ids of the criteria a product spec defines that need a test.
function criteria(specFile) {
  const ids = new Set();
  for (const line of readFileSync(specFile, "utf8").split("\n")) {
    const m = line.match(CRITERION);
    if (m && !/\[(manual|retired)\]/i.test(m[2])) ids.add(m[1]);
  }
  return [...ids];
}

const errors = [];
// Old words fail closed: a spec written in the old format as "shipped" would otherwise leave coverage unseen.
const LEGACY_STATUSES = { shipped: "done", approved: "ready-for-dev" };
for (const file of specFiles()) {
  const status = statusHeader(readFileSync(file, "utf8"))?.replace(/[^\w-]+$/, "");
  if (status && !SPEC_STATUSES.includes(status)) {
    const hint = LEGACY_STATUSES[status] ? ` "${status}" is now "${LEGACY_STATUSES[status]}".` : "";
    errors.push(`${rel(file)} has status "${status}". Use one of: ${SPEC_STATUSES.join(", ")}.${hint}`);
  }
}

const specs = specFiles()
  .filter((file) => /^Status:[ \t]*done\b/im.test(readFileSync(file, "utf8")))
  .map((file) => ({ name: path.basename(file, ".md"), file, ids: criteria(file) }));

if (specs.length === 0 && errors.length === 0) {
  console.log("sf check specs: OK (no done specs).");
  process.exit(0);
}

const testText = walk(ROOT, (full, st) => {
  const relPath = path.relative(ROOT, full).split(path.sep).join("/");
  return st.isFile() && TEST_FILE.test(relPath) && st.size <= MAX_TEST_FILE_BYTES;
})
  .map((f) => readFileSync(f, "utf8"))
  .join("\n");

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const missing = [];
let total = 0;

for (const spec of specs) {
  for (const id of spec.ids) {
    total++;
    // AC-1 must not match AC-10.
    const reference = new RegExp(`(?<!${NAME_CHAR})${escapeRegExp(spec.name)}:${escapeRegExp(id)}(?!\\d)`, "u");
    if (!reference.test(testText)) {
      missing.push(
        `${rel(spec.file)}: ${id} has no test. Name it "${spec.name}:${id}" in the ` +
          `title or a comment of the test that proves it, or mark the criterion [manual] in the spec.`
      );
    }
  }
}

for (const e of errors) console.error(`ERROR ${e}`);
for (const m of missing) console.error(`ERROR ${m}`);
if (missing.length > 0) console.error(`\nsf check specs: ${missing.length} of ${total} done criteria untested.`);
if (errors.length > 0) console.error(`sf check specs: ${errors.length} spec problem(s).`);
if (missing.length > 0 || errors.length > 0) process.exit(1);
console.log(`sf check specs: OK (${total}/${total} criteria covered across ${specs.length} done spec(s)).`);
