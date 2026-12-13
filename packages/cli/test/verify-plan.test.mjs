import assert from "node:assert/strict";
import { test } from "node:test";
import {
  STATIC_CONCURRENCY,
  STATIC_SCOPES,
  buildStamp,
  e2eNeeded,
  failureLine,
  heldBackRows,
  planSequential,
  runPool,
  shortKey,
  shouldReuseStamp,
  shouldWriteStamp,
  splitRows,
  outcomeLine,
  stampKey,
  styleSummary,
} from "../lib/verify-plan.mjs";
import { createStyle } from "../lib/prompt.mjs";

// A product's own verify.e2eUnaffected list: the patterns sf carried before Story 7.4.
const PRODUCT_UNAFFECTED = ["^scripts/(?!lib/(e2e-select|linux-baselines)\\.mjs$)", "^apps/api/test/(?!e2e/)"];

const greenResults = [
  { scope: "Lint", ok: true, seconds: "1.0" },
  { scope: "Unit tests", ok: true, seconds: "2.0" },
];
const fullRun = { skippedScopes: [], unconfiguredScopes: [] };

test("stamp key changes with the tree and the Node major", () => {
  const base = { treeHash: "abc123", nodeMajor: "22" };
  const key = stampKey(base);
  assert.notEqual(key, stampKey({ ...base, treeHash: "def456" }));
  assert.notEqual(key, stampKey({ ...base, nodeMajor: "24" }));
  assert.equal(key, stampKey({ ...base }));
});

test("shortKey is the start of the tree hash", () => {
  assert.equal(shortKey(stampKey({ treeHash: "0123456789abcdef0123", nodeMajor: "22" })), "0123456789ab");
});

test("a stamp is reused only for the same key, without --force and without --skip", () => {
  const key = stampKey({ treeHash: "abc", nodeMajor: "22" });
  const stamp = { key };
  assert.equal(shouldReuseStamp({ stamp, key, force: false, skippedScopes: [] }), true);
  assert.equal(shouldReuseStamp({ stamp, key, force: true, skippedScopes: [] }), false);
  assert.equal(shouldReuseStamp({ stamp, key, force: false, skippedScopes: ["Unit tests"] }), false);
  assert.equal(shouldReuseStamp({ stamp: { key: "other" }, key, force: false, skippedScopes: [] }), false);
  assert.equal(shouldReuseStamp({ stamp: null, key, force: false, skippedScopes: [] }), false);
  assert.equal(shouldReuseStamp({ stamp, key: null, force: false, skippedScopes: [] }), false);
});

test("a stamp is written only after a full, all-green run on a tree that did not change", () => {
  const key = "tree|node22";
  const write = (overrides) => shouldWriteStamp({ key, keyAfterRun: key, results: greenResults, ...fullRun, ...overrides });
  assert.equal(write({}), true);
  assert.equal(write({ key: null, keyAfterRun: null }), false);
  assert.equal(write({ keyAfterRun: "tree2|node22" }), false);
  assert.equal(write({ skippedScopes: ["Web E2E and visual"] }), false);
  assert.equal(write({ unconfiguredScopes: ["Mutation"] }), false);
  assert.equal(write({ results: [...greenResults, { scope: "Docs integrity", ok: false, seconds: "1" }] }), false);
});

test("a stamp holds the key, the time and the row results of one run", () => {
  const stamp = buildStamp({ key: "k", results: [{ scope: "Lint", command: "pnpm lint", ok: true, seconds: "1.0" }], now: new Date("2026-11-22T10:00:00Z") });
  assert.deepEqual(stamp, { key: "k", time: "2026-11-22T10:00:00.000Z", rows: [{ scope: "Lint", ok: true, seconds: "1.0" }] });
});

test("splitRows runs static rows together and keeps unit tests and E2E sequential in table order", () => {
  const rows = ["Unit tests", "Lint", "Type check", "Spec coverage", "Web E2E and visual"].map((scope) => ({ scope }));
  const { parallel, sequential } = splitRows(rows);
  assert.deepEqual(parallel.map((row) => row.scope), ["Lint", "Type check", "Spec coverage"]);
  assert.deepEqual(sequential.map((row) => row.scope), ["Unit tests", "Web E2E and visual"]);
});

test("unit tests and E2E are never static, and an unknown scope runs alone", () => {
  assert.equal(STATIC_SCOPES.includes("Unit tests"), false);
  assert.equal(STATIC_SCOPES.includes("Web E2E and visual"), false);
  assert.deepEqual(splitRows([{ scope: "New row" }]).sequential, [{ scope: "New row" }]);
  assert.equal(STATIC_SCOPES.includes("Spec hygiene"), false);
});

test("runPool keeps results in input order and never exceeds the limit", async () => {
  let active = 0;
  let peak = 0;
  const results = await runPool([5, 1, 4, 2, 3, 0], 2, async (delay) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, delay));
    active -= 1;
    return delay * 10;
  });
  assert.deepEqual(results, [50, 10, 40, 20, 30, 0]);
  assert.equal(peak, 2);
});

