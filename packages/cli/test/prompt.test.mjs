// The guided sf init: prompts driven through fake terminal streams, and the install preview.
import assert from "node:assert/strict";
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { Cancelled, createPrompter, createStyle } from "../lib/prompt.mjs";
import { hashOf, installScaffold } from "../lib/scaffold.mjs";
import { makeTempDir, writeFile } from "./helpers.mjs";

const TEMPLATES = path.join(import.meta.dirname, "..", "templates");
const DOWN = "\x1b[B";
const UP = "\x1b[A";

function terminal({ colors = false } = {}) {
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} });
  const output = Object.assign(new PassThrough(), { isTTY: colors });
  let written = "";
  output.on("data", (chunk) => (written += chunk));
  const prompter = createPrompter({ input, output, env: {} });
  const type = (...keys) => keys.forEach((keys, index) => setTimeout(() => input.write(keys), 5 * (index + 1)));
  return { prompter, type, written: () => written };
}

const CHOICES = [
  { value: "default", label: "default", hint: "today's models" },
  { value: "economy", label: "economy" },
  { value: "custom", label: "custom" },
];

test("init guided: enter in a menu picks the highlighted choice and prints it as the answer", async () => {
  const { prompter, type, written } = terminal();
  type(DOWN, "\r");
  assert.equal(await prompter.select("Models", CHOICES), "economy");
  assert.match(written(), /✔ Models · economy\n$/);
});

test("init guided: up from the first choice wraps to the last, and j/k move like the arrows", async () => {
  const { prompter, type } = terminal();
  type(UP, "\r");
  assert.equal(await prompter.select("Models", CHOICES), "custom");
  const second = terminal();
  second.type("j", "j", "k", "\r");
  assert.equal(await second.prompter.select("Models", CHOICES), "economy");
});

test("init guided: esc and ctrl+c in a menu cancel", async () => {
  for (const key of ["\x1b\x1b", "\x03"]) {
    const { prompter, type } = terminal();
    type(key);
    await assert.rejects(prompter.select("Install?", CHOICES), Cancelled);
  }
});

test("init guided: a text prompt returns what was typed, or the default on enter", async () => {
  const typed = terminal();
  typed.type("My app\r");
  assert.equal(await typed.prompter.text("Project name", { initial: "demo" }), "My app");
  const empty = terminal();
  empty.type("\r");
  assert.equal(await empty.prompter.text("Project name", { initial: "demo" }), "demo");
  assert.match(empty.written(), /✔ Project name · demo\n$/);
});

test("init guided: ctrl+c in a text prompt cancels", async () => {
  const { prompter, type } = terminal();
  type("\x03");
  await assert.rejects(prompter.text("Project name"), Cancelled);
});

test("init guided: ctrl+d, or input that ends, cancels a text prompt instead of leaving it pending", async () => {
  const { prompter, type } = terminal();
  type("\x04");
  await assert.rejects(prompter.text("Project name"), Cancelled);
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} });
  setTimeout(() => input.end(), 5);
  await assert.rejects(createPrompter({ input, output: new PassThrough(), env: {} }).text("Project name"), Cancelled);
});

test("init guided: a menu restores the terminal from raw mode when it ends", async () => {
  const rawModes = [];
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: (mode) => rawModes.push(mode) });
  const output = Object.assign(new PassThrough(), { isTTY: false });
  setTimeout(() => input.write("\r"), 5);
  await createPrompter({ input, output, env: {} }).select("Models", CHOICES);
  assert.deepEqual(rawModes, [true, false]);
  assert.equal(input.isPaused(), true);
});

test("init guided: a hint wider than the terminal is cut so each choice stays on one row", async () => {
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} });
  const output = Object.assign(new PassThrough(), { isTTY: false, columns: 40 });
  let written = "";
  output.on("data", (chunk) => (written += chunk));
  setTimeout(() => input.write("\r"), 5);
  await createPrompter({ input, output, env: {} }).select("Models", [{ value: "a", label: "economy", hint: "x".repeat(100) }]);
  const row = written.split("\n").find((line) => line.includes("economy") && line.includes("x"));
  assert.ok(row.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").length <= 40, row);
  assert.ok(row.endsWith("…"));
});

