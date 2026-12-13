import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTempDir, writeFile } from "./helpers/harness.mjs";
import { BUILTIN_RULES, DEFAULT_POLICY, POLICY_VERSION, PROTECTED_FLOOR, evaluate, loadPolicy } from "../lib/policy.mjs";

const ROOT = "/work/app";
const CONTEXT = { root: ROOT, cwd: ROOT, currentBranch: "feature", pathExists: () => false };
const decide = (policy, kind, value) => evaluate(policy, { kind, value }, CONTEXT).decision;

const load = (content) => {
  const dir = makeTempDir();
  writeFile(dir, "harness.guard.json", typeof content === "string" ? content : JSON.stringify(content));
  return loadPolicy(dir);
};

const FLOOR_FILES = ["harness.guard.json", ".claude/settings.json", ".claude/settings.local.json"];

test("the format version this sf reads is 1, and the floor names the guard file and the Claude settings", () => {
  assert.equal(POLICY_VERSION, 1);
  assert.deepEqual([...PROTECTED_FLOOR], FLOOR_FILES);
});

test("guard-package is a built-in rule on by default", () => {
  assert.ok(BUILTIN_RULES.includes("guard-package"));
  assert.ok(DEFAULT_POLICY.deniedCommands.includes("guard-package"));
});

test("version 1: every list key extends the defaults", () => {
  const { policy, problems, legacy } = load({
    version: 1,
    sensitivePaths: ["*.p12"],
    protectedBranches: ["release"],
    selfProtected: ["infra/"],
    deniedCommands: [{ pattern: "terraform apply", message: "Apply from CI." }],
  });
  assert.deepEqual(problems, []);
  assert.equal(legacy, false);
  assert.deepEqual(policy.sensitivePaths, [...DEFAULT_POLICY.sensitivePaths, "*.p12"]);
  assert.deepEqual(policy.protectedBranches, ["main", "master", "release"]);
  assert.deepEqual(policy.selfProtected, [...DEFAULT_POLICY.selfProtected, "infra/"]);
  assert.deepEqual(policy.deniedCommands, [...BUILTIN_RULES, { pattern: "terraform apply", message: "Apply from CI." }]);
});

test("version 1: a lone custom rule keeps every built-in rule on", () => {
  const { policy } = load({ version: 1, deniedCommands: [{ pattern: "terraform apply", message: "Apply from CI." }] });
  assert.equal(decide(policy, "command", "git push --force origin feature"), "deny");
  assert.equal(decide(policy, "command", "git push origin main"), "deny");
  assert.equal(decide(policy, "command", "terraform apply"), "deny");
});

test("version 1: an empty list means no additions, not no rules", () => {
  const { policy, problems } = load({ version: 1, sensitivePaths: [], protectedBranches: [], selfProtected: [], deniedCommands: [] });
  assert.deepEqual(problems, []);
  assert.deepEqual(policy.sensitivePaths, DEFAULT_POLICY.sensitivePaths);
  assert.deepEqual(policy.protectedBranches, DEFAULT_POLICY.protectedBranches);
  assert.deepEqual(policy.selfProtected, DEFAULT_POLICY.selfProtected);
  assert.deepEqual(policy.deniedCommands, [...BUILTIN_RULES]);
  assert.equal(decide(policy, "command", "git push --force origin feature"), "deny");
});

test("version 1: !entry removes a default", () => {
  const { policy, problems } = load({
    version: 1,
    sensitivePaths: ["!*.key"],
    protectedBranches: ["!master"],
    selfProtected: ["!.git/config"],
    deniedCommands: ["!ci-rerun", "force-push"],
  });
  assert.deepEqual(problems, []);
  assert.ok(!policy.sensitivePaths.includes("*.key") && !policy.sensitivePaths.includes("!*.key"));
  assert.deepEqual(policy.protectedBranches, ["main"]);
  assert.ok(!policy.selfProtected.includes(".git/config"));
  assert.deepEqual(policy.deniedCommands, BUILTIN_RULES.filter((rule) => rule !== "ci-rerun"));
  assert.equal(decide(policy, "read", "certs/server.key"), "allow");
  assert.equal(decide(policy, "command", "gh run rerun 42"), "allow");
  assert.equal(decide(policy, "command", "git push origin master"), "allow");
  assert.equal(decide(policy, "write", ".git/config"), "allow");
});

