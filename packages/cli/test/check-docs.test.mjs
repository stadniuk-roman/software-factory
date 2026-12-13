import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import { staleReferences } from "../lib/stale-references.mjs";
import { installedProject, makeTempDir, runScript, writeFile, readFile, appendLink } from "./helpers.mjs";

const checkDocs = (dir) => runScript(dir, "check-docs.mjs");

test("fresh install passes", () => {
  const res = checkDocs(installedProject());
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /sf check docs: OK/);
});

test("missing AGENTS.md is an error", () => {
  const dir = installedProject();
  rmSync(path.join(dir, "AGENTS.md"));
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /AGENTS\.md missing/);
});

test("AGENTS.md over 120 lines is an error", () => {
  const dir = installedProject();
  writeFile(dir, "AGENTS.md", readFile(dir, "AGENTS.md") + "filler\n".repeat(80));
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /AGENTS\.md is \d+ lines \(max 120\)/);
});

test("dead relative link is an error", () => {
  const dir = installedProject();
  appendLink(dir, "docs/SECURITY.md", "gone", "./does-not-exist.md");
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Dead link in docs\/SECURITY\.md: "\.\/does-not-exist\.md"/);
});

test("absolute URLs, anchors and mailto links are not checked", () => {
  const dir = installedProject();
  appendLink(dir, "docs/SECURITY.md", "web", "https://example.com/missing.md");
  appendLink(dir, "docs/SECURITY.md", "anchor", "#rules");
  appendLink(dir, "docs/SECURITY.md", "mail", "mailto:a@b.c");
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
});

test("link with anchor to an existing file passes", () => {
  const dir = installedProject();
  appendLink(dir, "docs/SECURITY.md", "testing rules", "TESTING.md#rules");
  assert.equal(checkDocs(dir).status, 0);
});

test("orphaned doc is an error", () => {
  const dir = installedProject();
  writeFile(dir, "docs/references/stripe.md", "# Stripe notes\n");
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Orphaned doc: docs\/references\/stripe\.md/);
});

test("doc linked from a reachable doc is not orphaned", () => {
  const dir = installedProject();
  writeFile(dir, "docs/references/stripe.md", "# Stripe notes\n");
  appendLink(dir, "docs/references/README.md", "Stripe", "stripe.md");
  assert.equal(checkDocs(dir).status, 0);
});

test("docs/bmad is checked like any other docs folder", () => {
  const dir = installedProject();
  writeFile(dir, "docs/bmad/implementation-artifacts/spec-1-1-badge.md", "# Badge\n");
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Orphaned doc: docs\/bmad\/implementation-artifacts\/spec-1-1-badge\.md/);
});

test("exec plans in active/ and completed/ are exempt from the orphan check", () => {
  const dir = installedProject();
  writeFile(dir, "docs/exec-plans/completed/old.md", "Status: completed\n");
  assert.equal(checkDocs(dir).status, 0);
});

test("design doc missing from its index is an error even when reachable elsewhere", () => {
  const dir = installedProject();
  writeFile(dir, "docs/design-docs/caching.md", "# Caching\n");
  appendLink(dir, "docs/SECURITY.md", "caching", "design-docs/caching.md");
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /docs\/design-docs\/caching\.md is not listed in docs\/design-docs\/index\.md/);
});

test("generated doc without the regeneration header is an error", () => {
  const dir = installedProject();
  writeFile(dir, "docs/generated/schema.md", "# Schema\n");
  appendLink(dir, "docs/generated/README.md", "schema", "schema.md");
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /docs\/generated\/schema\.md lacks the generated-file header/);
});

test("generated doc with the header passes", () => {
  const dir = installedProject();
  writeFile(dir, "docs/generated/schema.md", "<!-- GENERATED — do not hand-edit. Regenerate: npm run gen -->\n# Schema\n");
  appendLink(dir, "docs/generated/README.md", "schema", "schema.md");
  assert.equal(checkDocs(dir).status, 0);
});

test("completed plan still marked active is a warning, not an error", () => {
  const dir = installedProject();
  writeFile(dir, "docs/exec-plans/completed/done.md", "Status: active\n");
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /WARN\s+docs\/exec-plans\/completed\/done\.md sits in completed\//);
});

