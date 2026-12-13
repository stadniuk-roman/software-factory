#!/usr/bin/env node
// Docs integrity checker. Zero dependencies. Node 18+.
//
// Errors (exit 1):
//   - AGENTS.md exceeds MAX_AGENTS_LINES
//   - dead relative markdown links
//   - orphaned docs (markdown under docs/ unreachable from AGENTS.md or any index.md)
//   - dead links in active exec plans (completed plans are history and not checked)
//   - harness.guard.json that does not parse or has unknown keys or rules
//   - harness.review.json that does not parse or has unknown keys
//   - harness.models.json that does not parse or has unknown keys, roles or models
//   - active docs/RATCHET.md rows that link no guard
// Warnings (exit 0):
//   - active exec plans with a stale or missing Last-updated header
//   - spec, design doc or decision Status: header disagreeing with its index row
//   - decision records not named NNNN-title.md, or with repeated or skipped numbers
//   - AGENTS.md table rows repeating a docs/TESTING.md command
//   - docs/SECURITY.md Agent boundaries rows with no enforcing control
//   - docs/RATCHET.md rows with a status other than active or retired
//   - task skills (.claude/skills/*/SKILL.md) without name, description or last-reviewed front matter
//     (last-reviewed is not asked of files .gitattributes marks linguist-vendored)
//   - code in a doc that names an sf command removed in 1.0.0 or a workflow file that does not exist

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { walkMarkdown, extractLinks, statusHeader, sectionBody, tableRows, frontMatter } from "../lib/markdown.mjs";
import { DEFAULT_POLICY, LEGACY_POLICY_NOTE, loadPolicy, POLICY_FILE } from "../lib/policy.mjs";
import { loadReviewConfig } from "../lib/review.mjs";
import { loadModelPolicy } from "../lib/models.mjs";
import { describeStaleReference, staleReferences } from "../lib/stale-references.mjs";
import { readCommandLine } from "./command-line.mjs";

readCommandLine("check docs");

const ROOT = process.cwd();
const MAX_AGENTS_LINES = 120;
const STALE_PLAN_DAYS = 30;

const errors = [];
const warnings = [];

function rel(p) {
  return path.relative(ROOT, p);
}

// --- 1. AGENTS.md line cap ---------------------------------------------------

const agentsPath = path.join(ROOT, "AGENTS.md");
if (!existsSync(agentsPath)) {
  errors.push("AGENTS.md missing at repo root. It is the agent entry point — restore it.");
} else {
  const lines = readFileSync(agentsPath, "utf8").split("\n").length;
  if (lines > MAX_AGENTS_LINES) {
    errors.push(
      `AGENTS.md is ${lines} lines (max ${MAX_AGENTS_LINES}). ` +
        `Move content into docs/ and leave a pointer; AGENTS.md is a map, not an encyclopedia.`
    );
  }
}

// --- 2. Dead links + reachability (BFS from AGENTS.md, every index.md and active plans)

const docsDir = path.join(ROOT, "docs");
const allDocs = existsSync(docsDir) ? walkMarkdown(docsDir) : [];
// exec-plans/ and design-docs/ are no longer scaffolded: their checks serve installs that still have them.
const activeDir = path.join(docsDir, "exec-plans", "active");
const completedDir = path.join(docsDir, "exec-plans", "completed");

// Active plans are discovered by listing active/, not via links, so they seed
// the walk and get their links checked.
const seeds = [
  agentsPath,
  ...allDocs.filter(
    (f) => path.basename(f) === "index.md" || f.startsWith(activeDir + path.sep)
  ),
].filter(existsSync);

const visited = new Set(seeds.map((s) => path.resolve(s)));
const queue = [...visited];

while (queue.length > 0) {
  const file = queue.shift();
  for (const { target, resolved } of extractLinks(file)) {
    if (!existsSync(resolved)) {
      errors.push(
        `Dead link in ${rel(file)}: "${target}" does not exist. ` +
          `Fix the path or create the missing file.`
      );
      continue;
    }
    if (resolved.endsWith(".md") && !visited.has(resolved)) {
      visited.add(resolved);
      queue.push(resolved);
    }
  }
}

const orphanExemptDirs = [activeDir, completedDir];

for (const doc of allDocs) {
  const resolved = path.resolve(doc);
  if (visited.has(resolved)) continue;
  if (path.basename(doc) === "TEMPLATE.md") continue;
  if (orphanExemptDirs.some((dir) => resolved.startsWith(dir + path.sep))) continue;
  errors.push(
    `Orphaned doc: ${rel(doc)} is not reachable from AGENTS.md or any index.md. ` +
      `Link it from the relevant index so agents can discover it.`
  );
}

// --- 3. Index completeness ----------------------------------------------------
// Every doc in an indexed directory must be listed in that directory's index.md.