test("version 1: !pattern that names no default is a re-include in a path list", () => {
  const { policy, problems } = load({ version: 1, sensitivePaths: ["!secrets/public/"] });
  assert.deepEqual(problems, []);
  assert.equal(policy.sensitivePaths.at(-1), "!secrets/public/");
  assert.equal(decide(policy, "read", "secrets/public/key.txt"), "allow");
  assert.equal(decide(policy, "read", "secrets/db.json"), "deny");
});

test("version 1: an opt-out that names nothing is a problem", () => {
  const { problems } = load({ version: 1, protectedBranches: ["!develop"], deniedCommands: ["!nope", "nope"] });
  const text = problems.join("\n");
  assert.match(text, /"!develop" in "protectedBranches" removes no default/);
  assert.match(text, /unknown deniedCommands rule "!nope"/);
  assert.match(text, /unknown deniedCommands rule "nope"/);
});

test("the floor stays selfProtected in a legacy file that replaces selfProtected", () => {
  const { policy, problems, legacy } = load({ selfProtected: [".github/workflows/"] });
  assert.deepEqual(problems, []);
  assert.equal(legacy, true);
  for (const file of FLOOR_FILES) assert.equal(decide(policy, "write", file), "ask", file);
  assert.equal(decide(policy, "write", ".git/config"), "allow");
});

test("the floor cannot be opted out in version 1, by !entry or by a re-include pattern", () => {
  const { policy, problems } = load({ version: 1, selfProtected: ["!harness.guard.json", "!.claude/", "!.claude/**", "!**"] });
  assert.match(problems.join("\n"), /"harness\.guard\.json" is always selfProtected/);
  for (const file of FLOOR_FILES) assert.equal(decide(policy, "write", file), "ask", file);
});

test("legacy: a file with no version keeps the replace semantics", () => {
  const { policy, problems, legacy } = load({ deniedCommands: [{ pattern: "terraform apply", message: "no" }], protectedBranches: ["release"] });
  assert.deepEqual(problems, []);
  assert.equal(legacy, true);
  assert.deepEqual(policy.deniedCommands, [{ pattern: "terraform apply", message: "no" }]);
  assert.deepEqual(policy.protectedBranches, ["release"]);
  assert.equal(decide(policy, "command", "git push --force origin feature"), "allow");
  assert.deepEqual(load({ deniedCommands: [] }).policy.deniedCommands, []);
});

test("no file is not legacy", () => {
  assert.equal(loadPolicy(makeTempDir()).legacy, false);
});

test("$schema is accepted and ignored; a non-string $schema is a problem", () => {
  const { policy, problems } = load({ $schema: "https://example.com/guard.schema.json", version: 1 });
  assert.deepEqual(problems, []);
  assert.ok(!("$schema" in policy));
  assert.match(load({ $schema: 3, version: 1 }).problems.join("\n"), /"\$schema" must be a string/);
});

test("acknowledged records reasons and changes no decision; a malformed one is a problem", () => {
  const optOut = { version: 1, selfProtected: ["!.claude/"] };
  const plain = load(optOut);
  const acknowledged = load({ ...optOut, acknowledged: { "!.claude/": "Skills stay editable (decided by the owner, 2026-12-01)." } });
  assert.deepEqual(acknowledged.problems, []);
  assert.deepEqual(acknowledged.policy, plain.policy);
  assert.ok(!("acknowledged" in acknowledged.policy));
  for (const [kind, value] of [
    ["write", ".claude/agents/x.md"],
    ["write", ".claude/settings.json"],
    ["write", "harness.guard.json"],
    ["read", ".env"],
    ["write", ".github/workflows/ci.yml"],
    ["command", "rm -rf .claude/agents"],
    ["command", "mv .claude/skills /tmp/x"],
    ["command", "git push origin main"],
  ]) {
    assert.equal(decide(acknowledged.policy, kind, value), decide(plain.policy, kind, value), `${kind} ${value}`);
  }
  assert.deepEqual(load({ selfProtected: ["!.claude/"], acknowledged: { "!.claude/": "Legacy files may record it too." } }).problems, []);
  for (const [acknowledgedValue, problem] of [
    [["!.claude/"], /"acknowledged" must be an object/],
    [{ ".claude/": "why" }, /key "\.claude\/" must be a "!" entry/],
    [{ "!.claude/": " " }, /"!\.claude\/" needs a non-empty reason/],
    [{ "!.claude/": 1 }, /"!\.claude\/" needs a non-empty reason/],
  ]) {
    assert.match(load({ ...optOut, acknowledged: acknowledgedValue }).problems.join("\n"), problem);
  }
});

