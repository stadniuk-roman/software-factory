import { rmSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { installedProject, runScript, writeFile } from "./helpers.mjs";

const checkArch = (dir) => runScript(dir, "check-arch.mjs");

function projectWithDomains(extraConfig = {}) {
  const dir = installedProject();
  writeFile(
    dir,
    "arch.config.json",
    JSON.stringify({
      layers: ["types", "repo", "service", "ui"],
      domains: [
        { name: "billing", path: "src/billing" },
        { name: "users", path: "src/users" },
      ],
      shared: ["src/lib"],
      aliases: { "@/": "src/" },
      ...extraConfig,
    })
  );
  writeFile(dir, "src/lib/format.ts", "export const format = (x) => String(x);\n");
  writeFile(dir, "src/billing/types/invoice.ts", "export type Invoice = { id: string };\n");
  writeFile(dir, "src/users/types/user.ts", "export type User = { id: string };\n");
  return dir;
}

test("7-3-check-arch:AC-1 no arch.config.json skips with exit 0", () => {
  const res = checkArch(installedProject());
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /no arch\.config\.json found — architecture check skipped/);
});

test("invalid JSON config exits 2", () => {
  const dir = installedProject();
  writeFile(dir, "arch.config.json", "{ nope");
  const res = checkArch(dir);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /arch\.config\.json is not valid JSON/);
});

test("config without domains exits 0", () => {
  const dir = installedProject();
  writeFile(dir, "arch.config.json", JSON.stringify({ domains: [] }));
  const res = checkArch(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /has no domains — architecture rules are NOT enforced/);
});

test("downward layer imports and shared imports pass", () => {
  const dir = projectWithDomains();
  writeFile(
    dir,
    "src/billing/service/charge.ts",
    [
      'import type { Invoice } from "../types/invoice";',
      'import { format } from "@/lib/format";',
      'import { z } from "zod";',
      "",
    ].join("\n")
  );
  const res = checkArch(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /sf check arch: OK \(\d+ file\(s\) in 2 domain\(s\), 0 warning\(s\)\)/);
});

test("7-3-check-arch:AC-2 upward layer import is a violation", () => {
  const dir = projectWithDomains();
  writeFile(dir, "src/billing/ui/panel.tsx", "export const Panel = () => null;\n");
  writeFile(dir, "src/billing/repo/store.ts", 'import { Panel } from "../ui/panel";\n');
  const res = checkArch(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /src\/billing\/repo\/store\.ts:1: layer "repo" imports "\.\.\/ui\/panel" from layer "ui"/);
});

test("cross-domain import is a violation (relative and alias)", () => {
  const dir = projectWithDomains();
  writeFile(dir, "src/billing/service/a.ts", 'import type { User } from "../../users/types/user";\n');
  writeFile(dir, "src/billing/service/b.ts", 'import type { User } from "@/users/types/user";\n');
  const res = checkArch(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /service\/a\.ts:1: imports "\.\.\/\.\.\/users\/types\/user" from domain "users"/);
  assert.match(res.stderr, /service\/b\.ts:1: imports "@\/users\/types\/user" from domain "users"/);
});

test("require(), dynamic import() and re-exports are detected", () => {
  const dir = projectWithDomains();
  writeFile(dir, "src/billing/types/a.js", 'const u = require("../../users/types/user");\n');
  writeFile(dir, "src/billing/types/b.ts", 'const u = await import("../../users/types/user");\n');
  writeFile(dir, "src/billing/types/c.ts", 'export { User } from "../../users/types/user";\n');
  const res = checkArch(dir);
  assert.equal(res.status, 1);
  for (const file of ["a.js", "b.ts", "c.ts"]) {
    assert.match(res.stderr, new RegExp(`types/${file.replace(".", "\\.")}:1: imports`));
  }
});

test("multi-line import statements are detected", () => {
  const dir = projectWithDomains();
  writeFile(dir, "src/billing/service/multi.ts", 'import {\n  User,\n} from "../../users/types/user";\n');
  const res = checkArch(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /service\/multi\.ts:3: imports/);
});

test("node_modules inside a domain is skipped", () => {
  const dir = projectWithDomains();
  writeFile(dir, "src/billing/node_modules/pkg/index.js", 'require("../../../users/types/user");\n');
  assert.equal(checkArch(dir).status, 0);
});

test("file outside any layer directory is a warning", () => {
  const dir = projectWithDomains();
  writeFile(dir, "src/billing/helpers.ts", 'import { Panel } from "./ui/panel";\n');
  writeFile(dir, "src/billing/ui/panel.tsx", "export const Panel = () => null;\n");
  const res = checkArch(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /WARN\s+src\/billing\/helpers\.ts is not in a layer directory \(types, repo, service, ui\)/);
});

test("index file at the domain root is exempt from the layer warning", () => {
  const dir = projectWithDomains();
  writeFile(dir, "src/billing/index.ts", 'export * from "./types/invoice";\n');
  const res = checkArch(dir);
  assert.equal(res.status, 0, res.output);
  assert.doesNotMatch(res.stderr, /index\.ts is not in a layer/);
});

