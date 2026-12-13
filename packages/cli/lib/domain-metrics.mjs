// Per-domain file, test and TODO counts. Zero dependencies. Node 18+.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";

const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage"]);
const TEST_PATTERN = /\.(test|spec)\.[jt]sx?$|__tests__/;

function walkCode(dir) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walkCode(full));
    else if (CODE_EXTENSIONS.has(path.extname(entry))) files.push(full);
  }
  return files;
}

export function domainMetrics(root, domain) {
  const files = walkCode(path.resolve(root, domain.path));
  const testFiles = files.filter((file) => TEST_PATTERN.test(file));
  const sourceFiles = files.length - testFiles.length;
  let todoCount = 0;
  for (const file of files) {
    todoCount += (readFileSync(file, "utf8").match(/\b(TODO|FIXME)\b/g) ?? []).length;
  }
  const testRatio = sourceFiles > 0 ? (testFiles.length / sourceFiles).toFixed(2) : "—";
  return { name: domain.name, sourceFiles, testFiles: testFiles.length, testRatio, todoCount };
}