test("a version that is not a positive integer is a problem", () => {
  for (const version of ["1", 0, -1, 1.5, null]) {
    assert.match(load({ version }).problems.join("\n"), /"version" must be a positive integer/, String(version));
  }
});

test("a newer version than this sf reads is a problem and applies the defaults and the floor", () => {
  const { policy, problems, legacy } = load({ version: 2, protectedBranches: ["!main"], selfProtected: ["!harness.guard.json"] });
  assert.deepEqual(problems, ["harness.guard.json needs a newer sf (version 2; this sf reads version 1)"]);
  assert.equal(legacy, false);
  assert.deepEqual(policy.protectedBranches, DEFAULT_POLICY.protectedBranches);
  assert.deepEqual(policy.selfProtected, DEFAULT_POLICY.selfProtected);
  for (const file of FLOOR_FILES) assert.equal(decide(policy, "write", file), "ask", file);
});

test("the floor holds for a policy built without loadPolicy", () => {
  const policy = { ...DEFAULT_POLICY, selfProtected: [] };
  for (const file of FLOOR_FILES) assert.equal(decide(policy, "write", file), "ask", file);
  assert.equal(decide(policy, "command", "rm .claude/settings.json"), "ask");
});

test("an invalid key keeps its default while the valid keys apply", () => {
  const { policy, problems } = load({ version: 1, protectedBranches: ["release"], sensitivePaths: "x", extra: 1 });
  assert.equal(problems.length, 2);
  assert.deepEqual(policy.protectedBranches, ["main", "master", "release"]);
  assert.deepEqual(policy.sensitivePaths, DEFAULT_POLICY.sensitivePaths);
});