const decisionsDir = path.join(docsDir, "decisions");
const indexedDirs = [
  path.join(docsDir, "design-docs"),
  path.join(docsDir, "product-specs"),
  decisionsDir,
];

const plainCell = (cell) => cell.replace(/[`*_]/g, "").trim().toLowerCase();

// Status column of each index table row, keyed by the doc its first link targets.
function indexStatuses(indexPath) {
  const statuses = new Map();
  for (const line of readFileSync(indexPath, "utf8").split("\n")) {
    const cells = line.trim().replace(/^\||\|$/g, "").split("|");
    if (!line.trim().startsWith("|") || cells.length < 2) continue;
    const [link] = extractLinks(indexPath, cells[0]);
    if (link) statuses.set(path.resolve(link.resolved), plainCell(cells[1]));
  }
  return statuses;
}

for (const dir of indexedDirs) {
  const indexPath = path.join(dir, "index.md");
  if (!existsSync(indexPath)) continue;
  const indexLinks = new Set(extractLinks(indexPath).map((link) => link.resolved));
  const statuses = indexStatuses(indexPath);
  for (const doc of walkMarkdown(dir)) {
    if (["index.md", "TEMPLATE.md"].includes(path.basename(doc))) continue;
    if (!indexLinks.has(path.resolve(doc))) {
      errors.push(
        `${rel(doc)} is not listed in ${rel(indexPath)}. ` +
          `Add a row with a status so the catalog stays complete.`
      );
      continue;
    }
    const docStatus = statusHeader(readFileSync(doc, "utf8"));
    const indexStatus = statuses.get(path.resolve(doc));
    if (docStatus && indexStatus && docStatus !== indexStatus) {
      warnings.push(
        `${rel(doc)} says "Status: ${docStatus}" but ${rel(indexPath)} lists it as "${indexStatus}". ` +
          `Make them agree; the doc's header is usually the one that was updated last.`
      );
    }
  }
}

// --- 4. Generated docs must carry a regeneration header ------------------------

const generatedDir = path.join(docsDir, "generated");
if (existsSync(generatedDir)) {
  for (const doc of walkMarkdown(generatedDir)) {
    if (path.basename(doc) === "README.md") continue;
    const head = readFileSync(doc, "utf8").slice(0, 500);
    if (!/GENERATED\s*—?\s*do not hand-edit/i.test(head)) {
      errors.push(
        `${rel(doc)} lacks the generated-file header. Start the file with ` +
          `"<!-- GENERATED — do not hand-edit. Regenerate: <command> -->".`
      );
    }
  }
}

// --- 5. Decision records are numbered NNNN-title.md, unique and gap-free (warn only)
// Numbers are permanent ids that other docs cite; a gap means a deleted record.

const ADR_FILE = /^(\d{4})-[a-z0-9][a-z0-9-]*\.md$/;
const pad = (n) => String(n).padStart(4, "0");

if (existsSync(decisionsDir)) {
  const byNumber = new Map();
  for (const entry of readdirSync(decisionsDir)) {
    if (!entry.endsWith(".md") || ["index.md", "TEMPLATE.md"].includes(entry)) continue;
    const match = entry.match(ADR_FILE);
    if (!match) {
      warnings.push(
        `docs/decisions/${entry} does not follow "NNNN-short-title.md". ` +
          `Rename it with the next free number so it can be cited by id.`
      );
      continue;
    }
    const number = Number(match[1]);
    byNumber.set(number, [...(byNumber.get(number) ?? []), entry]);
  }
  for (const [number, files] of byNumber) {
    if (files.length > 1) {
      warnings.push(
        `Decision number ${pad(number)} is used by ${files.sort().join(", ")}. Give the newer one the next free number.`
      );
    }
  }
  const highest = Math.max(0, ...byNumber.keys());
  for (let number = 1; number < highest; number++) {
    if (!byNumber.has(number)) {
      warnings.push(
        `Decision number ${pad(number)} is missing. Records are never deleted: restore it ` +
          `and mark it superseded instead.`
      );
    }
  }
}

// --- 6. Completed plans must not claim active status ---------------------------

if (existsSync(completedDir)) {
  for (const plan of walkMarkdown(completedDir)) {
    if (/^Status:\s*active/im.test(readFileSync(plan, "utf8"))) {
      warnings.push(
        `${rel(plan)} sits in completed/ but says "Status: active". ` +
          `Update the header to match its location.`
      );
    }
  }
}

// --- 7. Active plan freshness (warn only) ---

