import { test } from "node:test";
import assert from "node:assert/strict";
import { SF_BIN, makeTempDir, runNode, writeFile } from "./helpers.mjs";

const models = (dir, args = []) => runNode(SF_BIN, { cwd: dir, args: ["models", ...args] });

test("sf models prints the defaults and their source without a file", () => {
  const res = models(makeTempDir());
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /no harness\.models\.json/);
  assert.match(res.stdout, /^builder\s+sonnet\s+default$/m);
  assert.match(res.stdout, /^advisor\s+opus\s+default$/m);
  assert.match(res.stdout, /sf:reviewer → reviewer {2}default/);
  assert.match(res.stdout, /Budgets:\n {2}none/);
  assert.match(res.stdout, /Teammates: allow {2}default/);
});

test("sf models shows the values the file sets as coming from it", () => {
  const dir = makeTempDir();
  writeFile(dir, "harness.models.json", JSON.stringify({ version: 1, roles: { search: "haiku" }, agents: { Explore: "search" }, budgets: { opus: { perBranch: 3 } } }));
  const { stdout } = models(dir);
  assert.match(stdout, /^search\s+haiku\s+harness\.models\.json$/m);
  assert.match(stdout, /^builder\s+sonnet\s+default$/m);
  assert.match(stdout, /Explore → search {2}harness\.models\.json/);
  assert.match(stdout, /opus: 3 per branch {2}harness\.models\.json/);
});

test("sf models --role prints one alias", () => {
  const dir = makeTempDir();
  writeFile(dir, "harness.models.json", JSON.stringify({ version: 1, roles: { digest: "haiku" } }));
  assert.equal(models(dir, ["--role", "digest"]).stdout, "haiku\n");
  assert.equal(models(dir, ["--role", "builder"]).stdout, "sonnet\n");
  const unknown = models(dir, ["--role", "planner"]);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown role "planner"/);
});

test("sf models check exits 1 on unknown roles and models, 0 on a valid or absent file", () => {
  const dir = makeTempDir();
  assert.equal(models(dir, ["check"]).status, 0);
  writeFile(dir, "harness.models.json", JSON.stringify({ version: 1, roles: { builder: "opus" } }));
  assert.match(models(dir, ["check"]).stdout, /harness\.models\.json: ok/);
  writeFile(dir, "harness.models.json", JSON.stringify({ version: 1, roles: { planner: "opus", builder: "gpt-5" } }));
  const res = models(dir, ["check"]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /unknown role "planner"/);
  assert.match(res.stderr, /"roles\.builder" is "gpt-5"/);
});

test("sf models rejects another subcommand", () => {
  const res = models(makeTempDir(), ["show"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /unknown subcommand "show"/);
});
