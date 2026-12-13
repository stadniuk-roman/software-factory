import { test } from "node:test";
import assert from "node:assert/strict";
import { installedProject, runScript, writeFile, appendLink } from "./helpers.mjs";

const checkSpecs = (dir) => runScript(dir, "check-specs.mjs");

function projectWithSpec(status, criteria = "- AC-1: pays\n- AC-2: refunds\n") {
  const dir = installedProject();
  writeFile(dir, "docs/product-specs/checkout.md", `# Checkout\n\nStatus: ${status}\n\n## Acceptance criteria\n\n${criteria}`);
  return dir;
}

test("fresh install without specs passes", () => {
  const res = checkSpecs(installedProject());
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /sf check specs: OK/);
});

test("shipped spec with untested criteria fails and names them", () => {
  const dir = projectWithSpec("done");
  writeFile(dir, "src/checkout.test.js", 'test("checkout:AC-1 pays", () => {});\n');
  const res = checkSpecs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /docs\/product-specs\/checkout\.md: AC-2 has no test/);
  assert.doesNotMatch(res.stderr, /AC-1 has no test/);
});

test("every criterion referenced by a test passes", () => {
  const dir = projectWithSpec("done");
  writeFile(dir, "tests/checkout_spec.py", "# checkout:AC-1\n# checkout:AC-2\n");
  const res = checkSpecs(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /2\/2 criteria covered/);
});

test("criteria marked [manual] need no test", () => {
  const dir = projectWithSpec("done", "- AC-1 [manual]: looks right on print\n");
  assert.equal(checkSpecs(dir).status, 0);
});

test("unqualified AC ids in tests do not count", () => {
  const dir = projectWithSpec("done", "- AC-1: pays\n");
  writeFile(dir, "src/checkout.test.js", "// AC-1\n");
  assert.equal(checkSpecs(dir).status, 1);
});

test("a longer spec name that ends in this one does not cover it", () => {
  const dir = projectWithSpec("done", "- AC-1: pays\n");
  writeFile(dir, "src/checkout.test.js", "// precheckout:AC-1\n");
  const res = checkSpecs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /AC-1 has no test/);
});

test("AC ids match whole numbers only", () => {
  const dir = projectWithSpec("done", "- AC-1: pays\n");
  writeFile(dir, "src/checkout.test.js", "// checkout:AC-12\n");
  assert.equal(checkSpecs(dir).status, 1);
});

test("specs that are not shipped are not checked", () => {
  const dir = projectWithSpec("ready-for-dev");
  assert.equal(checkSpecs(dir).status, 0);
});

test("non-test files and skipped directories do not count as tests", () => {
  const dir = projectWithSpec("done", "- AC-1: pays\n");
  writeFile(dir, "src/checkout.js", "// checkout:AC-1\n");
  writeFile(dir, "node_modules/x/a.test.js", "// checkout:AC-1\n");
  assert.equal(checkSpecs(dir).status, 1);
});

test("retired criteria and AC ids mentioned outside the criteria list need no test", () => {
  const dir = projectWithSpec("done", "- AC-1 [retired]: old flow\n\n## Outcome\n\nAC-9 came up in feedback.\n");
  assert.equal(checkSpecs(dir).status, 0);
});

const lifecycle = (dir) => runScript(dir, "check-specs.mjs", ["--lifecycle"]);
const activePlan = (specLine) => `# Feature\n\nLast-updated: 2999-01-01\nStatus: active\n${specLine}\n`;
const specDoc = (headers, body = "") => `# Checkout\n\n${headers}\n\n## Acceptance criteria\n\n- AC-1: pays\n${body}`;
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

function projectWithLinkedSpec(specBody) {
  const dir = installedProject();
  writeFile(dir, "docs/product-specs/checkout.md", specBody);
  appendLink(dir, "docs/product-specs/index.md", "checkout", "checkout.md");
  return dir;
}

test("--lifecycle on a fresh install reports no warnings", () => {
  const res = lifecycle(installedProject());
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /sf check specs: --lifecycle OK \(0 warning\(s\)\)/);
});

test("--lifecycle: active plan without a Spec header is a warning", () => {
  const dir = installedProject();
  writeFile(dir, "docs/exec-plans/active/feature.md", activePlan(""));
  const res = lifecycle(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /Active plan docs\/exec-plans\/active\/feature\.md has no "Spec:" header/);
});

test("--lifecycle: active plan with Spec: none and a reason passes", () => {
  const dir = installedProject();
  writeFile(dir, "docs/exec-plans/active/feature.md", activePlan("Spec: none — internal refactor, no behavior change"));
  const res = lifecycle(dir);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /Spec/);
});

test("--lifecycle: Spec header with neither a link nor none is a warning", () => {
  const dir = installedProject();
  writeFile(dir, "docs/exec-plans/active/feature.md", activePlan("Spec: the checkout one"));
  assert.match(lifecycle(dir).stderr, /Spec: header links no spec or design doc/);
});

test("--lifecycle: Spec header linking a missing file is left to check-docs", () => {
  const dir = installedProject();
  writeFile(dir, "docs/exec-plans/active/feature.md", activePlan("Spec: [checkout](../../product-specs/gone.md)"));
  const res = lifecycle(dir);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /WARN/);
});

test("--lifecycle: Spec header citing acceptance criteria that exist passes", () => {
  const dir = projectWithLinkedSpec("# Checkout\n\n## Acceptance criteria\n\n- AC-1: pays\n- AC-2: refunds\n");
  writeFile(dir, "docs/exec-plans/active/feature.md", activePlan("Spec: [checkout](../../product-specs/checkout.md) AC-1, AC-2"));
  const res = lifecycle(dir);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /WARN/);
});