function gitLastCommitDate(file) {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%cs", "--", file], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

if (existsSync(activeDir)) {
  for (const plan of walkMarkdown(activeDir)) {
    const text = readFileSync(plan, "utf8");
    const m = text.match(/^Last-updated:\s*(\d{4}-\d{2}-\d{2})/m);
    if (!m) {
      warnings.push(
        `Active plan ${rel(plan)} has no "Last-updated: YYYY-MM-DD" header. ` +
          `Add one so staleness is detectable.`
      );
      continue;
    }
    const headerDate = new Date(m[1]);
    const gitDate = gitLastCommitDate(plan);
    if (gitDate && new Date(gitDate) > headerDate) {
      warnings.push(
        `Active plan ${rel(plan)}: Last-updated header (${m[1]}) is older than its ` +
          `last commit (${gitDate}). Update the header when you update the plan.`
      );
    }
    const ageDays = (Date.now() - headerDate.getTime()) / 86_400_000;
    if (ageDays > STALE_PLAN_DAYS) {
      warnings.push(
        `Active plan ${rel(plan)} last updated ${m[1]} (>${STALE_PLAN_DAYS} days ago). ` +
          `Finish it, update it, or move it out of active/.`
      );
    }
  }
}

// --- 8. Commands live in docs/TESTING.md only (warn only) ----------------------
// verify.mjs and CI run TESTING.md; a second copy in AGENTS.md drifts.

function tableCodeSpans(text) {
  const spans = new Set();
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("|")) continue;
    for (const m of line.matchAll(/`([^`]+)`/g)) spans.add(m[1].trim());
  }
  return spans;
}

const testingPath = path.join(docsDir, "TESTING.md");
if (existsSync(agentsPath) && existsSync(testingPath)) {
  const testingCommands = tableCodeSpans(readFileSync(testingPath, "utf8"));
  for (const command of tableCodeSpans(readFileSync(agentsPath, "utf8"))) {
    if (testingCommands.has(command)) {
      warnings.push(
        `AGENTS.md repeats \`${command}\` from docs/TESTING.md. Delete the AGENTS.md row: ` +
          `docs/TESTING.md is the single list verify and CI run, and two copies drift apart.`
      );
    }
  }
}

// --- 9. Guardrail policy must parse -------------------------------------------

// The file's own "!" entries in selfProtected (the defaults' re-includes, worktrees and plans, are intended), and the
// reasons a human recorded for some of them under "acknowledged".
function guardOptOuts(root) {
  try {
    const { selfProtected, acknowledged } = JSON.parse(readFileSync(path.join(root, POLICY_FILE), "utf8").replace(/^\uFEFF/, ""));
    const entries = Array.isArray(selfProtected) ? selfProtected : [];
    const optOuts = entries.filter((entry) => typeof entry === "string" && entry.startsWith("!") && !DEFAULT_POLICY.selfProtected.includes(entry));
    const reasons = acknowledged && typeof acknowledged === "object" && !Array.isArray(acknowledged) ? acknowledged : {};
    return { optOuts, acknowledged: Object.keys(reasons).filter((entry) => typeof reasons[entry] === "string" && reasons[entry].trim() !== "") };
  } catch {
    return { optOuts: [], acknowledged: [] };
  }
}

const guardPolicy = loadPolicy(ROOT);
for (const problem of guardPolicy.problems) {
  errors.push(
    `harness.guard.json: ${problem}. Fix it: until then the hooks apply the valid keys and use the built-in default ` +
      `for each invalid one (an invalid deniedCommands entry drops that whole key, custom regex rules included; ` +
      `a file that does not parse is ignored), and every call the guard would allow asks the human. ` +
      `Syntax: docs/SECURITY.md, "Guardrail policy".`
  );
}
if (guardPolicy.legacy) warnings.push(`harness.guard.json: ${LEGACY_POLICY_NOTE}. sf init --update prints the version 1 file for you to review.`);
// A file with problems is reported as errors above; its reasons silence nothing until it is fixed.
const { optOuts, acknowledged } = guardPolicy.problems.length > 0 ? { ...guardOptOuts(ROOT), acknowledged: [] } : guardOptOuts(ROOT);
for (const entry of optOuts.filter((optOut) => !acknowledged.includes(optOut))) {
  warnings.push(
    `harness.guard.json: selfProtected entry "${entry}" unprotects guardrail files (such as .claude/agents/ or hook scripts), ` +
      `so an agent can change them without asking. Remove it, or, if a human decided it, record why under "acknowledged": ` +
      `{ "${entry}": "<reason, who decided, when>" }.`
  );
}
for (const entry of acknowledged.filter((recorded) => !optOuts.includes(recorded))) {
  warnings.push(`harness.guard.json: "acknowledged" names "${entry}", which is not a "!" entry of selfProtected. Delete the stale reason.`);
}