test("runPool handles an empty list, and the static concurrency is a small positive cap", async () => {
  assert.deepEqual(await runPool([], 4, async () => 1), []);
  assert.ok(STATIC_CONCURRENCY >= 1 && STATIC_CONCURRENCY <= 4);
});

test("without verify.e2eUnaffected no product path is unaffected", () => {
  for (const file of ["scripts/verify.mjs", "scripts/lib/verify-plan.mjs", "apps/api/test/orders.test.ts"]) {
    assert.equal(e2eNeeded([file]), true, file);
    assert.equal(e2eNeeded([file], []), true, file);
  }
  assert.equal(e2eNeeded(["docs/a.md", "README.md", ".claude/x.json", ".github/workflows/ci.yml"]), false);
});

test("e2eNeeded is false only when every changed file is on the allowlist", () => {
  assert.equal(e2eNeeded(["docs/TESTING.md", "docs/design-docs/x.md"], PRODUCT_UNAFFECTED), false);
  assert.equal(e2eNeeded(["README.md"], PRODUCT_UNAFFECTED), false);
  assert.equal(e2eNeeded(["scripts/verify.mjs", "scripts/lib/verify-plan.mjs"], PRODUCT_UNAFFECTED), false);
  assert.equal(e2eNeeded(["scripts/verify.mjs"], PRODUCT_UNAFFECTED), false);
  assert.equal(e2eNeeded([".claude/skills/feature/SKILL.md"], PRODUCT_UNAFFECTED), false);
  assert.equal(e2eNeeded([".github/workflows/ci.yml"], PRODUCT_UNAFFECTED), false);
  assert.equal(e2eNeeded(["apps/api/test/orders.test.ts"], PRODUCT_UNAFFECTED), false);
});