test("active plan without Last-updated header is a warning", () => {
  const dir = installedProject();
  writeFile(dir, "docs/exec-plans/active/feature.md", "# Feature\n");
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /has no "Last-updated: YYYY-MM-DD" header/);
});

test("stale active plan is a warning", () => {
  const dir = installedProject();
  writeFile(dir, "docs/exec-plans/active/feature.md", "Last-updated: 2000-01-01\n");
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /last updated 2000-01-01 \(>30 days ago\)/);
});

test("reference-style links count for reachability", () => {
  const dir = installedProject();
  writeFile(dir, "docs/references/stripe.md", "# Stripe\n");
  writeFile(dir, "docs/references/README.md", readFile(dir, "docs/references/README.md") + "\n[Stripe][s]\n\n[s]: stripe.md\n");
  assert.equal(checkDocs(dir).status, 0);
});

test("links inside fenced code blocks and inline code are ignored", () => {
  const dir = installedProject();
  writeFile(
    dir,
    "docs/SECURITY.md",
    readFile(dir, "docs/SECURITY.md") + "\n```md\n[example](not-real.md)\n```\n\nInline: `[x](also-not-real.md)`\n"
  );
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
});

test("dead reference-style link is an error", () => {
  const dir = installedProject();
  writeFile(dir, "docs/SECURITY.md", readFile(dir, "docs/SECURITY.md") + "\n[gone][g]\n\n[g]: ./gone.md\n");
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Dead link in docs\/SECURITY\.md: "\.\/gone\.md"/);
});

test("links with titles, angle brackets and encoded spaces are resolved", () => {
  const dir = installedProject();
  writeFile(dir, "docs/references/my notes.md", "# Notes\n");
  writeFile(dir, "docs/references/other.md", "# Other\n");
  writeFile(
    dir,
    "docs/references/README.md",
    readFile(dir, "docs/references/README.md") +
      '\n- [notes](my%20notes.md "Notes")\n- [other](<other.md>)\n'
  );
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
});

test("leading slash links resolve from the repo root", () => {
  const dir = installedProject();
  appendLink(dir, "docs/references/README.md", "security", "/docs/SECURITY.md");
  assert.equal(checkDocs(dir).status, 0);
  appendLink(dir, "docs/references/README.md", "missing", "/docs/NOPE.md");
  assert.match(checkDocs(dir).stderr, /Dead link in docs\/references\/README\.md: "\/docs\/NOPE\.md"/);
});

test("unclosed code fence does not hide the rest of the file", () => {
  const dir = installedProject();
  writeFile(dir, "docs/SECURITY.md", readFile(dir, "docs/SECURITY.md") + "\n```\n[gone](gone.md)\n");
  assert.equal(checkDocs(dir).status, 1);
});

test("TEMPLATE.md in an indexed directory needs no index row", () => {
  const dir = installedProject();
  writeFile(dir, "docs/design-docs/TEMPLATE.md", "# Design: <title>\n");
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
});

test("fresh install ships a product spec template", () => {
  const dir = installedProject();
  assert.match(readFile(dir, "docs/product-specs/TEMPLATE.md"), /^## Acceptance criteria/m);
  assert.match(readFile(dir, "docs/exec-plans/TEMPLATE.md"), /^Spec:/m);
});

const activePlan = (specLine) => `# Feature\n\nLast-updated: 2999-01-01\nStatus: active\n${specLine}\n`;

test("Spec header linking a missing file is an error", () => {
  const dir = installedProject();
  writeFile(dir, "docs/exec-plans/active/feature.md", activePlan("Spec: [checkout](../../product-specs/gone.md)"));
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Dead link in docs\/exec-plans\/active\/feature\.md: "\.\.\/\.\.\/product-specs\/gone\.md"/);
});

test("dead link in the body of an active plan is an error", () => {
  const dir = installedProject();
  writeFile(dir, "docs/exec-plans/active/feature.md", activePlan("Spec: none — refactor") + "\nSee [gone](../../nope.md)\n");
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Dead link in docs\/exec-plans\/active\/feature\.md: "\.\.\/\.\.\/nope\.md"/);
});

