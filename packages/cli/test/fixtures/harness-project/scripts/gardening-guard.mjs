// Fixture stand-in for the script harness-starter installs: runs the sf command that replaced it.
import { spawnSync } from "node:child_process";

process.exit(spawnSync(process.execPath, [process.env.SF_BIN, "gardening-guard", ...process.argv.slice(2)], { stdio: "inherit" }).status ?? 1);