for (const problem of loadReviewConfig(ROOT).problems) {
  errors.push(
    `harness.review.json: ${problem}. Fix it: until then the review checks use the built-in default for each invalid key ` +
      `(a file that does not parse is ignored). Syntax: the "$comment" in harness.review.json.`
  );
}

for (const problem of loadModelPolicy(ROOT).problems) {
  errors.push(
    `harness.models.json: ${problem}. Fix it: until then the model policy uses the built-in default for each invalid key ` +
      `(a file that does not parse is ignored), and every Agent call the policy would allow asks the human. ` +
      `Syntax: the "$comment" in harness.models.json; sf models check validates it.`
  );
}

// --- 10. Every agent boundary names its enforcing control (warn only) ---------

const securityPath = path.join(docsDir, "SECURITY.md");
const boundaries = existsSync(securityPath) ? sectionBody(readFileSync(securityPath, "utf8"), "Agent boundaries") : null;
const boundaryRows = (boundaries ?? "").split("\n").filter((line) => line.trim().startsWith("|")).slice(2);
for (const row of boundaryRows) {
  const cells = row.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.trim());
  if (!cells[1] || /^(-|—|_?fill in_?)$/i.test(cells[1])) {
    warnings.push(
      `docs/SECURITY.md Agent boundaries: "${cells[0]}" names no enforcing control. Name the hook, deny list, ` +
        `branch protection or CODEOWNERS rule that enforces it, or move the rule to Baseline rules.`
    );
  }
}

// --- 11. Task skills carry front matter and a review date (warn only) ---------
// Review age is not checked: comparing with today's date here would make a project
// warn only because time passed.

const skillsDir = path.join(ROOT, ".claude", "skills");
const isIsoDate = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text);

// Vendored files are overwritten on upgrade, so nobody can keep a review date in them.
function isVendored(file) {
  try {
    const output = execFileSync("git", ["check-attr", "-z", "linguist-vendored", "--", rel(file)], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return ["set", "true"].includes(output.split("\0")[2]);
  } catch {
    return false;
  }
}

if (existsSync(skillsDir)) {
  for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
    const skillFile = path.join(skillsDir, entry.name, "SKILL.md");
    if (!entry.isDirectory() || !existsSync(skillFile)) continue;
    const fields = frontMatter(readFileSync(skillFile, "utf8"));
    if (!fields?.name || !fields.description) {
      warnings.push(`${rel(skillFile)} has no front matter with name and description. Add both so Claude Code can load the skill.`);
      continue;
    }
    if (fields.name !== entry.name) {
      warnings.push(`${rel(skillFile)}: name "${fields.name}" does not match its directory "${entry.name}". Rename one so they agree.`);
    }
    const reviewed = fields["last-reviewed"];
    if (!reviewed) {
      if (!isVendored(skillFile)) warnings.push(`${rel(skillFile)} has no "last-reviewed: YYYY-MM-DD" front matter. Add it so a reader can tell how old the skill is.`);
    } else if (!isIsoDate(reviewed)) {
      warnings.push(`${rel(skillFile)}: last-reviewed "${reviewed}" is not a date. Use YYYY-MM-DD.`);
    }
  }
}

// --- 12. Every active ratchet row links its guard -------------------------------
// A dead link is reported by the link check above once RATCHET.md is reachable.

const ratchetPath = path.join(docsDir, "RATCHET.md");
if (existsSync(ratchetPath)) {
  const ratchetRows = tableRows(sectionBody(readFileSync(ratchetPath, "utf8"), "Ratchet") ?? "");
  for (const [date = "", failure = "", , linkCell = "", statusCell = ""] of ratchetRows) {
    if (plainCell(date).startsWith("example")) continue;
    const status = plainCell(statusCell);
    if (status === "active") {
      if (extractLinks(ratchetPath, linkCell).length === 0) {
        errors.push(
          `docs/RATCHET.md: active row "${failure}" links no guard. Link the test, hook, script or rule that now ` +
            `prevents it as a markdown link in the Link column, or mark the row retired.`
        );
      }
    } else if (status !== "retired") {
      warnings.push(`docs/RATCHET.md: row "${failure}" has status "${status}". Use active or retired.`);
    }
  }
}

// --- 12. Removed commands and missing workflows named in code (warn only) ----

for (const reference of staleReferences(ROOT)) {
  warnings.push(`${describeStaleReference(reference)}. Update or delete the mention: links are checked, backtick paths and commands are not.`);
}

// --- Report ------------------------------------------------------------------

for (const w of warnings) console.warn(`WARN  ${w}`);
for (const e of errors) console.error(`ERROR ${e}`);

if (errors.length > 0) {
  console.error(`\nsf check docs: ${errors.length} error(s), ${warnings.length} warning(s).`);
  process.exit(1);
}
console.log(`sf check docs: OK (${visited.size} docs reachable, ${warnings.length} warning(s)).`);