test("dead links in completed plans are history and not checked", () => {
  const dir = installedProject();
  writeFile(dir, "docs/exec-plans/completed/old.md", "Status: completed\n\nSee [gone](../../nope.md)\n");
  assert.equal(checkDocs(dir).status, 0);
});

test("dead Spec: link is reported once", () => {
  const dir = installedProject();
  writeFile(dir, "docs/exec-plans/active/feature.md", activePlan("Spec: [checkout](../../product-specs/gone.md)"));
  const res = checkDocs(dir);
  assert.equal(res.stderr.match(/Dead link/g).length, 1, res.stderr);
});

test("fresh install ships a design doc template", () => {
  const dir = installedProject();
  assert.match(readFile(dir, "docs/design-docs/TEMPLATE.md"), /^## Alternatives rejected/m);
  assert.match(readFile(dir, "docs/product-specs/TEMPLATE.md"), /^## Success signal/m);
  assert.match(readFile(dir, "docs/product-specs/TEMPLATE.md"), /^## Outcome/m);
});

const specDoc = (headers, body = "") => `# Checkout\n\n${headers}\n\n## Acceptance criteria\n\n- AC-1: pays\n${body}`;

function projectWithIndexedSpec(specBody, indexStatus) {
  const dir = installedProject();
  writeFile(dir, "docs/product-specs/checkout.md", specBody);
  writeFile(
    dir,
    "docs/product-specs/index.md",
    readFile(dir, "docs/product-specs/index.md").replace(
      "| _none yet_ | | |",
      `| [checkout](checkout.md) | ${indexStatus} | Pay for an order |`
    )
  );
  return dir;
}

test("spec status that disagrees with its index row is a warning", () => {
  const dir = projectWithIndexedSpec(specDoc("Status: approved"), "draft");
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /docs\/product-specs\/checkout\.md says "Status: approved" but docs\/product-specs\/index\.md lists it as "draft"/);
});

test("spec status matching its index row passes, ignoring markdown emphasis", () => {
  const dir = projectWithIndexedSpec(specDoc("Status: approved"), "`approved`");
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /WARN/);
});

test("design doc status is compared with its index row too", () => {
  const dir = installedProject();
  writeFile(dir, "docs/design-docs/caching.md", "# Caching\n\nStatus: implemented\n");
  writeFile(
    dir,
    "docs/design-docs/index.md",
    readFile(dir, "docs/design-docs/index.md") + "\n| [caching.md](caching.md) | draft | Cache layer |\n"
  );
  assert.match(checkDocs(dir).stderr, /caching\.md says "Status: implemented" but .* lists it as "draft"/);
});

test("spec lifecycle rules are check-specs' job, not check-docs'", () => {
  const dir = projectWithIndexedSpec("# Checkout\n\nStatus: shipped\n\nUsers can pay.\n", "shipped");
  writeFile(dir, "docs/exec-plans/active/feature.md", activePlan(""));
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /acceptance criteria|Shipped|"Spec:" header/);
});

function projectWithDecision(fileName, { status = "accepted", indexStatus = status } = {}) {
  const dir = installedProject();
  writeFile(dir, `docs/decisions/${fileName}`, `# Decision\n\nStatus: ${status}\n`);
  writeFile(
    dir,
    "docs/decisions/index.md",
    readFile(dir, "docs/decisions/index.md").replace(
      "| _none yet_ | | |",
      `| [${fileName}](${fileName}) | ${indexStatus} | A decision |`
    )
  );
  return dir;
}

test("fresh install ships a decision record template and index", () => {
  const dir = installedProject();
  assert.match(readFile(dir, "docs/decisions/TEMPLATE.md"), /^## Consequences/m);
  assert.match(readFile(dir, "AGENTS.md"), /docs\/decisions\/index\.md/);
});

test("decision record missing from the decisions index is an error", () => {
  const dir = installedProject();
  writeFile(dir, "docs/decisions/0001-use-postgres.md", "# Use Postgres\n\nStatus: accepted\n");
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /docs\/decisions\/0001-use-postgres\.md is not listed in docs\/decisions\/index\.md/);
});

