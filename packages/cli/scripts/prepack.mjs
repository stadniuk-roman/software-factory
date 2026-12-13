// prepack: ship the repo-level plugin/ and its marketplace file inside the published package, so one version of the CLI
// carries the skills that call it and a product repo installs the plugin from node_modules.
import { cpSync, existsSync, rmSync } from "node:fs";
import path from "node:path";

const repoRoot = path.join(import.meta.dirname, "..", "..", "..");
const packageRoot = path.join(import.meta.dirname, "..");

for (const name of [".claude-plugin", "plugin"]) {
  const source = path.join(repoRoot, name);
  const target = path.join(packageRoot, name);
  if (!existsSync(source)) {
    console.error(`prepack: ${source} not found`);
    process.exit(1);
  }
  rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true });
}