test("aliases fall back to tsconfig.json paths, comments and trailing commas allowed", () => {
  const dir = projectWithDomains({ aliases: undefined });
  writeFile(
    dir,
    "tsconfig.json",
    '{\n  // app paths\n  "compilerOptions": {\n    /* root */ "baseUrl": ".",\n    "paths": { "@/*": ["src/*"], "exact": ["src/lib/format"], },\n  },\n}\n'
  );
  writeFile(dir, "src/billing/service/b.ts", 'import type { User } from "@/users/types/user";\n');
  const res = checkArch(dir);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /service\/b\.ts:1: imports "@\/users\/types\/user" from domain "users"/);
});

test("tsconfig paths resolve relative to baseUrl", () => {
  const dir = projectWithDomains({ aliases: undefined });
  writeFile(dir, "tsconfig.json", JSON.stringify({ compilerOptions: { baseUrl: "src", paths: { "~/*": ["*"] } } }));
  writeFile(dir, "src/billing/service/b.ts", 'import type { User } from "~/users/types/user";\n');
  assert.equal(checkArch(dir).status, 1);
});

test("aliases in arch.config.json take precedence over tsconfig.json", () => {
  const dir = projectWithDomains({ aliases: {} });
  writeFile(dir, "tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@/*": ["src/*"] } } }));
  writeFile(dir, "src/billing/service/b.ts", 'import type { User } from "@/users/types/user";\n');
  assert.equal(checkArch(dir).status, 0);
});

test("unparseable tsconfig.json is a warning, not a crash", () => {
  const dir = projectWithDomains({ aliases: undefined });
  writeFile(dir, "tsconfig.json", "{ broken");
  const res = checkArch(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /could not read tsconfig\.json/);
});

test("7-3-check-arch:AC-3 tsconfig paths are inherited through relative extends", () => {
  const dir = projectWithDomains({ aliases: undefined });
  writeFile(dir, "config/tsconfig.base.json", JSON.stringify({ compilerOptions: { baseUrl: "..", paths: { "@/*": ["src/*"] } } }));
  writeFile(dir, "tsconfig.json", '{ "extends": "./config/tsconfig.base", "compilerOptions": { "strict": true } }\n');
  writeFile(dir, "src/billing/service/b.ts", 'import type { User } from "@/users/types/user";\n');
  const res = checkArch(dir);
  assert.equal(res.status, 1, res.output);
  assert.match(res.stderr, /service\/b\.ts:1: imports "@\/users\/types\/user" from domain "users"/);
});

test("inherited paths without baseUrl resolve from the declaring config's directory", () => {
  const dir = projectWithDomains({ aliases: undefined });
  writeFile(dir, "src/tsconfig.paths.json", JSON.stringify({ compilerOptions: { paths: { "#/*": ["./*"] } } }));
  writeFile(dir, "tsconfig.json", JSON.stringify({ extends: ["@tsconfig/strictest", "./src/tsconfig.paths.json"] }));
  writeFile(dir, "src/billing/service/b.ts", 'import type { User } from "#/users/types/user";\n');
  assert.equal(checkArch(dir).status, 1);
});

test("child baseUrl overrides the inherited one", () => {
  const dir = projectWithDomains({ aliases: undefined });
  writeFile(dir, "tsconfig.base.json", JSON.stringify({ compilerOptions: { baseUrl: "nowhere", paths: { "~/*": ["*"] } } }));
  writeFile(dir, "tsconfig.json", JSON.stringify({ extends: "./tsconfig.base.json", compilerOptions: { baseUrl: "src" } }));
  writeFile(dir, "src/billing/service/b.ts", 'import type { User } from "~/users/types/user";\n');
  assert.equal(checkArch(dir).status, 1);
});

test("circular extends is a warning, not a hang", () => {
  const dir = projectWithDomains({ aliases: undefined });
  writeFile(dir, "tsconfig.json", JSON.stringify({ extends: "./tsconfig.other.json" }));
  writeFile(dir, "tsconfig.other.json", JSON.stringify({ extends: "./tsconfig.json" }));
  const res = checkArch(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stderr, /circular extends/);
});

test("malformed domains are a clear error, not a stack trace", () => {
  for (const domains of [[{ name: "x" }], { billing: "src/billing" }]) {
    const dir = installedProject();
    writeFile(dir, "arch.config.json", JSON.stringify({ domains }));
    const res = checkArch(dir);
    assert.equal(res.status, 2);
    assert.match(res.stderr, /"domains" must be an array of \{ "name": string, "path": string \}/);
    assert.doesNotMatch(res.stderr, /at .*check-arch\.mjs/);
  }
});

test("the longest matching alias wins regardless of config order", () => {
  const dir = projectWithDomains({ aliases: { "@/": "nowhere/", "@/users/": "src/users/" } });
  writeFile(dir, "src/billing/service/b.ts", 'import type { User } from "@/users/types/user";\n');
  const res = checkArch(dir);
  assert.equal(res.status, 1, res.output);
  assert.match(res.stderr, /from domain "users"/);
});

test("the skip notice points to no scripts/ file", () => {
  const dir = installedProject();
  rmSync(path.join(dir, "arch.config.json"), { force: true });
  const res = checkArch(dir);
  assert.equal(res.status, 0, res.output);
  assert.match(res.stdout, /"domains"/);
  assert.doesNotMatch(res.stdout, /scripts\//);
});