test("indexed decision record passes", () => {
  const res = checkDocs(projectWithDecision("0001-use-postgres.md"));
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /WARN/);
});

test("decision status disagreeing with its index row is a warning", () => {
  const res = checkDocs(projectWithDecision("0001-use-postgres.md", { status: "superseded", indexStatus: "accepted" }));
  assert.match(res.stderr, /0001-use-postgres\.md says "Status: superseded" but docs\/decisions\/index\.md lists it as "accepted"/);
});

test("decision file not named NNNN-title.md is a warning", () => {
  const res = checkDocs(projectWithDecision("use-postgres.md"));
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /docs\/decisions\/use-postgres\.md does not follow "NNNN-short-title\.md"/);
});

test("duplicate decision numbers are a warning", () => {
  const dir = projectWithDecision("0001-use-postgres.md");
  writeFile(dir, "docs/decisions/0001-use-redis.md", "# Use Redis\n\nStatus: accepted\n");
  appendLink(dir, "docs/decisions/index.md", "redis", "0001-use-redis.md");
  assert.match(checkDocs(dir).stderr, /Decision number 0001 is used by 0001-use-postgres\.md, 0001-use-redis\.md/);
});

test("gaps in decision numbers are a warning", () => {
  const res = checkDocs(projectWithDecision("0002-use-postgres.md"));
  assert.match(res.stderr, /Decision number 0001 is missing/);
});

test("fresh install has no warnings", () => {
  const res = checkDocs(installedProject());
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /WARN/);
});

test("AGENTS.md repeating a docs/TESTING.md command is a warning", () => {
  const dir = installedProject();
  writeFile(dir, "AGENTS.md", readFile(dir, "AGENTS.md") + "| Check docs | `node scripts/check-docs.mjs` |\n");
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /AGENTS\.md repeats `node scripts\/check-docs\.mjs` from docs\/TESTING\.md/);
});

test("an invalid harness.guard.json is an error naming the problem", () => {
  const dir = installedProject();
  writeFile(dir, "harness.guard.json", JSON.stringify({ deniedCommands: ["nope"] }));
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /harness\.guard\.json: unknown deniedCommands rule "nope"/);
});

test("fresh install names an enforcing control for every agent boundary", () => {
  assert.doesNotMatch(checkDocs(installedProject()).stderr, /Agent boundaries/);
});

test("an agent boundary without an enforcing control is a warning", () => {
  const dir = installedProject();
  const security = readFile(dir, "docs/SECURITY.md").replace(
    "| Never | Enforced by |\n|---|---|\n",
    "| Never | Enforced by |\n|---|---|\n| Deploy on Fridays |  |\n"
  );
  writeFile(dir, "docs/SECURITY.md", security);
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /docs\/SECURITY\.md Agent boundaries: "Deploy on Fridays" names no enforcing control/);
});

test("the agent boundary warning and invalid policy error tell the reader what to do", () => {
  const dir = installedProject();
  writeFile(dir, "harness.guard.json", JSON.stringify({ deniedCommands: ["nope"] }));
  writeFile(
    dir,
    "docs/SECURITY.md",
    readFile(dir, "docs/SECURITY.md").replace("| Never | Enforced by |\n|---|---|\n", "| Never | Enforced by |\n|---|---|\n| Deploy on Fridays | — |\n")
  );
  const res = checkDocs(dir);
  assert.match(res.stderr, /Fix it: until then the hooks apply the valid keys/);
  assert.match(res.stderr, /an invalid deniedCommands entry drops that whole key, custom regex rules included/);
  assert.match(res.stderr, /every call the guard would allow asks the human/);
  assert.match(res.stderr, /Name the hook, deny list, branch protection or CODEOWNERS rule/);
});

test("a harness.guard.json with no version is a warning that says how to move to version 1", () => {
  const dir = installedProject();
  writeFile(dir, "harness.guard.json", JSON.stringify({ protectedBranches: ["main"] }));
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /WARN {2}harness\.guard\.json: no "version", so each list it sets replaces the built-in defaults.*"version": 1.*"!<id>"/);
  writeFile(dir, "harness.guard.json", JSON.stringify({ version: 1 }));
  assert.doesNotMatch(checkDocs(dir).stderr, /harness\.guard\.json/);
});

