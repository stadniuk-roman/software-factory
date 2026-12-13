// Docs a project owns that still name an sf command removed in 1.0.0, or a workflow file the repo does not have.
// Only code (inline spans and fenced blocks) is read: Markdown links are already checked by sf check docs, and a path
// or command written in backticks is not a link.

import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const REMOVED_COMMAND =
  /\bsf (?:tracker|docs probe|manifest check|check spec-hygiene|quality|metrics --now|init --preset|init --factory|maturity|gardening-guard|evals run)(?![\w-])/g;
const WORKFLOW_PATH = /\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml(?![\w-]|\.\w)/g;
// A fence left open runs to the end of the file, as Markdown renders it.
const FENCED_BLOCK = /^ {0,3}(`{3,}|~{3,})[^\n]*\n([\s\S]*?)(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm;
const INLINE_CODE = /`([^`\n]+)`/g;

// History is meant to name what was removed: release notes, changelogs, decision records, archives and finished plans
// are not read.
const HISTORY_DIRECTORY = new Set(["archive", "releases", "changelog", "decisions", "completed"]);
const isHistory = (relative) =>
  /^changelog/i.test(path.basename(relative)) || relative.split("/").slice(0, -1).some((segment) => HISTORY_DIRECTORY.has(segment.toLowerCase()));

function codeOf(text) {
  const blocks = [...text.matchAll(FENCED_BLOCK)].map((match) => match[2]);
  const spans = [...text.replace(FENCED_BLOCK, "").matchAll(INLINE_CODE)].map((match) => match[1]);
  return [...blocks, ...spans].join("\n");
}

// Symlinks are not followed: a doc must be a file inside the repo.
const isFile = (full) => lstatSync(full, { throwIfNoEntry: false })?.isFile() ?? false;
const isDirectory = (full) => lstatSync(full, { throwIfNoEntry: false })?.isDirectory() ?? false;

function markdownUnder(root, relative) {
  const full = path.join(root, relative);
  if (!isDirectory(full)) return [];
  return readdirSync(full).flatMap((entry) => {
    const child = relative ? `${relative}/${entry}` : entry;
    if (isDirectory(path.join(root, child))) return markdownUnder(root, child);
    return entry.endsWith(".md") && isFile(path.join(root, child)) ? [child] : [];
  });
}

function projectDocs(root) {
  const topLevel = readdirSync(root).filter((entry) => entry.endsWith(".md") && isFile(path.join(root, entry)));
  // sf 0.9 seeded evals/: its README told readers to run the removed sf evals run.
  return [...topLevel, ...markdownUnder(root, "docs"), ...markdownUnder(root, "evals")];
}

// One entry per doc and stale name: { file, name, kind: "command" | "workflow" }.
export function staleReferences(root) {
  const found = [];
  for (const file of projectDocs(root)) {
    if (isHistory(file)) continue;
    const code = codeOf(readFileSync(path.join(root, file), "utf8"));
    const commands = new Set([...code.matchAll(REMOVED_COMMAND)].map((match) => match[0]));
    const workflows = new Set([...code.matchAll(WORKFLOW_PATH)].map((match) => match[0]).filter((workflow) => !existsSync(path.join(root, workflow))));
    for (const name of commands) found.push({ file, name, kind: "command" });
    for (const name of workflows) found.push({ file, name, kind: "workflow" });
  }
  return found;
}

export const describeStaleReference = ({ file, name, kind }) =>
  kind === "command" ? `${file} names \`${name}\`, removed in sf 1.0.0` : `${file} names \`${name}\`, which does not exist`;