test("e2eNeeded is true for runtime code, the E2E world, config and anything unknown", () => {
  assert.equal(e2eNeeded(["apps/api/test/e2e/world.ts"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["apps/web/src/x.tsx"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["packages/contracts/src/index.ts"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["apps/web/scripts/e2e.mjs"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["apps/api/src/main.ts"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["apps/api/prisma/schema.prisma"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["pnpm-lock.yaml"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["docker-compose.yml"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["somewhere/unknown.txt"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["scripts/lib/e2e-select.mjs"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["scripts/lib/linux-baselines.mjs"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["apps/web/README.md"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["packages/contracts/CHANGELOG.md"], PRODUCT_UNAFFECTED), true);
});

test("e2eNeeded runs E2E for an empty list, a mixed list and odd paths", () => {
  assert.equal(e2eNeeded([], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["docs/a.md", "scripts/x.mjs", "apps/web/src/x.tsx"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["docs/../apps/web/src/x.tsx"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["docs/../../outside.md"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["/docs/a.md"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["docs\\a.md"], PRODUCT_UNAFFECTED), true);
  assert.equal(e2eNeeded(["docs//a.md"], PRODUCT_UNAFFECTED), true);
});

test("the stamp key differs by merge-base and by the E2E skip flag", () => {
  const base = { treeHash: "abc", nodeMajor: "22", mergeBase: "m1", e2eSkipped: true };
  const key = stampKey(base);
  assert.notEqual(key, stampKey({ ...base, mergeBase: "m2" }));
  assert.notEqual(key, stampKey({ ...base, e2eSkipped: false }));
  assert.equal(shortKey(key), "abc");
});

test("a stamp from a run that skipped E2E does not satisfy a --full run", () => {
  const tree = { treeHash: "abc", nodeMajor: "22" };
  const skippedKey = stampKey({ ...tree, mergeBase: "m1", e2eSkipped: true });
  const fullKey = stampKey({ ...tree, e2eSkipped: false });
  const stamp = buildStamp({ key: skippedKey, results: greenResults });
  assert.equal(shouldReuseStamp({ stamp, key: fullKey, force: false, skippedScopes: [] }), false);
  assert.equal(shouldReuseStamp({ stamp, key: skippedKey, force: false, skippedScopes: [] }), true);
  assert.equal(shouldWriteStamp({ key: skippedKey, keyAfterRun: skippedKey, results: greenResults, ...fullRun }), true);
});

const unitRow = { scope: "Unit tests", command: "pnpm test" };
const e2eRow = { scope: "Web E2E and visual", command: "pnpm --filter web e2e" };

test("ratchet: a failed static row keeps the slow rows from running, and names the rows it held back", () => {
  const plan = planSequential({ staticResults: [{ scope: "Lint", ok: false }, { scope: "Type check", ok: true }], sequential: [unitRow, e2eRow], keepGoing: false });
  assert.deepEqual(plan.run, []);
  assert.deepEqual(plan.skipped, ["Unit tests", "Web E2E and visual"]);
  assert.deepEqual(plan.failedStatic, ["Lint"]);
});

test("ratchet: green static rows let every slow row run", () => {
  const plan = planSequential({ staticResults: [{ scope: "Lint", ok: true }], sequential: [unitRow, e2eRow], keepGoing: false });
  assert.deepEqual(plan.run, [unitRow, e2eRow]);
  assert.deepEqual(plan.skipped, []);
  assert.deepEqual(plan.failedStatic, []);
});

test("ratchet: --keep-going runs the slow rows although a static row failed", () => {
  const plan = planSequential({ staticResults: [{ scope: "Lint", ok: false }], sequential: [unitRow], keepGoing: true });
  assert.deepEqual(plan.run, [unitRow]);
  assert.deepEqual(plan.skipped, []);
  assert.deepEqual(plan.failedStatic, ["Lint"]);
});

test("ratchet: a run with no static rows holds nothing back (CI runs one row per job)", () => {
  const plan = planSequential({ staticResults: [], sequential: [e2eRow], keepGoing: false });
  assert.deepEqual(plan.run, [e2eRow]);
  assert.deepEqual(plan.skipped, []);
});

test("ratchet: a run that held rows back never writes a verified stamp, even with every row that ran green", () => {
  const key = "tree-1";
  const base = { key, keyAfterRun: key, results: greenResults, skippedScopes: [], unconfiguredScopes: [] };
  assert.equal(shouldWriteStamp(base), true);
  assert.equal(shouldWriteStamp({ ...base, heldBackScopes: ["Unit tests"] }), false);
  assert.equal(shouldWriteStamp({ ...base, heldBackScopes: [] }), true);
});

test("ratchet: the held-back rows get a SKIPPED summary row that names the failed static rows", () => {
  assert.deepEqual(heldBackRows({ skipped: ["Unit tests", "Web E2E and visual"], failedStatic: ["Lint", "Type check"] }), [
    "| Unit tests | _not started: Lint, Type check failed_ | SKIPPED | — |",
    "| Web E2E and visual | _not started: Lint, Type check failed_ | SKIPPED | — |",
  ]);
  assert.deepEqual(heldBackRows({ skipped: [], failedStatic: [] }), []);
});

test("ratchet: the failure line counts the rows that did not start, so it does not read like the whole table", () => {
  assert.equal(failureLine({ failed: 1, ran: 11, notStarted: 2 }), "sf verify: 1 of 11 check(s) failed; 2 row(s) not started.");
  assert.equal(failureLine({ failed: 2, ran: 13, notStarted: 0 }), "sf verify: 2 of 13 check(s) failed.");
});

const SUMMARY = ["| Check | Command | Result | Time |", "|---|---|---|---|", "| Lint | `pnpm lint` | PASS | 0.1s |", "| Unit tests | `pnpm test` | FAIL | 2.0s |", "| E2E | _not configured_ | SKIPPED | — |"];

test("verify colors: on a terminal the Result cell is colored and nothing else changes", () => {
  const colored = styleSummary(SUMMARY, createStyle({ isTTY: true }, {}));
  assert.equal(colored.length, SUMMARY.length);
  assert.deepEqual(colored.slice(0, 2), SUMMARY.slice(0, 2));
  colored.slice(2).forEach((line, index) => {
    assert.notEqual(line, SUMMARY[index + 2]);
    assert.equal(line.replace(/\x1b\[[0-9;]*m/g, ""), SUMMARY[index + 2]);
  });
});

test("verify colors: PASS is green, FAIL bold red, SKIPPED dim, and a scope that reads PASS is left alone", () => {
  const [pass, fail, skipped] = styleSummary(SUMMARY.slice(2), createStyle({ isTTY: true }, {}));
  assert.match(pass, /\x1b\[32mPASS\x1b\[39m/);
  assert.match(fail, /\x1b\[1m\x1b\[31mFAIL/);
  assert.match(skipped, /\x1b\[2mSKIPPED\x1b\[22m/);
  const [hostile] = styleSummary(["| a | PASS | b | `true` | FAIL | 0.1s |"], createStyle({ isTTY: true }, {}));
  assert.ok(hostile.startsWith("| a | PASS | b | `true` | "), hostile);
  assert.match(hostile, /\x1b\[31mFAIL/);
});

test("verify colors: the last line gets ✔, or ✖ with the failed rows, only when colors are on", () => {
  const on = createStyle({ isTTY: true }, {});
  const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, "");
  assert.equal(plain(outcomeLine("sf verify: all 2 check(s) passed.", on)), "✔ sf verify: all 2 check(s) passed.");
  assert.equal(plain(outcomeLine("sf verify: 1 of 2 check(s) failed.", on, ["Lint", "Unit tests"])), "✖ sf verify: 1 of 2 check(s) failed. (Lint, Unit tests)");
  const off = createStyle({ isTTY: false }, {});
  assert.equal(outcomeLine("sf verify: 1 of 2 check(s) failed.", off, ["Lint"]), "sf verify: 1 of 2 check(s) failed.");
});

test("verify colors: piped output, NO_COLOR and TERM=dumb keep the plain table", () => {
  for (const [stream, env] of [[{ isTTY: false }, {}], [{ isTTY: true }, { NO_COLOR: "1" }], [{ isTTY: true }, { TERM: "dumb" }]]) {
    assert.deepEqual(styleSummary(SUMMARY, createStyle(stream, env)), SUMMARY);
  }
});