test("init guided: copy writes the text as an OSC 52 clipboard sequence", async () => {
  const { prompter, type, written } = terminal();
  type("c");
  assert.equal(await prompter.key(), "c");
  prompter.copy("pnpm add -D sf-harness");
  assert.ok(written().includes(`\x1b]52;c;${Buffer.from("pnpm add -D sf-harness").toString("base64")}\x07`));
});

test("init guided: colors only on a terminal without NO_COLOR or TERM=dumb", () => {
  assert.equal(createStyle({ isTTY: false }, {}).green("ok"), "ok");
  assert.equal(createStyle({ isTTY: true }, { NO_COLOR: "1" }).green("ok"), "ok");
  assert.equal(createStyle({ isTTY: true }, { TERM: "dumb" }).green("ok"), "ok");
  assert.notEqual(createStyle({ isTTY: true }, {}).green("ok"), "ok");
});

// Directories too, so a dry run that only creates one is caught.
function snapshot(dir) {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true })
      .filter((entry) => !entry.startsWith(`.git${path.sep}`))
      .map((entry) => {
        const full = path.join(dir, entry);
        return [entry, lstatSync(full).isFile() ? readFileSync(full, "utf8") : lstatSync(full).isDirectory() ? "dir" : "link"];
      }),
  );
}

const PLAN_FIELDS = ["copied", "skipped", "updated", "removed", "edited", "refused"];
const plan = (report) => Object.fromEntries(PLAN_FIELDS.map((field) => [field, report[field]]));
const options = (dir, extra = {}) => ({ templatesDir: TEMPLATES, target: dir, version: "0.0.0", name: "Acme", description: "Does things", today: "2026-01-01", ...extra });

test("init guided: a dry-run install writes nothing and plans what the install then does", () => {
  const dir = makeTempDir();
  writeFile(dir, "pnpm-lock.yaml", "");
  writeFile(dir, "AGENTS.md", "# Mine\n");
  symlinkSync(makeTempDir(), path.join(dir, "docs"));
  const before = snapshot(dir);
  const preview = installScaffold(options(dir, { dryRun: true }));
  assert.deepEqual(snapshot(dir), before);
  assert.deepEqual(preview.skipped, ["AGENTS.md"]);
  assert.ok(preview.refused.some((entry) => entry.startsWith("docs/")));
  assert.deepEqual(plan(installScaffold(options(dir))), plan(preview));
});

test("init guided: a dry run into a directory that does not exist yet creates nothing", () => {
  const dir = path.join(makeTempDir(), "new", "app");
  const preview = installScaffold(options(dir, { dryRun: true }));
  assert.equal(existsSync(path.dirname(dir)), false);
  assert.deepEqual(preview.refused, []);
  assert.deepEqual(plan(installScaffold(options(dir))), plan(preview));
});

test("init guided: a dry-run update writes nothing and plans what the update then does", () => {
  const dir = makeTempDir();
  writeFile(dir, "pnpm-lock.yaml", "");
  installScaffold(options(dir));
  rmSync(path.join(dir, "docs/TESTING.md"));
  writeFile(dir, ".github/workflows/harness-check.yml", "name: mine\n");
  const harness = JSON.parse(readFileSync(path.join(dir, ".sf-harness.json"), "utf8"));
  harness.managed[".github/workflows/evals.yml"] = hashOf("name: retired\n");
  writeFile(dir, ".sf-harness.json", JSON.stringify(harness));
  writeFile(dir, ".github/workflows/evals.yml", "name: retired\n");
  const before = snapshot(dir);
  const preview = installScaffold(options(dir, { update: true, dryRun: true }));
  assert.deepEqual(snapshot(dir), before);
  assert.ok(preview.copied.includes("docs/TESTING.md"));
  assert.deepEqual(preview.removed, [".github/workflows/evals.yml"]);
  assert.deepEqual(preview.edited, [{ file: ".github/workflows/harness-check.yml", orphaned: false }]);
  assert.deepEqual(plan(installScaffold(options(dir, { update: true }))), plan(preview));
  const forced = installScaffold(options(dir, { update: true, force: true, dryRun: true }));
  assert.equal(readFileSync(path.join(dir, ".github/workflows/harness-check.yml"), "utf8"), "name: mine\n");
  assert.equal(existsSync(path.join(dir, ".github/workflows/harness-check.yml.bak")), false);
  assert.match(forced.updated.join(), /harness-check\.yml \(forced/);
});