test("a ! entry in selfProtected is a warning naming it", () => {
  const dir = installedProject();
  writeFile(dir, "harness.guard.json", JSON.stringify({ version: 1, selfProtected: ["!.claude/", "!docs/MATURITY.md", "infra/"] }));
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /WARN {2}harness\.guard\.json: selfProtected entry "!\.claude\/" unprotects/);
  assert.match(res.stderr, /WARN {2}harness\.guard\.json: selfProtected entry "!docs\/MATURITY\.md" unprotects/);
  assert.doesNotMatch(res.stderr, /"infra\/"/);
});

test("an acknowledged ! entry is not warned about; a stale acknowledgement is", () => {
  const dir = installedProject();
  writeFile(
    dir,
    "harness.guard.json",
    JSON.stringify({ version: 1, selfProtected: ["!.claude/", "!docs/MATURITY.md"], acknowledged: { "!.claude/": "Skills stay editable (owner, 2026-12-01).", "!infra/": "Gone." } })
  );
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /selfProtected entry "!\.claude\/"/);
  assert.match(res.stderr, /WARN {2}harness\.guard\.json: selfProtected entry "!docs\/MATURITY\.md" unprotects.*record why under "acknowledged"/);
  assert.match(res.stderr, /WARN {2}harness\.guard\.json: "acknowledged" names "!infra\/", which is not a "!" entry of selfProtected/);
});

test("an acknowledged entry with a blank reason is an error, and the entry is still warned about", () => {
  const dir = installedProject();
  writeFile(dir, "harness.guard.json", JSON.stringify({ version: 1, selfProtected: ["!.claude/"], acknowledged: { "!.claude/": "" } }));
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /ERROR harness\.guard\.json: "acknowledged" entry "!\.claude\/" needs a non-empty reason/);
  assert.match(res.stderr, /WARN {2}harness\.guard\.json: selfProtected entry "!\.claude\/" unprotects/);
});

test("a legacy or BOM-prefixed guard can acknowledge; an invalid acknowledged or a file sf ignores silences nothing", () => {
  const dir = installedProject();
  const reason = { "!.claude/": "Skills stay editable (owner, 2026-12-01)." };
  const warned = (guard) => {
    writeFile(dir, "harness.guard.json", guard);
    return /selfProtected entry "!\.claude\/" unprotects/.test(checkDocs(dir).stderr);
  };
  assert.equal(warned(JSON.stringify({ selfProtected: ["!.claude/"], acknowledged: reason })), false);
  assert.equal(warned(`\uFEFF${JSON.stringify({ version: 1, selfProtected: ["!.claude/"], acknowledged: reason })}`), false);
  assert.equal(warned(JSON.stringify({ version: 1, selfProtected: ["!.claude/"], acknowledged: ["!.claude/"] })), true);
  assert.equal(warned(JSON.stringify({ version: 2, selfProtected: ["!.claude/"], acknowledged: reason })), true);
});

test("an invalid harness.review.json is an error naming the problem", () => {
  const dir = installedProject();
  writeFile(dir, "harness.review.json", JSON.stringify({ tiers: { urgent: {} } }));
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /ERROR harness\.review\.json: unknown tier "urgent"/);
});

test("a valid harness.review.json passes check-docs", () => {
  const dir = installedProject();
  writeFile(dir, "harness.review.json", JSON.stringify({ tiers: { high: { maxChangedLines: 100 } } }));
  assert.equal(checkDocs(dir).status, 0);
});

test("an invalid harness.models.json is an error naming the problem; a valid one passes", () => {
  const dir = installedProject();
  writeFile(dir, "harness.models.json", JSON.stringify({ version: 1, roles: { planner: "opus" } }));
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /ERROR harness\.models\.json: unknown role "planner"/);
  writeFile(dir, "harness.models.json", JSON.stringify({ version: 1, roles: { search: "haiku" } }));
  assert.equal(checkDocs(dir).status, 0);
});

