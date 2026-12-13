import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_REVIEW_CONFIG } from "../lib/review.mjs";
import { parseOwnership, unownedHighFiles } from "../lib/ownership.mjs";

const TABLE = [
  "# Ownership",
  "",
  "## Owners",
  "",
  "| System | Owner | Paths | Design doc |",
  "|---|---|---|---|",
  "| Payments | @pay-team | `payments/`, `/src/billing/` | [pay](design-docs/pay.md) |",
  "| _example: search_ | _@search_ | _`search/`_ | _x_ |",
  "",
].join("\n");

test("parseOwnership reads rows, splits backticked globs and skips the example row", () => {
  const rows = parseOwnership(TABLE);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].system, "Payments");
  assert.equal(rows[0].owner, "@pay-team");
  assert.deepEqual(rows[0].globs, ["payments/", "/src/billing/"]);
});

test("parseOwnership returns no rows without an Owners section", () => {
  assert.deepEqual(parseOwnership("# Ownership\n\nnothing\n"), []);
});

const CONFIG_WITH_PRODUCT_PATHS = {
  ...DEFAULT_REVIEW_CONFIG,
  tiers: { ...DEFAULT_REVIEW_CONFIG.tiers, high: { ...DEFAULT_REVIEW_CONFIG.tiers.high, globs: ["/.github/workflows/", "/scripts/", "payments/"] } },
};

test("unownedHighFiles names high-tier files that no owner row covers", () => {
  const rows = [{ system: "Scripts", owner: "@a", globs: ["/scripts/"], designDoc: "" }];
  const files = ["scripts/verify.mjs", ".github/workflows/docs-check.yml", "src/a.js", "docs/x.md", "payments/x.js"];
  assert.deepEqual(unownedHighFiles(CONFIG_WITH_PRODUCT_PATHS, rows, files), [".github/workflows/docs-check.yml", "payments/x.js"]);
});

test("a row with an empty owner covers nothing", () => {
  const rows = [{ system: "Scripts", owner: "", globs: ["/scripts/"], designDoc: "" }];
  assert.deepEqual(unownedHighFiles(CONFIG_WITH_PRODUCT_PATHS, rows, ["scripts/verify.mjs"]), ["scripts/verify.mjs"]);
});
