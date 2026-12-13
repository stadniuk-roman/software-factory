import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./helpers/harness.mjs";

const SHARED_CODE = ["packages/cli/lib", "packages/cli/commands", "packages/cli/templates", "plugin"];
const REPO_DOCS = ["README.md", "AGENTS.md"];

// Layout of one product, the removed tracker and the pre-sf command form. A template may show the example id TD-1.
const DENIED = [
  /apps\/api/, /apps\/web/, /packages\/contracts/, /\bW1\b/, /\bTD-\d{2,}\b/, /\bPLANE_[A-Z]/,
  /\bsf (?:tracker|manifest|docs probe)\b/, /factory\.yaml/, /node scripts\//,
].map((pattern) => new RegExp(pattern.source, "i"));
// Names and ids of that product, kept as SHA-256 so this public test does not publish them. Short ones match as whole
// words or runs of hyphen parts; the rest match anywhere in the line (spaces collapsed), as substrings of the hashed
// lengths in SUBSTRING_LENGTHS.
const DENIED_WORD_HASHES = new Set([
  "234b5b671f805415ff7f3d26e37f78d1e40ea60fdfa5f61dce7624662afa7307",
  "f6f9f24500a9537c75a79368cebfef9c6ecdef6700d05b7020932ddd774a9921",
  "9866228a465e5eeec79f90d13c67b62515323a18ba1a310fec26165ec5069d7f",
  "39542bb3b059a205164adf68ea3c674f13392329dfc8307489b709eee63f2ba2",
  "174202d9c35ff314a9a28ba67d1d009600031b45d889eab66693fe339c365193",
  "e0bb4774422659093ed4512d627a77fe4fbccd6060a45df083f44cc49bbcddd0",
  "152d5f1737577f637062dc64ed4d8dd994493a56e3187d4d0690bebe5cfdff5f",
  "89dde90dd9c64c24bb093252cdbb847ca3f4b474baeef4418ee7228af5a20aec",
]);
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

const SUBSTRING_LENGTHS = [8, 10, 11, 17, 23];

const hyphenRuns = (word) => {
  const parts = word.split("-");
  return parts.flatMap((_, start) => parts.slice(start).map((__, length) => parts.slice(start, start + length + 1).join("-")));
};

const findDeniedWords = (line, hashes = DENIED_WORD_HASHES, substringLengths = SUBSTRING_LENGTHS) => {
  const lower = line.toLowerCase();
  const words = lower.split(/[^a-z0-9-]+/).filter(Boolean);
  const collapsed = lower.replace(/\s+/g, " ");
  const candidates = [
    ...words.flatMap(hyphenRuns),
    ...substringLengths.flatMap((length) =>
      Array.from({ length: Math.max(0, collapsed.length - length + 1) }, (_, start) => collapsed.slice(start, start + length))
    ),
  ];
  return [...new Set(candidates.filter((candidate) => hashes.has(sha256(candidate))))].map(
    (candidate) => `product word ${sha256(candidate).slice(0, 12)}`
  );
};
// Words that are a product's only where the shared engine names them; a seeded testing norm may suggest the tool.
const DENIED_OUTSIDE_TEMPLATES = [/stryker/i];

// Regex literals and JSON strings write "/" as "\/", which must not hide a word.
const findDenied = (text, file = "") => {
  const plain = text.replaceAll("\\/", "/");
  const patterns = file.startsWith("packages/cli/templates/") ? DENIED : [...DENIED, ...DENIED_OUTSIDE_TEMPLATES];
  const regexHits = patterns.filter((pattern) => pattern.test(plain)).map((pattern) => pattern.source);
  return [...regexHits, ...findDeniedWords(plain)];
};

const sharedFiles = () =>
  SHARED_CODE.flatMap((directory) =>
    readdirSync(path.join(REPO_ROOT, directory), { recursive: true }).map((entry) => path.posix.join(directory, entry.split(path.sep).join("/")))
  ).filter((file) => statSync(path.join(REPO_ROOT, file)).isFile());

test("shared code, templates, the plugin and the repo guides hold no product fact, tracker or node scripts/ command", () => {
  assert.equal(findDenied(String.raw`/\bapps\/web\//`).length, 1);
  assert.equal(DENIED_WORD_HASHES.size, 8);
  const exampleHashes = new Set([sha256("acme"), sha256("ac-7"), sha256("legacy route"), sha256("acmeshop")]);
  const find = (line) => findDeniedWords(line, exampleHashes, [8, 12]);
  assert.equal(find("import x from '@acme/ui'").length, 1);
  assert.equal(find("the acme-ts repo").length, 1);
  assert.equal(find("see AC-7-b and ac-70").length, 1);
  assert.equal(find("the Legacy  Route doc and legacy routes").length, 1);
  assert.equal(find("https://xacmeshops.example").length, 1);
  assert.deepEqual(find("acmetool, ac-70, legacy-route"), []);
  const files = [...sharedFiles(), ...REPO_DOCS];
  assert.ok(files.length > 50);
  const hits = files.flatMap((file) =>
    readFileSync(path.join(REPO_ROOT, file), "utf8")
      .split("\n")
      .flatMap((line, index) => findDenied(line, file).map((word) => `${file}:${index + 1}: ${word}`))
  );
  assert.deepEqual(hits, []);
});

test("every sf command that shared code names exists", async () => {
  const { COMMANDS } = await import("../../cli/command-table.mjs");
  const named = sharedFiles().flatMap((file) =>
    [...readFileSync(path.join(REPO_ROOT, file), "utf8").matchAll(/(?:usage: |Usage: |Run |\/\/ {3})sf ([a-z-]+)(?: ([a-z-]+))?/g)].map(([, first, second]) => ({ file, first, second }))
  );
  assert.ok(named.length > 5);
  for (const { file, first, second } of named) assert.ok(COMMANDS.has(`${first} ${second}`) || COMMANDS.has(first), `${file}: sf ${first} ${second ?? ""}`);
});
