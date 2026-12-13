// Markdown helpers shared by the harness checkers. Zero dependencies. Node 18+.
// Paths are resolved against process.cwd(): the checkers run from the repo root.

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

export const AC_ID = /\bAC-\d+\b/g;
export const INLINE_LINK = /!?\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
const REFERENCE_DEFINITION = /^ {0,3}\[[^\]]+\]:\s*(<[^>]*>|\S+)/gm;

export function walkMarkdown(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walkMarkdown(full));
    else if (entry.endsWith(".md")) out.push(full);
  }
  return out;
}

// Code is example text, not navigation: links inside it are neither followed nor checked.
export function stripCode(text) {
  return text
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, "")
    .replace(/`[^`\n]+`/g, "");
}

// Relative link targets of a markdown file, resolved to absolute paths.
// Skips URLs with a scheme (https:, mailto:, ...) and same-page anchors.
// A leading "/" is repo-root relative, as GitHub renders it.
export function extractLinks(file, text = readFileSync(file, "utf8")) {
  text = stripCode(text);
  const links = [];
  for (const re of [INLINE_LINK, REFERENCE_DEFINITION]) {
    for (const m of text.matchAll(re)) {
      const target = m[1].replace(/^<|>$/g, "");
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#")) continue;
      let pathPart = target.split(/[#?]/)[0];
      try {
        pathPart = decodeURI(pathPart);
      } catch {}
      const base = pathPart.startsWith("/") ? process.cwd() : path.dirname(file);
      links.push({ target, resolved: path.join(base, pathPart) });
    }
  }
  return links;
}

export const statusHeader = (text) => text.match(/^Status:[ \t]*(\S+)/m)?.[1].toLowerCase();

// Body of a "## <heading>" section without HTML comments; null when absent.
export function sectionBody(text, heading) {
  const m = text.match(new RegExp(`^##[ \\t]+${heading}[ \\t]*$([\\s\\S]*?)(?=^##[ \\t]|(?![\\s\\S]))`, "m"));
  return m ? m[1].replace(/<!--[\s\S]*?-->/g, "").trim() : null;
}

// Rows of the first pipe table in text, as arrays of trimmed cells, without the
// header and separator rows. A "\|" stays inside its cell.
export function tableRows(text) {
  const rows = [];
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("|")) {
      if (rows.length > 0) break;
      continue;
    }
    rows.push(line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.trim()));
  }
  return rows.slice(2);
}

// Key/value pairs of a leading "---" block; null when the file has none. Values
// stay strings (one pair of surrounding quotes is dropped) and the block is read
// line by line (no nesting, no multi-line).
export function frontMatter(text) {
  const match = text.replace(/^\uFEFF/, "").match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const pair = line.match(/^([A-Za-z][\w-]*):[ \t]*(.*)$/);
    if (pair) fields[pair[1]] = pair[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return fields;
}