const skill = (name, fields) => `---\n${fields}\n---\n# ${name}\n`;

test("fresh install ships the six task skills with front matter and passes without warnings", () => {
  const dir = installedProject();
  for (const name of ["feature", "bugfix", "refactor", "migration", "decision", "lesson"]) {
    const text = readFile(dir, `.claude/skills/${name}/SKILL.md`);
    assert.match(text, new RegExp(`^---\\nname: ${name}\\ndescription: .+\\nlast-reviewed: \\d{4}-\\d{2}-\\d{2}\\n---\\n`), name);
  }
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /WARN/);
});

test("a skill without front matter is a warning", () => {
  const dir = installedProject();
  writeFile(dir, ".claude/skills/extra/SKILL.md", "# Extra\n");
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /WARN\s+\.claude\/skills\/extra\/SKILL\.md has no front matter with name and description/);
});

test("a skill whose name differs from its directory is a warning", () => {
  const dir = installedProject();
  writeFile(dir, ".claude/skills/extra/SKILL.md", skill("Other", "name: other\ndescription: Does a thing\nlast-reviewed: 2026-10-17"));
  assert.match(checkDocs(dir).stderr, /WARN\s+\.claude\/skills\/extra\/SKILL\.md: name "other" does not match its directory "extra"/);
});

test("a skill without last-reviewed is a warning that says why", () => {
  const dir = installedProject();
  writeFile(dir, ".claude/skills/extra/SKILL.md", skill("Extra", "name: extra\ndescription: Does a thing"));
  assert.match(checkDocs(dir).stderr, /WARN\s+\.claude\/skills\/extra\/SKILL\.md has no "last-reviewed: YYYY-MM-DD".*how old the skill is/);
});

test("a vendored skill needs no last-reviewed, but still needs name and description", () => {
  const dir = installedProject();
  spawnSync("git", ["init", "-q"], { cwd: dir });
  writeFile(dir, ".gitattributes", ".claude/skills/vendor-*/** linguist-vendored\n");
  writeFile(dir, ".claude/skills/vendor-dated/SKILL.md", skill("Dated", "name: vendor-dated\ndescription: Does a thing"));
  writeFile(dir, ".claude/skills/vendor-bare/SKILL.md", skill("Bare", "name: vendor-bare"));
  writeFile(dir, ".claude/skills/own/SKILL.md", skill("Own", "name: own\ndescription: Does a thing"));
  const { stderr } = checkDocs(dir);
  assert.doesNotMatch(stderr, /vendor-dated/);
  assert.match(stderr, /vendor-bare\/SKILL\.md has no front matter with name and description/);
  assert.match(stderr, /own\/SKILL\.md has no "last-reviewed/);
});

test("a skill with an impossible last-reviewed date is a warning", () => {
  const dir = installedProject();
  writeFile(dir, ".claude/skills/extra/SKILL.md", skill("Extra", "name: extra\ndescription: Does a thing\nlast-reviewed: 2026-02-30"));
  assert.match(checkDocs(dir).stderr, /WARN\s+\.claude\/skills\/extra\/SKILL\.md: last-reviewed "2026-02-30" is not a date/);
});

const addRatchetRow = (dir, row) =>
  writeFile(dir, "docs/RATCHET.md", readFile(dir, "docs/RATCHET.md").replace("|---|---|---|---|---|\n", `|---|---|---|---|---|\n${row}\n`));

test("fresh install ships RATCHET.md with the table and the guard order", () => {
  const dir = installedProject();
  const ratchet = readFile(dir, "docs/RATCHET.md");
  assert.match(ratchet, /^\| Date \| Failure observed \| Guard added \| Link \| Status \|$/m);
  assert.match(ratchet, /test or lint rule > hook > check script > AGENTS\.md rule > prose/);
  assert.match(readFile(dir, "AGENTS.md"), /\]\(docs\/RATCHET\.md\)/);
});

test("an active RATCHET row without a guard link is an error", () => {
  const dir = installedProject();
  addRatchetRow(dir, "| 2026-10-17 | agent skipped tests | check script | none | active |");
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /docs\/RATCHET\.md: active row "agent skipped tests" links no guard\. Link the test, hook, script or rule/);
});