const GUARD_PACKAGE_CASES = [
  ["pnpm add -D -E sf-harness@1.0.0", "ask"],
  ["npm install sf-harness", "ask"],
  ["npm i sf-harness-core", "ask"],
  ["yarn add sf-harness", "ask"],
  ["pnpm remove sf-harness", "ask"],
  ["pnpm update sf-harness --latest", "ask"],
  ["pnpm patch sf-harness-core", "ask"],
  ['pnpm add "sf-harness@npm:other@1"', "ask"],
  ["pnpm add sf@npm:sf-harness@0.0.1", "ask"],
  ["pnpm add !sf-harness", "ask"],
  ['pnpm up "sf-*"', "ask"],
  ['pnpm up "sf-harness*"', "ask"],
  ["pnpm --filter sf-harness add lodash", "allow"],
  ["pnpm -F sf-harness-core add lodash", "allow"],
  ["yarn workspace sf-harness add lodash", "allow"],
  ["pnpm add sf-harnessx", "allow"],
  ["pnpm add sf-harness-corex", "allow"],
  ["pnpm add sf-harness-cli", "allow"],
  ["pnpm add my-sf-harness", "allow"],
  ["echo pnpm add sf-harness", "allow"],
  ["pnpm add ./vendor/sf", "ask"],
  ["pnpm add ../sf", "ask"],
  ["npm install /tmp/sf", "ask"],
  ["npm i ~/sf", "ask"],
  ["pnpm add file:../sf", "ask"],
  ["pnpm add link:../sf", "ask"],
  ["yarn add sf@file:../sf", "ask"],
  ["npm install ./sf-harness-1.0.0.tgz", "ask"],
  ["pnpm add https://example.com/x.tgz", "ask"],
  ["npm install x.tar.gz", "ask"],
  ["pnpm remove ./x", "allow"],
  ["pnpm add lodash@4.17.21", "allow"],
  ["bun add sf-harness", "ask"],
  ["bun a sf-harness", "ask"],
  ["bun add -d sf-harness-core", "ask"],
  ["bun remove sf-harness", "ask"],
  ["bun update sf-harness", "ask"],
  ["bun add ./vendor/sf", "ask"],
  ["bun link sf-harness", "ask"],
  ["bun patch sf-harness", "ask"],
  ["bun pm pkg set scripts.sf=true", "ask"],
  ["bun --cwd app add sf-harness", "ask"],
  ["bun add lodash", "allow"],
  ["bun install", "allow"],
  ["bun pm ls", "allow"],
  ["bun run sf-harness", "allow"],
  ["npx pnpm add sf-harness", "ask"],
  ["npx -y npm install sf-harness-core", "ask"],
  ["npx --package pnpm pnpm add ./x.tgz", "ask"],
  ["corepack pnpm add sf-harness", "ask"],
  ["corepack yarn@4.1.0 add sf-harness", "ask"],
  ["corepack pnpm@9.0.0 link ../sf", "ask"],
  ["bunx npm install sf-harness", "ask"],
  ["npx pnpm install", "allow"],
  ["npx sf-harness --help", "allow"],
  ["corepack enable", "allow"],
  ["corepack pnpm add lodash", "allow"],
  ["pnpm add @stadniuk-roman/sf@0.0.1", "ask"],
  ["pnpm add -D @stadniuk-roman/sf", "ask"],
  ["pnpm --filter app add @stadniuk-roman/sf-core@latest", "ask"],
  ["pnpm install @stadniuk-roman/sf@file:../sf", "ask"],
  ["npm install @stadniuk-roman/sf-core", "ask"],
  ["npm i --save-dev @stadniuk-roman/sf@0.9.0", "ask"],
  ["yarn add @stadniuk-roman/sf", "ask"],
  ["pnpm remove @stadniuk-roman/sf", "ask"],
  ["pnpm rm @stadniuk-roman/sf", "ask"],
  ["npm uninstall @stadniuk-roman/sf", "ask"],
  ["pnpm update @stadniuk-roman/sf --latest", "ask"],
  ["pnpm up @stadniuk-roman/sf", "ask"],
  ["yarn upgrade @stadniuk-roman/sf", "ask"],
  ["pnpm link @stadniuk-roman/sf", "ask"],
  ['pnpm add "@stadniuk-roman/sf@npm:other@1"', "ask"],
  ["pnpm add sf@npm:@stadniuk-roman/sf@0.0.1", "ask"],
  ["cd app && sudo npm install @stadniuk-roman/sf", "ask"],
  ["npm pkg set scripts.sf=true", "ask"],
  ["npm pkg delete scripts.sf", "ask"],
  ["pnpm pkg set scripts.sf=true", "ask"],
  ["pnpm pkg delete scripts.sf", "ask"],
  ["npm set-script sf true", "ask"],
  ["pnpm update --latest", "ask"],
  ["pnpm up -L", "ask"],
  ["pnpm -r update --latest", "ask"],
  ["yarn upgrade --latest", "ask"],
  ["npm update --latest", "ask"],
  ['pnpm up "@stadniuk-roman/*"', "ask"],
  ['pnpm update "@stadniuk-roman/*" --latest', "ask"],
  ['yarn up "@stadniuk-roman/*"', "ask"],
  ['pnpm add "@stadniuk-roman/s*"', "ask"],
  ["npm r @stadniuk-roman/sf", "ask"],
  ["npm isntall @stadniuk-roman/sf", "ask"],
  ["npm ins @stadniuk-roman/sf", "ask"],
  ["npm inst @stadniuk-roman/sf", "ask"],
  ["npm insta @stadniuk-roman/sf", "ask"],
  ["npm instal @stadniuk-roman/sf", "ask"],
  ["npm isnt @stadniuk-roman/sf", "ask"],
  ["npm isnta @stadniuk-roman/sf", "ask"],
  ["npm isntal @stadniuk-roman/sf", "ask"],
  ["npm it @stadniuk-roman/sf", "ask"],
  ["npm install-test @stadniuk-roman/sf", "ask"],
  ["npm install-ci-test @stadniuk-roman/sf", "ask"],
  ["npm udpate @stadniuk-roman/sf", "ask"],
  ["npm un @stadniuk-roman/sf", "ask"],
  ["npm unlink @stadniuk-roman/sf", "ask"],
  ["pnpm link ../software-factory/packages/cli", "ask"],
  ["npm link ../sf", "ask"],
  ["yarn link ../sf", "ask"],
  ["npm ln ../sf", "ask"],
  ["pnpm patch @stadniuk-roman/sf-core", "ask"],
  ["pnpm patch-commit node_modules/.pnpm_patches/x", "ask"],
  ["yarn patch @stadniuk-roman/sf", "ask"],
  ["yarn patch-commit -s /tmp/x", "ask"],
  ["npm patch @stadniuk-roman/sf", "ask"],
  ["pnpm --reporter silent add @stadniuk-roman/sf", "ask"],
  ["npm -w app install @stadniuk-roman/sf", "ask"],
  ["yarn workspace app add @stadniuk-roman/sf", "ask"],
  ["pnpm --filter @stadniuk-roman/sf add lodash", "allow"],
  ["pnpm -F @stadniuk-roman/sf-core add lodash", "allow"],
  ["pnpm --filter=@stadniuk-roman/sf add lodash", "allow"],
  ["pnpm --filter @stadniuk-roman/sf install", "allow"],
  ["yarn workspace @stadniuk-roman/sf add lodash", "allow"],
  ["npm -w @stadniuk-roman/sf install lodash", "allow"],
  ["pnpm --filter @stadniuk-roman/sf test", "allow"],
  ["pnpm run update", "allow"],
  ["pnpm update", "allow"],
  ["pnpm update lodash --latest", "allow"],
  ['pnpm up "@types/*"', "allow"],
  ["npm pkg get scripts", "allow"],
  ["pnpm install", "allow"],
  ["pnpm install --frozen-lockfile", "allow"],
  ["npm ci", "allow"],
  ["npm install", "allow"],
  ["yarn", "allow"],
  ["pnpm add lodash", "allow"],
  ["pnpm add @stadniuk-roman/sfx", "allow"],
  ["pnpm add @stadniuk-roman/sf-corex", "allow"],
  ["npm pkg get name", "allow"],
  ["pnpm exec sf verify", "allow"],
  ["git commit -m 'pnpm add @stadniuk-roman/sf'", "allow"],
  ["echo pnpm add @stadniuk-roman/sf", "allow"],
];
for (const [command, expected] of GUARD_PACKAGE_CASES) {
  test(`guard-package: ${command} → ${expected}`, () => {
    assert.equal(decide(DEFAULT_POLICY, "command", command), expected);
  });
}

test("guard-package matches a long wildcard name in linear time", () => {
  assert.equal(decide(DEFAULT_POLICY, "command", `pnpm add "${"*a".repeat(20000)}"`), "allow");
  assert.equal(decide(DEFAULT_POLICY, "command", `pnpm add "${"*".repeat(20000)}"`), "ask");
});

test("guard-package says why it asks, and !guard-package switches it off", () => {
  const result = evaluate(DEFAULT_POLICY, { kind: "command", value: "pnpm add @stadniuk-roman/sf@0.0.1" }, CONTEXT);
  assert.match(result.message, /guard code/);
  assert.match(result.message, /sf-harness dependency/);
  const { policy } = load({ version: 1, deniedCommands: ["!guard-package"] });
  assert.equal(decide(policy, "command", "pnpm add @stadniuk-roman/sf@0.0.1"), "allow");
});
