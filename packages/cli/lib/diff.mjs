// Git diff access and unified-diff parsing for check-risk, check-intake and
// check-gates. Zero dependencies. Node 18+.

import { spawnSync } from "node:child_process";

// Fixed prefixes, no rename detection and unquoted paths: the user's diff.*
// and core.quotePath settings must not change what the checks see.
const DIFF_BASE = ["-c", "core.quotePath=false", "diff", "-U0", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/"];

// Output of `git diff <extraArgs> <base>...HEAD`. Throws an Error whose message
// says how to fix an unreachable base.
export function readDiff(base, extraArgs = []) {
  if (base.startsWith("-")) throw new Error(`invalid base "${base}": pass a branch or commit, not an option`);
  const res = spawnSync("git", [...DIFF_BASE, ...extraArgs, `${base}...HEAD`], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (res.error) throw new Error(`git diff failed: ${res.error.message}`);
  if (res.status !== 0) {
    const reason = (res.stderr || "git failed").trim().split("\n")[0].replace(/^fatal: |\.$/g, "");
    throw new Error(`cannot diff against "${base}": ${reason}. Fetch the base branch or pass --base <ref>.`);
  }
  return res.stdout;
}

// Paths changed since the base. NUL-separated (-z), so a name with a quote,
// backslash or newline is read as is.
export const changedPaths = (base) => readDiff(base, ["--name-only", "-z"]).split("\0").filter(Boolean);

// Decodes the inside of a C-style quoted git path: \" \\ \t \n and octal bytes
// such as \303\251. git quotes names with a quote, backslash or control
// character even when core.quotePath=false.
const SIMPLE_ESCAPES = { t: 9, n: 10, r: 13, a: 7, b: 8, f: 12, v: 11 };
function unquoteGitPath(body) {
  const chars = [...body];
  const bytes = [];
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== "\\") {
      bytes.push(...Buffer.from(chars[i]));
      continue;
    }
    const next = chars[++i];
    if (/[0-7]/.test(next)) {
      bytes.push(parseInt(chars.slice(i, i + 3).join(""), 8));
      i += 2;
    } else bytes.push(SIMPLE_ESCAPES[next] ?? next.charCodeAt(0));
  }
  return Buffer.from(bytes).toString("utf8");
}

// The path of a "diff --git" header line: plain ("a/x b/x", the same path
// twice because renames are off) or quoted ("a/x\ty" "b/x\ty").
function headerPath(line) {
  const plain = line.match(/^diff --git a\/([^\n]+) b\/\1$/);
  if (plain) return plain[1];
  const quoted = line.match(/^diff --git "a\/((?:[^"\\]|\\.)*)" "b\/((?:[^"\\]|\\.)*)"$/);
  return quoted ? unquoteGitPath(quoted[2]) : null;
}

// Parses `git diff -U0 --no-renames` output into
// [{ path, status: "added" | "deleted" | "modified", added: [{ line, text }], removed: [{ line, text }] }].
// Added lines are numbered in the new file, removed lines in the old one.
export function parseUnifiedDiff(diff) {
  const files = [];
  let file = null;
  let inHeader = false;
  let oldLine = 0;
  let newLine = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const headerFilePath = headerPath(line);
      if (headerFilePath === null) throw new Error(`cannot parse the diff header: ${line}`);
      file = { path: headerFilePath, status: "modified", added: [], removed: [] };
      files.push(file);
      inHeader = true;
      continue;
    }
    if (!file) continue;
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      inHeader = false;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (inHeader) {
      if (line.startsWith("new file mode")) file.status = "added";
      else if (line.startsWith("deleted file mode")) file.status = "deleted";
      continue;
    }
    if (line.startsWith("+")) file.added.push({ line: newLine++, text: line.slice(1) });
    else if (line.startsWith("-")) file.removed.push({ line: oldLine++, text: line.slice(1) });
    else if (line.startsWith(" ")) {
      oldLine++;
      newLine++;
    }
  }
  return files;
}