test("an active RATCHET row whose guard file is gone fails the dead-link check", () => {
  const dir = installedProject();
  addRatchetRow(dir, "| 2026-10-17 | agent skipped tests | check script | [guard](../scripts/nope.mjs) | active |");
  const res = checkDocs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Dead link in docs\/RATCHET\.md: "\.\.\/scripts\/nope\.mjs"/);
});

test("an active RATCHET row linking an existing guard passes", () => {
  const dir = installedProject();
  addRatchetRow(dir, "| 2026-10-17 | agent skipped tests | check script | [check-gates](../scripts/check-gates.mjs) | active |");
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /WARN/);
});

test("a retired RATCHET row needs no link", () => {
  const dir = installedProject();
  addRatchetRow(dir, "| 2026-10-17 | old failure | prose | none | retired |");
  assert.equal(checkDocs(dir).status, 0);
});

test("a RATCHET row with an unknown status is a warning", () => {
  const dir = installedProject();
  addRatchetRow(dir, "| 2026-10-17 | old failure | prose | none | pending |");
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /WARN\s+docs\/RATCHET\.md: row "old failure" has status "pending"\. Use active or retired\./);
});

test("docs/AUTONOMY.md is a project doc: agent workflows and its rows are not checked", () => {
  const dir = installedProject();
  writeFile(dir, ".github/workflows/agent-review.yml", "jobs:\n  r:\n    steps:\n      - uses: anthropics/claude-code-action@v1\n");
  writeFile(dir, "docs/AUTONOMY.md", "# Autonomy\n\n## Workflows\n\n| Workflow | Autonomy tier | Risk ceiling | Halt |\n|---|---|---|---|\n| Nightly bot | yolo | low |  |\n");
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /autonomy|agent-review/i);
});

test("code naming a removed sf command or a missing workflow is a warning; links, prose and history are not read", () => {
  const dir = installedProject();
  writeFile(
    dir,
    "evals/README.md",
    "Run `sf evals run` locally.\n\n```sh\nsf maturity\nsf metrics --now\n```\n\nSee `.github/workflows/gone.yml.` and `.github/workflows/docs-check.yml`, and [the workflow](../.github/workflows/docs-check.yml).\n"
  );
  writeFile(dir, "docs/releases/index.md", "Removed `sf evals run` and `.github/workflows/gone.yml`.\n");
  writeFile(dir, "CHANGELOG.md", "Removed `sf quality`.\n");
  writeFile(dir, "NOTES.md", "The sf quality score went up; the sf tracker is gone. Run `sf tracker-sync` and `sf quality-gate`.\n");
  writeFile(dir, "evals/open.md", "Unclosed:\n\n```sh\nsf gardening-guard\n");
  symlinkSync("missing.md", path.join(dir, "BROKEN.md"));
  const res = checkDocs(dir);
  assert.equal(res.status, 0, res.output);
  const stale = res.stderr.split("\n").filter((line) => /removed in sf 1\.0\.0|does not exist/.test(line));
  assert.deepEqual(stale.map((line) => line.match(/^WARN {2}(\S+) names `([^`]+)`/).slice(1).join(" ")).sort(), [
    "evals/README.md .github/workflows/gone.yml",
    "evals/README.md sf evals run",
    "evals/README.md sf maturity",
    "evals/README.md sf metrics --now",
    "evals/open.md sf gardening-guard",
  ].sort());
});

test("decision records and symlinked docs are not read for removed commands", () => {
  const dir = makeTempDir();
  writeFile(dir, "docs/decisions/0009-drop-tracker.md", "We remove `sf tracker`.\n");
  writeFile(dir, "outside/notes.md", "Run `sf evals run`.\n");
  symlinkSync(path.join(dir, "outside/notes.md"), path.join(dir, "LINKED.md"));
  symlinkSync(path.join(dir, "outside"), path.join(dir, "docs/linked"));
  writeFile(dir, "docs/kept.md", "Run `sf evals run`.\n");
  assert.deepEqual(staleReferences(dir), [{ file: "docs/kept.md", name: "sf evals run", kind: "command" }]);
});