test("--lifecycle: Spec header citing an unknown acceptance criterion is a warning", () => {
  const dir = projectWithLinkedSpec("# Checkout\n\n## Acceptance criteria\n\n- AC-1: pays\n");
  writeFile(dir, "docs/exec-plans/active/feature.md", activePlan("Spec: [checkout](../../product-specs/checkout.md) AC-1, AC-7"));
  const res = lifecycle(dir);
  assert.match(res.stderr, /cites AC-7, which no linked spec defines/);
  assert.doesNotMatch(res.stderr, /AC-1,/);
});

test("--lifecycle: AC ids in Spec headers match whole numbers only", () => {
  const dir = projectWithLinkedSpec("# Checkout\n\n## Acceptance criteria\n\n- AC-12: pays\n");
  writeFile(dir, "docs/exec-plans/active/feature.md", activePlan("Spec: [checkout](../../product-specs/checkout.md) AC-1"));
  assert.match(lifecycle(dir).stderr, /cites AC-1, which no linked spec defines/);
});

test("--lifecycle: product spec without numbered acceptance criteria is a warning", () => {
  const dir = projectWithLinkedSpec("# Checkout\n\nUsers can pay.\n");
  const res = lifecycle(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /docs\/product-specs\/checkout\.md has no numbered acceptance criteria/);
});

test("--lifecycle: unknown spec status is a warning", () => {
  const dir = projectWithLinkedSpec(specDoc("Status: shipped"));
  assert.match(lifecycle(dir).stderr, /checkout\.md has unknown status "shipped"\. Use one of: draft, ready-for-dev, in-progress, in-review, done, superseded/);
});

test("--lifecycle: shipped spec without a Shipped date is a warning", () => {
  const dir = projectWithLinkedSpec(specDoc("Status: done"));
  assert.match(lifecycle(dir).stderr, /checkout\.md is done but has no "Shipped: YYYY-MM-DD" header/);
});

test("--lifecycle: an impossible Shipped date is a warning", () => {
  const dir = projectWithLinkedSpec(specDoc("Status: done\nShipped: 2026-13-40"));
  assert.match(lifecycle(dir).stderr, /checkout\.md has an invalid Shipped date "2026-13-40"/);
});

test("--lifecycle: spec shipped long ago without an outcome is a warning", () => {
  const dir = projectWithLinkedSpec(specDoc("Status: done\nShipped: 2000-01-01", "\n## Outcome\n\n<!-- after shipping -->\n"));
  const res = lifecycle(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /checkout\.md shipped 2000-01-01 \(>30 days ago\) with no Outcome recorded/);
});

test("--lifecycle: spec shipped long ago with an outcome passes", () => {
  const dir = projectWithLinkedSpec(specDoc("Status: done\nShipped: 2000-01-01", "\n## Outcome\n\nConversion up 4%.\n"));
  assert.doesNotMatch(lifecycle(dir).stderr, /Outcome/);
});

test("--lifecycle: recently shipped spec has time to record its outcome", () => {
  const dir = projectWithLinkedSpec(specDoc(`Status: done\nShipped: ${daysAgo(3)}`));
  assert.doesNotMatch(lifecycle(dir).stderr, /WARN/);
});

test("--lifecycle exits 0 despite warnings and untested shipped criteria", () => {
  const dir = projectWithLinkedSpec(specDoc("Status: done\nShipped: 2000-01-01"));
  const res = lifecycle(dir);
  assert.equal(res.status, 0);
  assert.match(res.stderr, /no Outcome recorded/);
  assert.equal(runScript(dir, "check-specs.mjs").status, 1, "default mode still enforces coverage");
});

test("coverage: a status outside the known words fails and names the replacement for an old one", () => {
  const res = checkSpecs(projectWithSpec("shipped"));
  assert.equal(res.status, 1);
  assert.match(res.stderr, /checkout\.md has status "shipped".*"shipped" is now "done"/);
  assert.match(res.stderr, /1 spec problem\(s\)/);
});

test("a story folder of another planner is not read", () => {
  const dir = installedProject();
  writeFile(dir, "docs/bmad/implementation-artifacts/spec-1-1-badge.md", "---\nstatus: 'done'\n---\n\n**Acceptance Criteria:**\n- shows\n");
  writeFile(dir, "docs/bmad/implementation-artifacts/sprint-status.yaml", "project: acme\n");
  const res = checkSpecs(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /OK \(no done specs\)/);
});

const nestedShippedSpec = "# Refunds\n\nStatus: done\n\n## Acceptance criteria\n\n- AC-1: refunds\n";

test("coverage: nested shipped spec is covered by a test naming <spec>:AC-n", () => {
  const dir = installedProject();
  writeFile(dir, "docs/product-specs/billing/refunds.md", nestedShippedSpec);
  writeFile(dir, "src/refunds.test.js", "// refunds:AC-1\n");
  const res = checkSpecs(dir);
  assert.equal(res.status, 0, res.output);
});

test("coverage: nested shipped spec without a test fails", () => {
  const dir = installedProject();
  writeFile(dir, "docs/product-specs/billing/refunds.md", nestedShippedSpec);
  const res = checkSpecs(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /docs\/product-specs\/billing\/refunds\.md: AC-1 has no test\. Name it "refunds:AC-1"/);
});

test("--lifecycle: nested spec without numbered acceptance criteria is a warning", () => {
  const dir = installedProject();
  writeFile(dir, "docs/product-specs/billing/refunds.md", "# Refunds\n\nUsers can refund.\n");
  const res = lifecycle(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /docs\/product-specs\/billing\/refunds\.md has no numbered acceptance criteria/);
});
