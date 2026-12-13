// Guardrail policy shared by the Claude PreToolUse hook, the git hooks and
// check-docs. Zero dependencies. Node 18+. Pure: callers pass the project root,
// cwd and current branch, so every adapter and every test runs the same rules.
//
//   evaluate(policy, { kind: "command" | "read" | "write", value, glob? }, context)
//     → { decision: "allow" | "ask" | "deny", message }
//
// A read may carry a glob relative to its path (Grep's glob); it is checked as
// the files it may match.
//
// Path patterns use a gitignore subset: "name" matches at any depth, a
// pattern with an inner "/" is anchored to the project root, "dir/" matches
// everything under dir, "*" and "?" match within one path segment, "**/"
// matches zero or more directories, "**" matches across segments, "!pattern"
// re-includes, and the last matching pattern wins. Matching ignores case,
// because macOS and Windows filesystems do. A path outside the project root is
// matched as its absolute form without the leading "/", so the anchored
// pattern "etc/passwd" matches /etc/passwd.
//
// Each path is checked as given and as its realpath (against the resolved
// root), so a symlinked root or a symlink to a secret cannot dodge a rule.
// Resolution goes through the context's realpath callback, which defaults to
// realpathOfDeepestAncestor.
//
// Command checks are a seatbelt, not a sandbox. Commands are lexed by
// scripts/lib/shell.mjs: chains, pipes, subshells, $( ) and backticks, quoted
// strings ('...', "..." and $'...'; a quoted argument is data, not a command)
// and here-docs (the body is data; an unquoted body still runs its $( ) and
// backticks). The policy then strips wrappers such as sudo, env, xargs and
// timeout and the function keyword (function f { ...; }), and inspects
// nested commands: sh -c, eval, env -S, a here-doc or here-string fed to a
// shell (bash <<EOF, bash -s <<<"..."), find -exec/-execdir/-ok and, best
// effort, watch and parallel, at most 3 levels deep; a deeper one asks the
// human. Segments are checked in order and git checkout/switch moves the
// branch a later bare git push sends (see UNKNOWN_BRANCH and
// mayLeaveRepository).
// git config that sets or unsets core.hooksPath is denied with the no-verify
// rule. gh, hub, curl, wget, http, https and xh commands, and any command
// naming api.github.com or a /labels path, that mention the override labels
// (large-pr-approved, gate-change-approved) are denied with the approval-labels
// rule. gh run rerun, and any command naming an Actions rerun endpoint
// (/actions/runs/<id>/rerun, /rerun-failed-jobs, /actions/jobs/<id>/rerun), are
// denied with the ci-rerun rule. pnpm, npm, yarn and bun (also run through
// npx, bunx or corepack) adding, removing or updating sf-harness or
// sf-harness-core (or their old names @stadniuk-roman/sf and sf-core),
// adding a local path or tarball (file:, link:, ./x, x.tgz), link, patch,
// pkg set/delete, set-script and update --latest with no package ask with
// the guard-package rule (pnpm install and npm ci name no package and pass). rm -r of a target that starts with an unknown variable or a command
// substitution ("$DIR/", $(pwd)) asks too, since an empty value
// deletes from the root, and so does deleting or moving a directory that
// holds selfProtected files (rm -rf .claude, mv scripts x). sf init with
// --update or --runner asks. A download piped
// into an interpreter is denied only when the interpreter reads its program
// from stdin (curl x | python3 -m json.tool passes). Unquoted glob words
// (*.pem, .env*) in the first simple command of the whole command string are
// judged by the files they match when the caller passes expandGlob (the
// PreToolUse hook passes expandShellGlob, with one budget of 10000 directory
// entries per command); anywhere else, or when expansion is not possible or
// matches nothing, they are checked against sensitivePaths conservatively,
// without reading the filesystem. A glob directly followed by "(" (zsh
// qualifier, bash extglob) asks. echo and printf text and git -m messages are data,
// not paths; an env file a program loads (--env-file, dotenv -e) asks
// instead of denying. A malformed call (value not a string, unknown kind) is
// denied. Known limits, left allowed:
//   - commands built from variables or encodings ($CMD, $'\x67it', base64 | sh
//     of a local file); rm -rf with a variable after a literal prefix
//     (rm -rf build/$NAME); sf init options or words from a shell expansion
//     (sf init $FLAGS, sf $COMMAND --update, sf init --up{date,})
//   - scripts and files the command runs (bash script.sh, make, npm run x)
//   - aliases and shell functions, including git aliases (git -c alias.x=...)
//   - arguments that arrive on stdin (echo main | xargs git push origin), and
//     a here-doc piped into a shell (cat <<EOF | sh)
//   - hook bypasses through the environment (GIT_CONFIG_* variables)
//   - git writing selfProtected files without naming a writer program:
//     git checkout -- <file>, git restore <file>, git apply <patch>,
//     git rm/mv <file>, git stash, git update-index --assume-unchanged or
//     --skip-worktree <file>
//   - interpreters writing files (node -e, python -c writing a guardrail file)
//   - pushes run by other programs: ssh, docker, make, npm scripts
//   - parallel's {} placeholders and watch/parallel options this module does
//     not know
//   - downloads run through process substitution outputs (curl x | tee >(sh))
//   - coproc, and brace expansion in rm targets (rm -rf ./{*,.*})
//   - globs that name nothing in particular, a bare * or ** segment (cat *,
//     dist/*), when they are not expanded
//   - expansion assumes the shell's default options: a user shell with
//     dotglob or globdots also matches hidden files (cat * reads .env)
//   - files that change between the check and the run: created by a
//     concurrent pipeline stage, or by a background job from this or an
//     earlier tool call
//   - tools the PreToolUse hook does not see: the PowerShell tool, mcp__*
//     tools, WebFetch, and Glob (it lists names only)
//
// Project rules in deniedCommands ({ "pattern", "message" }) are JavaScript
// regexes matched against the whole command line with quoted text, comments
// and here-doc bodies masked, against each simple command separately (its
// words joined by spaces, as written and without wrappers such as sudo, so
// "^terraform apply" matches "cd infra && terraform apply"), and against the
// script of each nested shell. They run on every command the agent issues, so
// they must be linear-time: no nested or overlapping quantifiers such as
// (a+)+ or (a|a)*.

import { readFileSync, existsSync, realpathSync, lstatSync, readlinkSync, opendirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parseCommand, splitCommand } from "./shell.mjs";

export { splitCommand };

export const POLICY_FILE = "harness.guard.json";

// The policy file format this sf reads. Rule ids are part of the format: an id is never renamed or reused.
export const POLICY_VERSION = 1;

export const BUILTIN_RULES = Object.freeze([
  "force-push",
  "push-protected-branch",
  "no-verify",
  "pipe-to-shell",
  "rm-rf-root",
  "approval-labels",
  "ci-rerun",
  "guard-package",
]);

export const LEGACY_POLICY_NOTE =
  'no "version", so each list it sets replaces the built-in defaults (legacy format). To move to version 1, where each ' +
  'list extends the defaults: add "version": 1, add "!<entry>" for each default an old list left out on purpose, add ' +
  `"!<id>" for each built-in rule a custom deniedCommands list meant to switch off (built-in: ${BUILTIN_RULES.join(", ")}), ` +
  "then delete the entries that repeat a default. The guard-package rule is on only in version 1 or when deniedCommands " +
  "is absent. Defaults: docs/SECURITY.md, Guardrail policy";

// Always selfProtected, in every format version and whatever the file says: evaluate checks them after the policy's
// own list, so neither a replacing list nor a re-include pattern unprotects them.
export const PROTECTED_FLOOR = Object.freeze(["harness.guard.json", ".claude/settings.json", ".claude/settings.local.json"]);

function deepFreeze(value) {
  for (const child of Object.values(value)) if (child && typeof child === "object") deepFreeze(child);
  return Object.freeze(value);
}

export const DEFAULT_POLICY = deepFreeze({
  sensitivePaths: [".env", ".env.*", "!.env.example", "secrets/", "*.pem", "*.key", "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"],
  protectedBranches: ["main", "master"],
  deniedCommands: [...BUILTIN_RULES],
  // Worktrees and plans are the agent's working files. The last match wins, so what stays guarded inside a worktree
  // comes after the re-includes.
  selfProtected: [
    ".claude/",
    "!.claude/worktrees/**",
    "!.claude/plans/**",
    ".claude/worktrees/**/.claude/",
    ".claude/worktrees/**/.github/workflows/",
    "harness.guard.json",
    "harness.review.json",
    "harness.models.json",
    ".sf-harness.json",
    ".cursorignore",
    ".git/hooks/",
    ".git/config",
    // The spawn budget counts of harness.models.json.
    ".git/sf/",
    ".github/workflows/",
    "node_modules/sf-harness/",
    "node_modules/sf-harness-core/",
    // The package path before 1.0.0; drop in 2.0.0.
    "node_modules/@stadniuk-roman/",
  ],
});

const LIST_KEYS = ["sensitivePaths", "protectedBranches", "selfProtected"];
const ALLOWED_KEYS = ["version", "$schema", "$comment", ...LIST_KEYS, "deniedCommands", "acknowledged"];

// A missing file means the defaults. With "version": 1 each list key extends
// the defaults: the effective list is the defaults followed by the file's
// entries, "!entry" removes a default ("!<rule id>" switches a built-in rule
// off) and [] adds nothing. A file without "version" is legacy: a key present
// replaces its default, so [] disables that rule (legacy is true for check-docs
// to warn). The file applies per key: an invalid key keeps its default (an
// invalid deniedCommands entry drops the whole key, custom rules included) and
// a file that does not parse, or needs a newer sf, is ignored. The problems are
// returned for check-docs to report as errors and for the hook to ask on every
// call it would allow. The returned policy is a fresh copy that callers may
// change.
export function loadPolicy(root) {
  const file = path.join(root, POLICY_FILE);
  const defaults = () => structuredClone(DEFAULT_POLICY);
  const ignored = (problem) => ({ policy: defaults(), problems: [problem], legacy: false });
  if (!existsSync(file)) return { policy: defaults(), problems: [], legacy: false };
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (err) {
    return ignored(`not valid JSON (${err.message})`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return ignored("must be a JSON object");
  const hasVersion = Object.hasOwn(raw, "version");
  const problems = [];
  if (hasVersion && !(Number.isInteger(raw.version) && raw.version > 0)) {
    problems.push(`"version" must be a positive integer (this sf reads version ${POLICY_VERSION})`);
  } else if (hasVersion && raw.version > POLICY_VERSION) {
    return ignored(`${POLICY_FILE} needs a newer sf (version ${raw.version}; this sf reads version ${POLICY_VERSION})`);
  }
  const extendsDefaults = raw.version === POLICY_VERSION;
  const policy = defaults();
  for (const [key, value] of Object.entries(raw)) {
    if (key === "$comment" || key === "version") continue;
    if (key === "$schema") {
      if (typeof value !== "string") problems.push('"$schema" must be a string');
    } else if (LIST_KEYS.includes(key)) {
      if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
        problems.push(`"${key}" must be an array of strings`);
      } else if (value.some((item) => item.trim() === "")) {
        problems.push(`"${key}" must not contain empty entries`);
      } else if (extendsDefaults) {
        const extended = extendDefaultList(key, value);
        if (extended.problems.length === 0) policy[key] = extended.list;
        else problems.push(...extended.problems);
      } else policy[key] = value;
    } else if (key === "acknowledged") {
      problems.push(...acknowledgedProblems(value));
    } else if (key === "deniedCommands") {
      const ruleProblems = deniedCommandProblems(value, extendsDefaults);
      if (ruleProblems.length > 0) problems.push(...ruleProblems);
      else policy[key] = extendsDefaults ? extendBuiltinRules(value) : value;
    } else {
      problems.push(`unknown key "${key}" (allowed: ${ALLOWED_KEYS.join(", ")})`);
    }
  }
  return { policy, problems, legacy: !hasVersion };
}

// "!entry" naming a default removes it. In a path list any other "!pattern" is
// a re-include, kept in place since the last match wins; a branch name cannot
// start with "!", so in protectedBranches it is a problem.
function extendDefaultList(key, entries) {
  const defaults = DEFAULT_POLICY[key];
  const removedDefaults = new Set();
  const additions = [];
  const problems = [];
  for (const entry of entries) {
    const removed = entry.startsWith("!") ? entry.slice(1) : null;
    if (removed !== null && key === "selfProtected" && PROTECTED_FLOOR.includes(removed)) {
      problems.push(`"${entry}": "${removed}" is always selfProtected and cannot be removed`);
    } else if (removed !== null && defaults.includes(removed)) {
      removedDefaults.add(removed);
    } else if (removed !== null && key === "protectedBranches") {
      problems.push(`"${entry}" in "protectedBranches" removes no default (defaults: ${defaults.join(", ")})`);
    } else additions.push(entry);
  }
  return { list: [...defaults.filter((entry) => !removedDefaults.has(entry)), ...additions], problems };
}

function extendBuiltinRules(rules) {
  const switchedOff = new Set(rules.filter((rule) => typeof rule === "string" && rule.startsWith("!")).map((rule) => rule.slice(1)));
  return [...BUILTIN_RULES.filter((id) => !switchedOff.has(id)), ...rules.filter((rule) => typeof rule === "object")];
}

// "acknowledged" maps a "!" entry of selfProtected to the reason a human gave for it. It changes no decision: it only
// tells sf check docs that the opt-out was decided, so it does not warn about it.
function acknowledgedProblems(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return ['"acknowledged" must be an object mapping a "!" entry of selfProtected to a reason'];
  return Object.entries(value).flatMap(([entry, reason]) => {
    if (!entry.startsWith("!")) return [`"acknowledged" key "${entry}" must be a "!" entry of selfProtected`];
    if (typeof reason !== "string" || reason.trim() === "") return [`"acknowledged" entry "${entry}" needs a non-empty reason`];
    return [];
  });
}

function deniedCommandProblems(value, extendsDefaults) {
  if (!Array.isArray(value)) return ['"deniedCommands" must be an array'];
  const problems = [];
  for (const rule of value) {
    if (typeof rule === "string") {
      const id = extendsDefaults && rule.startsWith("!") ? rule.slice(1) : rule;
      if (!BUILTIN_RULES.includes(id)) {
        problems.push(`unknown deniedCommands rule "${rule}" (built-in: ${BUILTIN_RULES.join(", ")})`);
      }
    } else if (rule && typeof rule.pattern === "string" && typeof rule.message === "string") {
      try {
        new RegExp(rule.pattern);
      } catch (err) {
        problems.push(`deniedCommands pattern "${rule.pattern}" is not a valid regex (${err.message})`);
      }
    } else {
      problems.push('each deniedCommands entry is a built-in rule id or { "pattern": "<regex>", "message": "<what to do instead>" }');
    }
  }
  return problems;
}

const ANY_DIRECTORIES = "**/";
const ANY_CHARACTERS = "**";
const ANY_IN_SEGMENT = "*";
const ONE_IN_SEGMENT = "?";

function tokenizeGlob(glob) {
  const tokens = [];
  for (let i = 0; i < glob.length; i++) {
    if (glob.startsWith(ANY_DIRECTORIES, i)) {
      tokens.push(ANY_DIRECTORIES);
      i += 2;
    } else if (glob.startsWith(ANY_CHARACTERS, i)) {
      tokens.push(ANY_CHARACTERS);
      i += 1;
    } else tokens.push(glob[i]);
  }
  return tokens;
}

// Dynamic programming over (token, position) instead of a backtracking regex,
// so matching stays O(pattern x path) for any pattern. Returns, for each end
// position j, whether the whole glob matches text.slice(0, j).
function globPrefixMatches(tokens, text) {
  let matched = new Array(text.length + 1).fill(false);
  matched[0] = true;
  for (const token of tokens) {
    const next = new Array(text.length + 1).fill(false);
    let matchedBefore = false;
    for (let j = 0; j <= text.length; j++) {
      const previous = text[j - 1];
      if (token === ANY_DIRECTORIES) next[j] = matched[j] || (previous === "/" && matchedBefore);
      else if (token === ANY_CHARACTERS) next[j] = matched[j] || (j > 0 && next[j - 1]);
      else if (token === ANY_IN_SEGMENT) next[j] = matched[j] || (j > 0 && previous !== "/" && next[j - 1]);
      else if (token === ONE_IN_SEGMENT) next[j] = j > 0 && previous !== "/" && matched[j - 1];
      else next[j] = j > 0 && previous === token && matched[j - 1];
      matchedBefore ||= matched[j];
    }
    matched = next;
  }
  return matched;
}

// A pattern matches a path when it matches the path or one of its parent
// directories, so a directory pattern ("secrets/") covers everything under it
// and the directory itself, since a tool may be pointed at the directory.
const tokenCache = new Map();

export function matchesPattern(relPath, pattern) {
  const body = pattern.replace(/\/$/, "").replace(/^\//, "").toLowerCase();
  const anchored = pattern.replace(/\/$/, "").includes("/");
  let tokens = tokenCache.get(body);
  if (tokens === undefined) {
    tokens = tokenizeGlob(body);
    tokenCache.set(body, tokens);
  }
  const segments = relPath.toLowerCase().split("/").filter(Boolean);
  if (!anchored) return segments.some((segment) => globPrefixMatches(tokens, segment)[segment.length]);
  const joined = segments.join("/");
  const matched = globPrefixMatches(tokens, joined);
  for (let j = 1; j <= joined.length; j++) {
    if (matched[j] && (j === joined.length || joined[j] === "/")) return true;
  }
  return false;
}

export function matchesAny(relPath, patterns) {
  let matched = false;
  for (const pattern of patterns) {
    const negated = pattern.startsWith("!");
    if (matchesPattern(relPath, negated ? pattern.slice(1) : pattern)) matched = !negated;
  }
  return matched;
}

// Glob words (a Grep glob, an unquoted shell word such as *.pem) are judged
// without reading the filesystem: for each glob segment and each segment of a
// sensitive pattern, a name both could match (a witness) is built, and the
// glob's path with that name in place is checked like any path. A segment
// that is only "*" or "**" names nothing in particular and is not varied, so
// dist/* and **/*.ts pass. As in the shell, a wildcard does not match a
// leading "." (*.md cannot be .env.md). {a,b} alternatives are expanded.
const GLOB_STAR = Symbol("*");
const GLOB_ONE = Symbol("?");
const MAX_GLOB_LENGTH = 4096;
const MAX_BRACE_ALTERNATIVES = 64;

function braceGroup(text) {
  let open = -1;
  let commas = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") i++;
    else if (ch === "{") {
      open = i;
      commas = [];
    } else if (ch === "," && open !== -1) commas.push(i);
    else if (ch === "}" && open !== -1) {
      if (commas.length > 0) return { open, close: i, commas };
      open = -1;
    }
  }
  return null;
}

function expandBraces(glob) {
  const expanded = [];
  const pending = [glob];
  while (pending.length > 0 && expanded.length + pending.length < MAX_BRACE_ALTERNATIVES) {
    const text = pending.pop();
    const group = braceGroup(text);
    if (!group) {
      expanded.push(text);
      continue;
    }
    const bounds = [group.open, ...group.commas, group.close];
    for (let k = 0; k + 1 < bounds.length; k++) {
      pending.push(text.slice(0, group.open) + text.slice(bounds[k] + 1, bounds[k + 1]) + text.slice(group.close + 1));
    }
  }
  return [...expanded, ...pending];
}

const unescapeGlob = (text) => text.replace(/\\(.)/g, "$1");

function bracketEnd(segment, start) {
  let i = start + 1;
  if (segment[i] === "!" || segment[i] === "^") i++;
  if (segment[i] === "]") i++;
  return segment.indexOf("]", i);
}

// Shell and ripgrep glob syntax: \ escapes, * and ?, [...] as one character.
function globSegmentTokens(segment) {
  const tokens = [];
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (ch === "\\" && i + 1 < segment.length) tokens.push(segment[++i].toLowerCase());
    else if (ch === "*") {
      if (tokens.at(-1) !== GLOB_STAR) tokens.push(GLOB_STAR);
    } else if (ch === "?") tokens.push(GLOB_ONE);
    else if (ch === "[" && bracketEnd(segment, i) !== -1) {
      tokens.push(GLOB_ONE);
      i = bracketEnd(segment, i);
    } else tokens.push(ch.toLowerCase());
  }
  return tokens;
}

// The policy's own subset: * and ? only.
const patternSegmentTokens = (segment) =>
  [...segment.toLowerCase()].map((ch) => (ch === "*" ? GLOB_STAR : ch === "?" ? GLOB_ONE : ch));

const isOnlyStars = (segment) => /^\*+$/.test(segment);

function sensitivePatternSegments(sensitivePaths) {
  const segments = new Set();
  for (const pattern of sensitivePaths) {
    if (pattern.startsWith("!")) continue;
    for (const segment of pattern.replace(/\/$/, "").replace(/^\//, "").split("/")) {
      if (segment && !isOnlyStars(segment)) segments.add(segment);
    }
  }
  return [...segments].map(patternSegmentTokens);
}

// Shortest name matched by both token lists, or null. Breadth-first search
// over (glob position, pattern position, name started), so the cost is
// bounded by the product of the lengths.
function intersectionWitness(globTokens, patternTokens) {
  const width = patternTokens.length + 1;
  const stateCount = (globTokens.length + 1) * width * 2;
  const previous = new Int32Array(stateCount).fill(-2);
  const consumed = new Array(stateCount);
  const queue = [0];
  previous[0] = -1;
  const visit = (from, i, j, started, ch) => {
    const state = (i * width + j) * 2 + (started ? 1 : 0);
    if (previous[state] !== -2) return;
    previous[state] = from;
    consumed[state] = ch;
    queue.push(state);
  };
  for (let head = 0; head < queue.length; head++) {
    const state = queue[head];
    const started = state % 2 === 1;
    const i = Math.floor(state / 2 / width);
    const j = Math.floor(state / 2) % width;
    if (i === globTokens.length && j === patternTokens.length) {
      let name = "";
      for (let s = state; previous[s] !== -1; s = previous[s]) name = consumed[s] + name;
      return name;
    }
    const globToken = globTokens[i];
    const patternToken = patternTokens[j];
    if (globToken === GLOB_STAR) visit(state, i + 1, j, started, "");
    if (patternToken === GLOB_STAR) visit(state, i, j + 1, started, "");
    if (globToken === undefined || patternToken === undefined) continue;
    const globLiteral = typeof globToken === "string" ? globToken : null;
    const patternLiteral = typeof patternToken === "string" ? patternToken : null;
    if (globLiteral !== null && patternLiteral !== null && globLiteral !== patternLiteral) continue;
    const ch = globLiteral ?? patternLiteral ?? "x";
    if (!started && ch === "." && globLiteral === null) continue;
    visit(state, globToken === GLOB_STAR ? i : i + 1, patternToken === GLOB_STAR ? j : j + 1, true, ch);
  }
  return null;
}

// Concrete paths standing for what a glob may match, as far as
// sensitivePaths can tell: the glob as written, plus one path per witness.
function globCandidatePaths(glob, patternSegments) {
  if (glob.length > MAX_GLOB_LENGTH) return [unescapeGlob(glob)];
  const candidates = new Set();
  for (const alternative of expandBraces(glob)) {
    const segments = alternative.split("/").filter((segment) => !(segment.length > 1 && isOnlyStars(segment)));
    const literal = segments.map(unescapeGlob);
    candidates.add(literal.join("/"));
    segments.forEach((segment, k) => {
      if (segment === "*") return;
      const tokens = globSegmentTokens(segment);
      if (!tokens.some((token) => typeof token !== "string")) return;
      for (const patternTokens of patternSegments) {
        const witness = intersectionWitness(tokens, patternTokens);
        if (witness !== null) candidates.add([...literal.slice(0, k), witness, ...literal.slice(k + 1)].join("/"));
      }
    });
  }
  return [...candidates];
}

export function globMatchesSensitive(glob, sensitivePaths) {
  return globCandidatePaths(glob, sensitivePatternSegments(sensitivePaths)).some((candidate) =>
    matchesAny(candidate, sensitivePaths)
  );
}

// Filesystem expansion of a shell glob, used by the PreToolUse hook. It
// assumes the shells' default options (no dotglob, globdots or extendedglob)
// and leans towards matching more: names ignore case, [...] is any one
// character, "**" is read both as "*" and as globstar's recursion, and a
// segment that starts with a literal "." also matches "." and ".." (bash
// before 5.2). As in the shell, a leading "." must be written literally, so
// * skips hidden names. The files are read when the hook runs: what changes
// before the command runs (a background job from an earlier call, say) is
// not seen.
const MAX_EXPANDED_ENTRIES = 10000;
const MAX_SEGMENT_TOKENS = 64;
// Characters the shell expands before globbing, or that zsh reads specially
// at the start of a word: the result would not be the files on disk.
const EXPANDED_BEFORE_GLOBBING = new Set(["$", "`", "{"]);

class GlobNotExpandable extends Error {}

// Segments split at "/" (also a quoted one), still escaped.
function escapedGlobSegments(glob) {
  const segments = [""];
  for (let i = 0; i < glob.length; i++) {
    const escaped = glob[i] === "\\" && i + 1 < glob.length;
    const ch = escaped ? glob[++i] : glob[i];
    if (ch === "/") segments.push("");
    else {
      if (!escaped && EXPANDED_BEFORE_GLOBBING.has(ch)) throw new GlobNotExpandable();
      segments[segments.length - 1] += escaped ? `\\${ch}` : ch;
    }
  }
  return segments;
}

const segmentHasWildcard = (segment) => globSegmentTokens(segment).some((token) => typeof token !== "string");

function nameMatchesTokens(tokens, name) {
  const lowerName = name.toLowerCase();
  if (lowerName.startsWith(".") && tokens[0] !== ".") return false;
  let reachable = new Uint8Array(lowerName.length + 1);
  reachable[0] = 1;
  for (const token of tokens) {
    const next = new Uint8Array(lowerName.length + 1);
    for (let j = 0; j <= lowerName.length; j++) {
      if (token === GLOB_STAR) next[j] = reachable[j] || (j > 0 && next[j - 1]) ? 1 : 0;
      else next[j] = j > 0 && reachable[j - 1] && (token === GLOB_ONE || token === lowerName[j - 1]) ? 1 : 0;
    }
    reachable = next;
  }
  return reachable[lowerName.length] === 1;
}

// Entries of a directory as { name, isRealDirectory }; [] when it does not
// exist or is not a directory. Any other error, or more entries in total than
// the budget allows, makes the glob not expandable.
function readDirectoryEntries(directory, budget) {
  let handle;
  try {
    handle = opendirSync(directory);
  } catch (err) {
    if (err.code === "ENOENT" || err.code === "ENOTDIR") return [];
    throw new GlobNotExpandable();
  }
  const entries = [];
  try {
    for (let dirent = handle.readSync(); dirent !== null; dirent = handle.readSync()) {
      if (++budget.entriesRead > MAX_EXPANDED_ENTRIES) throw new GlobNotExpandable();
      const knowsType = dirent.isDirectory() || dirent.isFile() || dirent.isSymbolicLink();
      const isRealDirectory = knowsType ? dirent.isDirectory() : lstatSync(`${directory}/${dirent.name}`).isDirectory();
      entries.push({ name: dirent.name, isRealDirectory });
    }
  } catch (err) {
    throw err instanceof GlobNotExpandable ? err : new GlobNotExpandable();
  } finally {
    handle.closeSync();
  }
  return entries;
}

// What "**" stands for in any shell: the directory itself and every directory
// under it, not entering hidden or symlinked ones (globstar), plus every
// non-hidden entry directly in it, symlinks included (bash without globstar
// reads "**" as "*"); with includeFiles, every non-hidden entry under it.
function walkTree(directory, includeFiles, budget) {
  const found = includeFiles ? [] : [directory];
  const pending = [directory];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const { name, isRealDirectory } of readDirectoryEntries(current, budget)) {
      if (name.startsWith(".")) continue;
      const entryPath = `${current}/${name}`;
      if (isRealDirectory) pending.push(entryPath);
      if (isRealDirectory || includeFiles || current === directory) found.push(entryPath);
    }
  }
  return found;
}

function existsWithoutFollowing(file) {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

// Absolute paths of what a shell glob matches from cwd; [] when it matches
// nothing. null when it has no wildcard or cannot be expanded faithfully: it
// is longer than 4096 characters, uses $, a backtick, braces, ~user, a
// leading "=", a ".." segment after a wildcard, "***", or a segment before
// the last that matches "." or "..", has a segment too long to match
// cheaply, meets an unreadable directory, or the budget (shared by the
// globs of one command, 10000 directory entries) runs out.
export function expandShellGlob(glob, cwd, budget = { entriesRead: 0 }) {
  if (glob.length > MAX_GLOB_LENGTH || glob.startsWith("=") || budget.entriesRead >= MAX_EXPANDED_ENTRIES) return null;
  let base = cwd;
  let rest = glob;
  if (rest === "~" || rest.startsWith("~/")) {
    base = homedir();
    rest = rest.slice(1);
  } else if (rest.startsWith("~")) return null;
  if (rest.startsWith("/")) base = path.parse(path.resolve(cwd)).root.replace(/[\\/]$/, "");
  try {
    const segments = escapedGlobSegments(rest).filter(Boolean);
    let current = [base];
    let afterWildcard = false;
    for (const [index, segment] of segments.entries()) {
      const isLast = index === segments.length - 1;
      if (isOnlyStars(segment) && segment.length > 1) {
        if (segment.length > 2) return null;
        current = current.flatMap((directory) => walkTree(directory, isLast, budget));
        afterWildcard = true;
      } else if (segmentHasWildcard(segment)) {
        const tokens = globSegmentTokens(segment);
        if (tokens.length > MAX_SEGMENT_TOKENS) return null;
        const dotEntries = [".", ".."].filter((name) => nameMatchesTokens(tokens, name));
        if (dotEntries.length > 0 && !isLast) return null;
        current = current.flatMap((directory) => [
          ...readDirectoryEntries(directory, budget)
            .filter(({ name }) => nameMatchesTokens(tokens, name))
            .map(({ name }) => `${directory}/${name}`),
          ...dotEntries.map((name) => `${directory}/${name}`),
        ]);
        afterWildcard = true;
      } else {
        const literal = unescapeGlob(segment);
        if (afterWildcard && literal === "..") return null;
        current = current.map((directory) => `${directory}/${literal}`);
        if (isLast) current = current.filter(existsWithoutFollowing);
      }
      if (current.length > MAX_EXPANDED_ENTRIES) return null;
    }
    return afterWildcard ? [...new Set(current)] : null;
  } catch (err) {
    if (err instanceof GlobNotExpandable) return null;
    throw err;
  }
}

const expandHome = (value) => value.replace(/^(?:~|\$HOME|\$\{HOME\})(?=$|\/)/, homedir());

const MAX_SYMLINK_HOPS = 40;

function symlinkTarget(file) {
  try {
    return lstatSync(file).isSymbolicLink() ? path.resolve(path.dirname(file), readlinkSync(file)) : null;
  } catch {
    return null;
  }
}

// Longer paths are not resolved (PATH_MAX on Linux), so a huge argument cannot
// make the check slow; they are still matched as given.
const MAX_RESOLVED_PATH_LENGTH = 4096;

// Walks up by slicing at separators, so each step costs one realpath call and
// the missing remainder is joined once.
function resolveDeepestAncestor(absolutePath, hops) {
  if (absolutePath.length > MAX_RESOLVED_PATH_LENGTH) return absolutePath;
  const rootLength = path.parse(absolutePath).root.length;
  let ancestorEnd = absolutePath.length;
  for (;;) {
    const ancestor = absolutePath.slice(0, Math.max(ancestorEnd, rootLength));
    const missingRemainder = absolutePath.slice(ancestorEnd);
    try {
      return missingRemainder ? path.join(realpathSync(ancestor), missingRemainder) : realpathSync(ancestor);
    } catch {
      // A dangling symlink fails realpath; follow it so writing through it is caught.
      const target = hops < MAX_SYMLINK_HOPS ? symlinkTarget(ancestor) : null;
      if (target) return resolveDeepestAncestor(missingRemainder ? path.join(target, missingRemainder) : target, hops + 1);
      if (ancestorEnd <= rootLength) return absolutePath;
      ancestorEnd = Math.max(absolutePath.lastIndexOf(path.sep, ancestorEnd - 1), rootLength);
    }
  }
}

// Realpath of the deepest existing ancestor with the missing remainder
// appended, so paths about to be created resolve too. Returns the path
// unchanged when nothing resolves or when it is longer than 4096 characters.
export function realpathOfDeepestAncestor(absolutePath) {
  return resolveDeepestAncestor(absolutePath, 0);
}

const toPosix = (p) => p.split(path.sep).join("/");

function isInside(relative) {
  const posix = toPosix(relative);
  return posix !== "" && posix !== ".." && !posix.startsWith("../") && !path.isAbsolute(relative);
}

// Project-relative POSIX path. Paths outside the project keep their absolute
// form without the leading "/", so name patterns such as "*.pem" still apply.
// The root comparison ignores case, like matching does.
function toPolicyPath(absolute, root) {
  let relative = path.relative(root, absolute);
  if (!isInside(relative)) relative = path.relative(root.toLowerCase(), absolute.toLowerCase());
  return toPosix(isInside(relative) ? relative : absolute).replace(/^\/+/, "");
}

// Every policy path a value may stand for: as given and as its realpath. A
// rule applies when any candidate matches.
function policyPathCandidates(value, ctx) {
  const absolute = path.resolve(ctx.cwd, expandHome(value));
  const candidates = [toPolicyPath(absolute, ctx.root), toPolicyPath(ctx.realpath(absolute), ctx.realRoot)];
  return [...new Set(candidates)];
}

const sensitiveMessage = (p) =>
  `"${p}" matches sensitivePaths in ${POLICY_FILE}: secrets stay out of the agent's context. ` +
  `Ask the human to do this step; name variables in .env.example instead of reading .env.`;
const selfProtectedMessage = (p) =>
  `"${p}" is a guardrail file (selfProtected in ${POLICY_FILE}). Changing it needs the human's confirmation.`;

const touchesSensitive = (value, policy, ctx) =>
  policyPathCandidates(value, ctx).some((p) => matchesAny(p, policy.sensitivePaths));

// A glob relative to the searched path (Grep's glob); "!glob" excludes files.
function globTouchesSensitive(glob, base, policy, ctx) {
  if (glob.startsWith("!")) return false;
  ctx.sensitivePatternSegments ??= sensitivePatternSegments(policy.sensitivePaths);
  return globCandidatePaths(glob, ctx.sensitivePatternSegments).some((candidate) =>
    touchesSensitive(path.isAbsolute(candidate) ? candidate : path.join(base, candidate), policy, ctx)
  );
}

function checkPath(policy, { kind, value, glob }, ctx) {
  const candidates = policyPathCandidates(value, ctx);
  if (candidates.some((p) => matchesAny(p, policy.sensitivePaths))) return [{ decision: "deny", message: sensitiveMessage(value) }];
  if (glob !== undefined && globTouchesSensitive(glob, value, policy, ctx)) {
    return [{ decision: "deny", message: sensitiveMessage(glob) }];
  }
  if (kind === "write" && candidates.some((p) => matchesAny(p, policy.selfProtected))) {
    return [{ decision: "ask", message: selfProtectedMessage(value) }];
  }
  return [];
}

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh", "mksh", "ash", "yash", "posh"]);
const SHELL_KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Programs that run the rest of their words as a command, with the options
// that take a separate value. timeout also takes a duration before the command.
const COMMAND_WRAPPERS = new Map([
  ["sudo", ["-u", "-g", "-p", "-C", "-D", "-r", "-t", "-U", "-T", "-R", "-h", "--user", "--group", "--prompt", "--close-from", "--chdir", "--role", "--type", "--other-user", "--command-timeout", "--host", "--chroot"]],
  ["doas", ["-u", "-C"]],
  ["env", ["-u", "-C", "-S", "-P", "-a", "--unset", "--chdir", "--argv0"]],
  ["command", []],
  ["builtin", []],
  ["exec", ["-a"]],
  ["nohup", []],
  ["time", ["-f", "-o", "--format", "--output"]],
  ["nice", ["-n", "--adjustment"]],
  ["xargs", ["-I", "-n", "-L", "-P", "-d", "-E", "-s", "-a", "--max-args", "--max-lines", "--max-procs", "--delimiter", "--max-chars", "--arg-file", "--process-slot-var"]],
  ["timeout", ["-s", "-k", "--signal", "--kill-after"]],
  ["stdbuf", ["-i", "-o", "-e", "--input", "--output", "--error"]],
  ["setsid", []],
  ["caffeinate", ["-t", "-w"]],
  ["unbuffer", []],
  ["ionice", ["-c", "-n", "-p", "-P", "-u", "--class", "--classdata", "--pid", "--pgid", "--uid"]],
  ["gtimeout", ["-s", "-k", "--signal", "--kill-after"]],
  ["busybox", []],
]);
const MUTATORS = new Set(["rm", "rmdir", "mv", "cp", "tee", "truncate", "chmod", "chown", "ln", "install", "touch", "dd", "unlink", "rsync", "shred"]);
const MAX_NESTED_SHELLS = 3;
const INTERPRETERS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "pwsh", "python", "python3", "node", "perl", "ruby", "php"]);
const DOWNLOADERS = new Set(["curl", "wget"]);
const SOURCING_COMMANDS = new Set(["source", "."]);
const INLINE_CODE_OPTION = /^-[A-Za-z]*[ce]$|^--eval$/;
// Per interpreter: option letters that give the program (code or module)
// instead of stdin, and option letters that take the next word as a value.
const INTERPRETER_OPTIONS = new Map([
  ["python", { programLetters: "cm", valueLetters: "WXQ" }],
  ["node", { programLetters: "ep", valueLetters: "r" }],
  ["perl", { programLetters: "eE", valueLetters: "IMm" }],
  ["ruby", { programLetters: "e", valueLetters: "rICEFx" }],
  ["php", { programLetters: "rfBRE", valueLetters: "cdz" }],
]);
const GENERIC_INTERPRETER_OPTIONS = { programLetters: "cemr", valueLetters: "" };
const PROGRAM_LONG_OPTION = /^--(?:eval|print|command|file)(?:=|$)/;

const FORCE_PUSH_MESSAGE =
  "Force push rewrites shared history. Push a new commit instead (git revert to undo), or ask the human to force push.";
const NO_VERIFY_MESSAGE =
  "--no-verify (or core.hooksPath on the command line) skips the harness git hooks (secret scan, docs check, protected branches). Fix what the hook reports instead.";
const LABEL_API_PROGRAMS = new Set(["gh", "hub", "curl", "wget", "http", "https", "xh"]);
const LABEL_API_WORD = /api\.github\.com|\/labels/i;
const APPROVAL_LABEL = /\b(?:large-pr-approved|gate-change-approved)\b/i;
const APPROVAL_LABELS_MESSAGE =
  "The large-pr-approved and gate-change-approved labels are how a human approves an oversized PR or a lowered gate. " +
  "Do not apply them yourself: explain the need in the PR and ask a maintainer. A maintainer applies them. " +
  "Viewing or searching by label is fine; adding or removing these labels is not.";
// gh's words without its -R/--repo flag, which may come before or after the
// subcommand (gh -R o/r run rerun, gh run -R o/r rerun).
function ghSubcommandWords(words) {
  const rest = [];
  for (let i = 1; i < words.length; i++) {
    if (words[i] === "-R" || words[i] === "--repo") i++;
    else if (!/^(?:-R.|--repo=)/.test(words[i])) rest.push(words[i]);
  }
  return rest;
}
const CI_RERUN_WORD = /\/actions\/(?:runs|jobs)\/[^/\s]+\/rerun/i;
const CI_RERUN_MESSAGE =
  "Re-running a failed CI job turns harness-check green without a record, which hides a flaky test. " +
  "Do not re-run CI yourself: find why it failed, fix the test or the code, and push; or report the failure and let a human decide.";
const NESTED_TOO_DEEP_MESSAGE =
  `A shell nested more than ${MAX_NESTED_SHELLS} levels deep (sh -c, eval, here-docs fed to a shell) is too deep to inspect. ` +
  "Run the inner command directly, or confirm with the human.";
const PIPE_TO_SHELL_MESSAGE =
  "Piping a download into a shell runs code nobody reviewed. Download the script, read it, then run it, or ask the human.";

// The command string of env -S/--split-string at words[i] ("-S" "x", "-Sx",
// "--split-string=x", "--split-string" "x"), as { value, next } with next the
// index after it, else null.
function envSplitString(words, i) {
  const word = words[i];
  if (word === "-S" || word === "--split-string") return { value: words[i + 1] ?? "", next: i + 2 };
  if (word.startsWith("--split-string=")) return { value: word.slice("--split-string=".length), next: i + 1 };
  if (/^-[^-]/.test(word) && word.includes("S")) return { value: word.slice(word.indexOf("S") + 1), next: i + 1 };
  return null;
}

// The words from the program on: drops variable assignments, shell keywords,
// "function name" and wrappers such as sudo, env, xargs or timeout with their
// options. env -S re-parses its value, followed by the remaining words, as a
// command: that command string goes to nestedCommands and no words remain.
function commandWords(words, nestedCommands = []) {
  let i = 0;
  while (i < words.length) {
    const word = words[i];
    if (ASSIGNMENT.test(word) || SHELL_KEYWORDS.has(word)) {
      i++;
      continue;
    }
    if (word === "function") {
      i += 2;
      continue;
    }
    const wrapper = path.basename(word);
    const optionsWithValue = COMMAND_WRAPPERS.get(wrapper);
    if (!optionsWithValue) break;
    i++;
    while (i < words.length && words[i].startsWith("-")) {
      if (words[i] === "--") {
        i++;
        break;
      }
      const splitString = wrapper === "env" ? envSplitString(words, i) : null;
      if (splitString) {
        nestedCommands.push([splitString.value, ...words.slice(splitString.next)].join(" "));
        return [];
      }
      const envClusterWithValue = wrapper === "env" && /^-[A-Za-z]*[uCPa]$/.test(words[i]);
      i += optionsWithValue.includes(words[i]) || envClusterWithValue ? 2 : 1;
    }
    if (wrapper === "timeout" || wrapper === "gtimeout") i++;
  }
  return words.slice(i);
}

// Programs that run their arguments as a shell command string (watch joins
// them, parallel runs them once per input after ":::"), with the options that
// take a separate value. Best effort: parallel's {} placeholders stay as written.
const COMMAND_STRING_RUNNERS = new Map([
  ["watch", ["-n", "--interval", "-q", "--equexit"]],
  ["parallel", ["-j", "--jobs", "-S", "--sshlogin", "-n", "--max-args", "-N", "-L", "-l", "--delay", "--timeout", "--joblog", "-a", "--arg-file"]],
]);
const PARALLEL_INPUT_SEPARATORS = new Set([":::", "::::", ":::+", "::::+"]);

function runnerCommand(program, words) {
  const optionsWithValue = COMMAND_STRING_RUNNERS.get(program);
  if (!optionsWithValue) return null;
  let i = 1;
  while (i < words.length && words[i].startsWith("-")) {
    if (words[i] === "--") {
      i++;
      break;
    }
    i += optionsWithValue.includes(words[i]) ? 2 : 1;
  }
  const end = words.findIndex((word, k) => k >= i && PARALLEL_INPUT_SEPARATORS.has(word));
  const command = words.slice(i, end === -1 ? words.length : end);
  return command.length > 0 ? command.join(" ") : null;
}

// The commands find runs with -exec, -execdir, -ok and -okdir, as segments:
// the words up to ";" (written \; or ';') or "+".
const FIND_EXEC_ACTIONS = new Set(["-exec", "-execdir", "-ok", "-okdir"]);

function findExecSegments(words, maskedWords) {
  const segments = [];
  for (let j = 1; j < words.length; j++) {
    if (!FIND_EXEC_ACTIONS.has(words[j])) continue;
    const start = j + 1;
    let end = start;
    while (end < words.length && words[end] !== ";" && words[end] !== "+") end++;
    segments.push({ words: words.slice(start, end), maskedWords: maskedWords.slice(start, end), redirects: [] });
    j = end;
  }
  return segments;
}

// Whether find may select a sensitive file: no -name or -iname test, a name
// pattern that can match one (find's * also matches a leading ".", checked
// against the patterns that do not end in ".*"), a start
// path that is one, or tests and operators this check does not model (-path,
// -regex, -not, -o, parentheses).
const FIND_NAME_TESTS = new Set(["-name", "-iname"]);
const FIND_FILE_OUTPUTS = new Set(["-fprint", "-fprint0", "-fls", "-fprintf"]);
// Above this many start paths times name patterns the check does not run and the find asks.
const MAX_FIND_CHECKS = 1000;
const FIND_UNMODELLED = /^(?:-i?path|-i?wholename|-i?regex|-i?lname|-not|!|-o|-or|,|\(|\))$/;

function findMaySelectSensitive(words, policy, ctx) {
  let i = 1;
  const starts = [];
  while (i < words.length && !/^[-!(),]/.test(words[i])) starts.push(words[i++]);
  if (starts.length === 0) starts.push(".");
  const namePatterns = [];
  for (; i < words.length; i++) {
    if (FIND_EXEC_ACTIONS.has(words[i])) {
      while (i < words.length && words[i] !== ";" && words[i] !== "+") i++;
      continue;
    }
    if (FIND_UNMODELLED.test(words[i])) return true;
    if (FIND_NAME_TESTS.has(words[i])) {
      const pattern = words[i + 1] ?? "";
      namePatterns.push(words[i] === "-iname" ? pattern.toLowerCase() : pattern);
      i++;
    }
  }
  if (namePatterns.length === 0 || starts.length * namePatterns.length > MAX_FIND_CHECKS) return true;
  // The leading-"." reading skips patterns that end in ".*", or every *.ext would meet .env.* (.env.ext).
  const dotSensitive = policy.sensitivePaths.filter((pattern) => !pattern.endsWith(".*"));
  return starts.some(
    (start) =>
      touchesSensitive(start, policy, ctx) ||
      namePatterns.some(
        (pattern) =>
          globTouchesSensitive(pattern, start, policy, ctx) ||
          (/^[*?[]/.test(pattern) && globMatchesSensitive(withLeadingDot(pattern), dotSensitive))
      )
  );
}

// The pattern with its first wildcard matching a leading ".": ? and [...] stand for it, * may also match more.
const withLeadingDot = (pattern) =>
  pattern[0] === "?" ? `.${pattern.slice(1)}` : pattern[0] === "[" ? `.${pattern.slice(pattern.indexOf("]") + 1)}` : `.${pattern}`;

const FIND_SELECTS_SENSITIVE_MESSAGE =
  "find may select sensitive files (no -name test, a -name pattern that can match one, or -path, -regex, -not or -o) " +
  "and passes them on to be read (-exec, a pipe, a command substitution or a file). Narrow it with -name patterns that cannot " +
  "match a sensitive file, or confirm with the human.";

// The script of "sh -c script" (also -lc, -e -o pipefail -c), else null.
function shellScript(words) {
  let runsScriptArgument = false;
  for (let j = 1; j < words.length; j++) {
    const word = words[j];
    if (word === "-o" || word === "+o") j++;
    else if (/^[-+]/.test(word)) runsScriptArgument ||= /^-[A-Za-z]*c/.test(word);
    else return runsScriptArgument ? word : null;
  }
  return null;
}

// Whether a shell reads its commands from stdin: no -c and no script file
// (bash, bash -s args, bash -x), so a here-doc or here-string is its script.
function shellReadsStdin(words) {
  for (let j = 1; j < words.length; j++) {
    const word = words[j];
    if (word === "-o" || word === "+o") j++;
    else if (word === "--") return j === words.length - 1;
    else if (/^-[A-Za-z]*s/.test(word)) return true;
    else if (/^-[A-Za-z]*c/.test(word)) return false;
    else if (!/^[-+]/.test(word)) return false;
  }
  return true;
}

// The value of -c, a cluster ending in c (-qc), --command or --command=.
function commandOptionValue(words) {
  for (let j = 1; j < words.length; j++) {
    const word = words[j];
    if (word === "--") return null;
    if (word.startsWith("--command=")) return word.slice("--command=".length);
    if (word === "--command" || /^-[A-Za-z]*c$/.test(word)) return words[j + 1] ?? "";
  }
  return null;
}

// Programs that run a command given as an option value (su -c, script -c,
// flock -c), or as the words after their own operands (script -q file cmd,
// flock lockfile cmd), with the options that take a separate value.
const OPERAND_COMMAND_RUNNERS = new Map([
  ["script", { optionsWithValue: ["-t", "-T", "-I", "-O", "-B", "-E", "-m"], operandsBefore: 1 }],
  ["flock", { optionsWithValue: ["-w", "--timeout", "-E", "--conflict-exit-code"], operandsBefore: 1 }],
]);

// su's command is one string, so its -c may come anywhere. script and flock
// take -c only among their own options or, for flock, right after the lock
// file: a later -c belongs to the command they run (git -c).
const isCommandOption = (word) => word === "--command" || /^-[A-Za-z]*c$/.test(word);

function optionRunnerCommand(program, words) {
  if (program === "su") return commandOptionValue(words);
  if (!OPERAND_COMMAND_RUNNERS.has(program)) return null;
  const { optionsWithValue, operandsBefore } = OPERAND_COMMAND_RUNNERS.get(program);
  let i = 1;
  while (i < words.length && words[i].startsWith("-")) {
    const word = words[i];
    if (word === "--") {
      i++;
      break;
    }
    if (word.startsWith("--command=")) return word.slice("--command=".length);
    if (isCommandOption(word)) return words[i + 1] ?? "";
    i += optionsWithValue.includes(word) ? 2 : 1;
  }
  i += operandsBefore;
  if (program === "flock" && isCommandOption(words[i] ?? "")) return words[i + 1] ?? "";
  const command = words.slice(i);
  return command.length > 0 ? command.join(" ") : null;
}

// The script a segment runs in a nested shell: sh -c, eval, or a here-doc
// or here-string fed to a shell. null when there is none.
function nestedScript(program, words, segment) {
  if (program === "eval") return words.slice(1).join(" ");
  const runnerScript = optionRunnerCommand(program, words);
  if (runnerScript !== null) return runnerScript;
  if (!SHELLS.has(program)) return null;
  return shellScript(words) ?? (segment.stdin !== undefined && shellReadsStdin(words) ? segment.stdin : null);
}

const programName = (words) => path.basename(words[0] ?? "");
const isInterpreter = (name) => INTERPRETERS.has(name) || INTERPRETERS.has(name.replace(/[\d.]+$/, ""));
const runsInlineCode = (words) =>
  words.slice(1).some((word) => INLINE_CODE_OPTION.test(word) || (programName(words) === "php" && word === "-r"));

// Whether a substitution's output runs as code in the command containing it:
// python <(curl x), source <(curl x), sh < <(curl x), node -e "$(curl x)",
// bash -c "$(curl x)", eval "$(curl x)".
function substitutionRunsAsCode(ownerWords, kind) {
  const owner = programName(ownerWords);
  if (kind === "<(") return isInterpreter(owner) || SOURCING_COMMANDS.has(owner);
  if (kind === "$(" || kind === "`") return owner === "eval" || (isInterpreter(owner) && runsInlineCode(ownerWords));
  return false;
}

// Whether an interpreter reads its program from stdin: no script operand and
// no option that gives the program (python -c/-m, node -e, perl -ne, sh -c);
// "-" and sh -s read stdin.
function readsProgramFromStdin(words) {
  const program = programName(words);
  if (SHELLS.has(program) || program === "fish") return shellReadsStdin(words);
  const options = INTERPRETER_OPTIONS.get(program.replace(/[\d.]+$/, "")) ?? GENERIC_INTERPRETER_OPTIONS;
  for (let j = 1; j < words.length; j++) {
    const word = words[j];
    if (word === "-") return true;
    if (word === "--") return j === words.length - 1;
    if (PROGRAM_LONG_OPTION.test(word.toLowerCase())) return false;
    if (word.startsWith("--")) continue;
    if (/^-(?:command|file|encodedcommand|ec)$/i.test(word)) return false;
    if (!word.startsWith("-")) return false;
    for (let k = 1; k < word.length; k++) {
      if (options.programLetters.includes(word[k])) return false;
      if (options.valueLetters.includes(word[k])) {
        if (k === word.length - 1) j++;
        break;
      }
    }
  }
  return true;
}

// A download that reaches an interpreter: an interpreter stage that reads its
// program from stdin after a curl or wget stage of the same pipeline
// (wrappers stripped, so sudo bash and xargs sh count), or a download in a
// substitution whose output runs as code.
// Pipelines are tracked per substitution level, so the segments of curl
// "$(cat url)" do not break the pipeline around them.
function runsDownloadedCode(segments) {
  const stages = segments.map((segment) => commandWords(segment.words));
  const downloadedInPipeline = new Map();
  for (let k = 0; k < segments.length; k++) {
    const segment = segments[k];
    const program = programName(stages[k]);
    const pipelineLevel = segment.substitutionOf ?? -1;
    const readsDownload = segment.pipedFrom === true && downloadedInPipeline.get(pipelineLevel) === true;
    if (readsDownload && isInterpreter(program) && readsProgramFromStdin(stages[k])) return true;
    downloadedInPipeline.set(pipelineLevel, readsDownload || DOWNLOADERS.has(program));
    const owner = segment.substitutionOf;
    if (owner !== undefined && DOWNLOADERS.has(program) && substitutionRunsAsCode(stages[owner], segment.substitution)) return true;
  }
  return false;
}

// Project rules see the command with quoted text and here-doc bodies masked,
// so a commit message that mentions a command passes, and each simple command
// on its own (as written and without wrappers such as sudo), so ^terraform
// matches npm test && terraform apply. The script of a nested shell is
// checked on its own, so bash -c "<command>" still matches.
function checkCommand(policy, command, ctx, depth = 0) {
  const rules = ctx.builtinRules;
  const findings = [];
  const { segments, masked } = parseCommand(command);
  if (rules.has("pipe-to-shell") && runsDownloadedCode(segments)) {
    findings.push({ decision: "deny", message: PIPE_TO_SHELL_MESSAGE });
  }
  const simpleCommands = segments.flatMap((segment) => {
    const programAt = segment.words.length - commandWords(segment.words).length;
    return [segment.maskedWords.join(" "), segment.maskedWords.slice(programAt).join(" ")];
  });
  for (const rule of ctx.projectRules) {
    if (rule.pattern.test(masked) || simpleCommands.some((text) => rule.pattern.test(text))) {
      findings.push({ decision: "deny", message: rule.message });
    }
  }
  const hasPatternGroup = hasGlobPatternGroup(masked);
  if (hasPatternGroup) findings.push({ decision: "ask", message: GLOB_PATTERN_GROUP_MESSAGE });
  // Only the first simple command of the whole command string globs against
  // the files on disk now: anything before it (cd, a command that creates
  // files, its own substitutions) can change what a later glob matches.
  const firstGlobsNow = depth === 0 && !hasPatternGroup && !segments.some((segment) => segment.substitutionOf === 0);
  segments.forEach((segment, index) => {
    const next = segments[index + 1];
    segment.outputPiped = next?.pipedFrom === true && next.substitutionOf === segment.substitutionOf;
    findings.push(...checkSegment(policy, segment, ctx, depth, firstGlobsNow && index === 0));
  });
  return findings;
}

// A word with a pattern character directly followed by "(": a zsh glob
// qualifier (*(D) adds hidden files, *(e:...:) runs code) or a bash extglob
// group (@(...), !(...)). The lexer splits the "(" off, so the pattern is not
// what the shell globs.
const WORD_BEFORE_PAREN = /(?:^|[\s;&|()<>])([^\s;&|()<>]*)\(/g;
const PATTERN_CHARACTER = /[*?[\]+@!]/;
const hasGlobPatternGroup = (masked) =>
  [...masked.matchAll(WORD_BEFORE_PAREN)].some(([, word]) => PATTERN_CHARACTER.test(word));
const GLOB_PATTERN_GROUP_MESSAGE =
  "A glob followed by ( is a zsh glob qualifier or a bash extglob group: it can match hidden files or run code, which " +
  "the guardrail check cannot inspect. Use a plain glob or explicit paths, or confirm with the human.";

const SF_PROGRAM = /^sf(?:\.mjs|@.*)?$/;
const HARNESS_UPDATE_OPTIONS = ["--update", "--runner"];
const HARNESS_UPDATE_MESSAGE =
  "sf init --update and --runner rewrite guard files and CI workflows without naming them. " +
  "Changing them needs the human's confirmation.";

const INIT_MODULE = /(?:^|\/)commands\/init\.mjs$/;

// sf is looked for at any word, since it follows a package runner (pnpm exec sf, pnpm run sf -- init,
// node .../sf.mjs); the init module can also be run directly.
function updatesHarness(program, words) {
  if (program === "echo" || program === "printf") return false;
  const initAt = words.findIndex((word, i) => {
    if (INIT_MODULE.test(word)) return true;
    const before = words[i - 1] === "--" ? words[i - 2] : words[i - 1];
    return word === "init" && before !== undefined && SF_PROGRAM.test(path.basename(before));
  });
  return initAt !== -1 && words.slice(initAt + 1).some((word) => HARNESS_UPDATE_OPTIONS.includes(word));
}

const PACKAGE_MANAGERS = new Set(["pnpm", "npm", "yarn", "bun"]);
// Options whose value is the next word, per package manager, so a --filter or workspace name is not taken for a
// package operand.
const PACKAGE_MANAGER_OPTIONS_WITH_VALUE = {
  pnpm: new Set(["--filter", "-F", "--filter-prod", "-C", "--dir", "--reporter", "--loglevel"]),
  npm: new Set(["-w", "--workspace", "--prefix", "-C", "--loglevel"]),
  yarn: new Set(["--cwd"]),
  bun: new Set(["--cwd", "--filter", "-F", "-c", "--config"]),
};
// bun's own short aliases; bun pm pkg set/delete is checked like npm pkg.
const BUN_SUBCOMMANDS = new Map([["a", "install"]]);
// Subcommands with npm's aliases and typo aliases, by what they do to the guard package:
//   install, remove, update: ask when an operand names it; update also asks on --latest with no operand
//   always: link, patch and set-script can swap the guard code whatever they name
//   pkg: asks on pkg set and pkg delete
//   other: runs something else (a script, a binary), so the words after it are not package operands
const PACKAGE_SUBCOMMANDS = new Map([
  ...["add", "install", "i", "in", "ins", "inst", "insta", "instal", "isnt", "isnta", "isntal", "isntall", "it", "install-test", "install-ci-test"].map((word) => [word, "install"]),
  ...["remove", "rm", "r", "un", "uninstall", "unlink"].map((word) => [word, "remove"]),
  ...["update", "up", "upgrade", "udpate"].map((word) => [word, "update"]),
  ...["link", "ln", "patch", "patch-commit", "set-script"].map((word) => [word, "always"]),
  ["pkg", "pkg"],
  ...["run", "run-script", "exec", "x", "dlx", "create", "test", "t", "start"].map((word) => [word, "other"]),
]);
// sf-harness and sf-harness-core, and the names before 1.0.0 that existing installs may still pin.
const GUARD_PACKAGE = /(?:(?<![\w.-])sf-harness|@stadniuk-roman\/sf)(?:-core)?(?![\w.-])/;
const GUARD_PACKAGE_NAMES = ["sf-harness", "sf-harness-core", "@stadniuk-roman/sf", "@stadniuk-roman/sf-core"];
const LATEST_OPTIONS = new Set(["--latest", "-L"]);
const PACKAGE_JSON_EDITS = new Set(["set", "delete"]);
const GUARD_PACKAGE_MESSAGE =
  "This command can change the sf-harness dependency (add, remove, update, link or patch it, or add a local path or " +
  "tarball that can stand in for it) or edit " +
  "package.json scripts, which can swap or switch off the guard code itself (a scripts.sf entry replaces the guard for " +
  "yarn). Confirm with the human.";

// "*" matches any characters and "?" one, with no backtracking.
function wildcardMatches(pattern, text) {
  let matched = [true, ...new Array(text.length).fill(false)];
  for (const ch of pattern) {
    const next = new Array(text.length + 1).fill(false);
    for (let j = 0; j <= text.length; j++) {
      if (ch === "*") next[j] = matched[j] || (j > 0 && next[j - 1]);
      else next[j] = j > 0 && (ch === "?" || ch === text[j - 1]) && matched[j - 1];
    }
    matched = next;
  }
  return matched[text.length];
}

// A package spec (name@range, an npm: alias, a pnpm "!" exclusion) naming the guard package, or a wildcard name
// that matches it (sf-*, @stadniuk-roman/*).
function namesGuardPackage(spec) {
  if (GUARD_PACKAGE.test(spec)) return true;
  const bare = spec.replace(/^!/, "");
  const versionAt = bare.indexOf("@", 1);
  const name = versionAt === -1 ? bare : bare.slice(0, versionAt);
  return /[*?]/.test(name) && GUARD_PACKAGE_NAMES.some((packageName) => wildcardMatches(name, packageName));
}

// A local path or tarball can carry any code under any package name, so adding one asks whatever it is called.
const LOCAL_PACKAGE_SPEC = /^!?(?:file:|link:|\.{1,2}(?:\/|$)|\/|~\/)|@(?:file|link):|\.(?:tgz|tar\.gz|tar)$/i;

// Programs that run a package manager given as their first operand (npx pnpm add x, corepack yarn@4 add x), with
// the options that take a separate value.
const PACKAGE_MANAGER_WRAPPERS = new Map([
  ["npx", new Set(["-p", "--package", "-c", "--call"])],
  ["bunx", new Set(["-p", "--package"])],
  ["corepack", new Set()],
]);

function unwrapPackageManager(program, words) {
  const optionsWithValue = PACKAGE_MANAGER_WRAPPERS.get(program);
  if (!optionsWithValue) return { program, words };
  let i = 1;
  while (i < words.length && words[i].startsWith("-")) {
    if (words[i] === "--") {
      i++;
      break;
    }
    i += optionsWithValue.has(words[i]) ? 2 : 1;
  }
  const inner = path.basename(words[i] ?? "").replace(/(?!^)@.*$/, "");
  return PACKAGE_MANAGERS.has(inner) ? { program: inner, words: [inner, ...words.slice(i + 1)] } : { program, words };
}

// Plain installs (pnpm install, npm ci) name no package and pass. The subcommand is the first operand that is a
// known one, so an unknown global option's value is skipped.
function changesGuardPackage(wrapperProgram, wrapperWords) {
  const { program, words } = unwrapPackageManager(wrapperProgram, wrapperWords);
  if (!PACKAGE_MANAGERS.has(program)) return false;
  const optionsWithValue = PACKAGE_MANAGER_OPTIONS_WITH_VALUE[program];
  const operands = [];
  const options = [];
  for (let i = 1; i < words.length; i++) {
    if (!words[i].startsWith("-")) operands.push(words[i]);
    else {
      options.push(words[i]);
      if (optionsWithValue.has(words[i])) i++;
    }
  }
  for (let i = 0; i < operands.length; i++) {
    if (program === "yarn" && operands[i] === "workspace") {
      i++;
      continue;
    }
    if (program === "bun" && operands[i] === "pm") {
      if (operands[i + 1] === "pkg") return PACKAGE_JSON_EDITS.has(operands[i + 2]);
      continue;
    }
    const kind = (program === "bun" && BUN_SUBCOMMANDS.get(operands[i])) || PACKAGE_SUBCOMMANDS.get(operands[i]);
    if (kind === undefined) continue;
    const rest = operands.slice(i + 1);
    if (kind === "always") return true;
    if (kind === "pkg") return PACKAGE_JSON_EDITS.has(rest[0]);
    if (kind === "other") return false;
    if (rest.some(namesGuardPackage)) return true;
    if (kind === "install" && rest.some((spec) => LOCAL_PACKAGE_SPEC.test(spec))) return true;
    return kind === "update" && rest.length === 0 && options.some((option) => LATEST_OPTIONS.has(option));
  }
  return false;
}

// A directory change after which the repository is unknown: cd, pushd or
// popd to a target outside the session repository or one the check cannot
// resolve, env -C, and GIT_DIR, GIT_WORK_TREE or GIT_COMMON_DIR set on the
// command or exported. A bare push after it asks (the hook resolves only
// "cd /abs && git push" and "git -C /abs push" written as the whole command).
// A nested repository inside the session repository is not detected.
const DIRECTORY_CHANGERS = new Set(["cd", "pushd", "popd"]);
const GIT_LOCATION_ASSIGNMENT = /^(?:GIT_DIR|GIT_WORK_TREE|GIT_COMMON_DIR|CDPATH)=/;

// env's own options, up to its command: -C/--chdir, or C in a short cluster before a letter that takes the rest
// (-u NAME, -S string) as its value.
function envChangesDirectory(words) {
  const envAt = words.findIndex((word) => path.basename(word) === "env");
  if (envAt === -1) return false;
  for (let i = envAt + 1; i < words.length; i++) {
    const word = words[i];
    if (word === "--") return false;
    if (word === "--chdir" || word.startsWith("--chdir=")) return true;
    if (ASSIGNMENT.test(word) || word.startsWith("--")) continue;
    if (!word.startsWith("-")) return false;
    for (const letter of word.slice(1)) {
      if (letter === "C") return true;
      if (letter === "u" || letter === "S" || letter === "P") break;
    }
    if (/^-[A-Za-z]*[uSP]$/.test(word)) i++;
  }
  return false;
}

function isInsideRoot(target, ctx) {
  const relative = path.relative(ctx.realRoot, ctx.realpath(path.resolve(ctx.cwd, target)));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function mayLeaveRepository(program, words, segment, ctx) {
  if (segment.words.some((word) => GIT_LOCATION_ASSIGNMENT.test(word))) return true;
  if (envChangesDirectory(segment.words)) return true;
  if (!DIRECTORY_CHANGERS.has(program)) return false;
  const operands = words.slice(1).filter((word) => word !== "--" && !/^-[LPe@]+$/.test(word));
  if (program === "popd" || operands.length !== 1) return true;
  const [target] = operands;
  if (target === "-" || /[$`~*?[{]/.test(target) || !isInsideRoot(target, ctx)) return true;
  // Missing now (created earlier in the command, maybe as a symlink), or a nested repository or worktree.
  return !ctx.pathExists(target) || ctx.pathExists(path.join(target, ".git"));
}

// One simple command. Segments are checked in order, so a branch switch
// (git checkout) is seen before a later git push in the same command line.
function checkSegment(policy, segment, ctx, depth, expandsGlobs = false) {
  const rules = ctx.builtinRules;
  const findings = [];
  const nestedCommands = [];
  const words = commandWords(segment.words, nestedCommands);
  const maskedWords = segment.maskedWords.slice(segment.words.length - words.length);
  const program = programName(words);
  const script = nestedScript(program, words, segment) ?? runnerCommand(program, words);
  if (script) nestedCommands.push(script);
  const execSegments = program === "find" ? findExecSegments(words, maskedWords) : [];
  if (depth >= MAX_NESTED_SHELLS && nestedCommands.length + execSegments.length > 0) {
    findings.push({ decision: "ask", message: NESTED_TOO_DEEP_MESSAGE });
  } else {
    for (const command of nestedCommands) findings.push(...checkCommand(policy, command, ctx, depth + 1));
    for (const execSegment of execSegments) findings.push(...checkSegment(policy, execSegment, ctx, depth + 1));
  }
  if (!ctx.pushTargetResolved && mayLeaveRepository(program, words, segment, ctx)) ctx.repositoryUnknown = true;
  if (program === "git") findings.push(...checkGit(policy, rules, words, ctx));
  if (program === "find") {
    const readsSelection =
      execSegments.some((execSegment) => execSegment.words.some((word) => word.includes("{}"))) ||
      segment.substitutionOf !== undefined ||
      segment.outputPiped ||
      words.some((word) => FIND_FILE_OUTPUTS.has(word)) ||
      segment.redirects.some((target) => target !== "/dev/null");
    if (readsSelection && findMaySelectSensitive(words, policy, ctx)) findings.push({ decision: "ask", message: FIND_SELECTS_SENSITIVE_MESSAGE });
  }
  if (program === "rm" && rules.has("rm-rf-root")) findings.push(...checkRm(words, ctx));
  if (
    rules.has("approval-labels") &&
    words.some((word) => APPROVAL_LABEL.test(word)) &&
    (LABEL_API_PROGRAMS.has(program) || words.some((word) => LABEL_API_WORD.test(word)))
  ) {
    findings.push({ decision: "deny", message: APPROVAL_LABELS_MESSAGE });
  }
  if (
    rules.has("ci-rerun") &&
    ((program === "gh" && ghSubcommandWords(words)[0] === "run" && ghSubcommandWords(words)[1] === "rerun") ||
      (LABEL_API_PROGRAMS.has(program) && words.some((word) => CI_RERUN_WORD.test(word))))
  ) {
    findings.push({ decision: "deny", message: CI_RERUN_MESSAGE });
  }
  if (updatesHarness(program, words)) findings.push({ decision: "ask", message: HARNESS_UPDATE_MESSAGE });
  if (rules.has("guard-package") && changesGuardPackage(program, words)) findings.push({ decision: "ask", message: GUARD_PACKAGE_MESSAGE });
  findings.push(...checkPathArguments(policy, words, maskedWords, segment.redirects, ctx, expandsGlobs));
  return findings;
}

const GIT_OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--super-prefix"]);
const PUSH_OPTIONS_WITH_VALUE = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
const COMMIT_OPTIONS_WITH_VALUE = new Set([
  "--message", "--file", "--author", "--date", "--template", "--reuse-message", "--reedit-message",
  "--fixup", "--squash", "--trailer", "--cleanup", "--pathspec-from-file",
]);

// git accepts any unambiguous prefix of a long option.
const isAbbreviationOf = (arg, option, minLength) => arg.length >= minLength && option.startsWith(arg);
const isNoVerifyOption = (arg) => isAbbreviationOf(arg, "--no-verify", "--no-veri".length);

// The option letters of a short-option cluster such as -uf or -nm. A letter
// that takes a value ends the cluster: the rest of the word is the value, or
// the next word when the letter ends the word. Optional values are attached
// only (git commit -uno).
function shortCluster(arg, lettersWithValue, lettersWithOptionalValue = "") {
  const letters = [];
  if (!/^-[^-]/.test(arg)) return { letters, valueInNextWord: false };
  for (let k = 1; k < arg.length; k++) {
    letters.push(arg[k]);
    if (lettersWithOptionalValue.includes(arg[k])) break;
    if (lettersWithValue.includes(arg[k])) return { letters, valueInNextWord: k === arg.length - 1 };
  }
  return { letters, valueInNextWord: false };
}

function commitSkipsHooks(args) {
  for (let j = 0; j < args.length; j++) {
    if (args[j] === "--") return false;
    if (COMMIT_OPTIONS_WITH_VALUE.has(args[j])) {
      j++;
      continue;
    }
    const { letters, valueInNextWord } = shortCluster(args[j], "mFcCt", "Su");
    if (letters.includes("n")) return true;
    if (valueInNextWord) j++;
  }
  return false;
}

// The branch a push sends for HEAD or @, which may be UNKNOWN_BRANCH.
function pushedBranch(refspec, effectiveBranch) {
  const plain = refspec.replace(/^\+/, "");
  const colon = plain.indexOf(":");
  const destination = colon === -1 ? plain : plain.slice(colon + 1) || plain.slice(0, colon);
  if (destination === "HEAD" || destination === "@") return effectiveBranch;
  return destination.replace(/^(?:refs\/)?heads\//, "");
}

// Branch tracking within one command line. ctx.effectiveBranch starts as the
// current branch and follows git checkout/switch in segment order, so
// "git checkout main && git push" is judged as a push of main. A target that
// cannot be read from the command (-, @{-1}, a variable, a command
// substitution, --detach, a path that may be a file to restore) and
// git worktree, git bisect, git stash pop or a git -C/--git-dir/--work-tree
// checkout make the branch UNKNOWN_BRANCH: a later push without an explicit
// branch then asks. A cd inside the same repository keeps the branch; a
// directory change the check cannot resolve (mayLeaveRepository) or git -C
// makes the repository unknown for the rest of the command, so a later
// checkout does not make a bare push predictable again.
const UNKNOWN_BRANCH = Symbol("unknown branch");
const BRANCH_CREATE_OPTIONS = {
  checkout: { long: ["--orphan"], letters: "bB" },
  switch: { long: ["--create", "--force-create", "--orphan"], letters: "cC" },
};

const branchFromWord = (word) => (word === "-" || word.startsWith("@{-") || word.includes("$") ? UNKNOWN_BRANCH : word);

function branchAfterSwitch(subcommand, args, ctx) {
  if (args.length === 0) return ctx.effectiveBranch;
  const createOptions = BRANCH_CREATE_OPTIONS[subcommand];
  const positional = [];
  let created = null;
  let detached = false;
  let restoresPaths = false;
  for (let j = 0; j < args.length; j++) {
    const arg = args[j];
    if (arg === "--") {
      restoresPaths = j < args.length - 1;
      break;
    }
    if (createOptions.long.includes(arg)) {
      created = args[++j] ?? "";
    } else if (arg === "--detach" || (subcommand === "switch" && arg === "-d")) {
      detached = true;
    } else if (arg === "-p" || arg === "--patch") {
      restoresPaths = true;
    } else if (/^-[^-]/.test(arg)) {
      const createLetterAt = [...arg].findIndex((letter, k) => k > 0 && createOptions.letters.includes(letter));
      if (createLetterAt === arg.length - 1) created = args[++j] ?? "";
      else if (createLetterAt !== -1) created = arg.slice(createLetterAt + 1);
    } else if (!arg.startsWith("--") || arg === "-") {
      positional.push(arg);
    }
  }
  if (created !== null) return branchFromWord(created);
  if (detached) return UNKNOWN_BRANCH;
  if (restoresPaths || (subcommand === "checkout" && positional.length > 1)) return ctx.effectiveBranch;
  if (positional.length === 0) return UNKNOWN_BRANCH;
  if (subcommand === "checkout" && ctx.pathExists(positional[0])) return UNKNOWN_BRANCH;
  return branchFromWord(positional[0]);
}

function trackBranchChange(subcommand, args, targetsOtherRepository, ctx) {
  const switchesBranch = subcommand === "checkout" || subcommand === "switch";
  const stashChecksOut = subcommand === "stash" && (args[0] === "pop" || args[0] === "branch");
  if (!switchesBranch && !stashChecksOut && subcommand !== "worktree" && subcommand !== "bisect") return;
  if (targetsOtherRepository) ctx.effectiveBranch = UNKNOWN_BRANCH;
  else if (switchesBranch) ctx.effectiveBranch = branchAfterSwitch(subcommand, args, ctx);
  else if (subcommand === "stash" && args[0] === "branch" && args[1]) ctx.effectiveBranch = branchFromWord(args[1]);
  else ctx.effectiveBranch = UNKNOWN_BRANCH;
}

const UNKNOWN_BRANCH_PUSH_MESSAGE =
  "The branch or repository changed earlier in this command (git checkout, switch, worktree, bisect or stash to a branch " +
  "the check cannot read, or a directory change, git -C or GIT_DIR that may leave this repository), so it is unknown " +
  "which branch this git push sends. Push with an explicit branch (git push origin <branch>), or " +
  "confirm with the human which branch is pushed.";

const HOOKS_PATH_CONFIG_MESSAGE =
  "git config core.hooksPath changes or removes where git looks for hooks, which turns off the harness git hooks " +
  "(secret scan, docs check, protected branches). Leave core.hooksPath as it is and fix what the hook reports; " +
  "if the hooks must move, ask the human.";

const CONFIG_OPTIONS_WITH_VALUE = new Set(["-f", "--file", "--blob", "--type", "--default", "--comment"]);
const CONFIG_WRITE_OPTIONS = new Set(["--unset", "--unset-all", "--add", "--replace-all", "--rename-section", "--remove-section"]);
const CONFIG_WRITE_SUBCOMMANDS = new Set(["set", "unset", "rename-section", "remove-section"]);
const CONFIG_READ_SUBCOMMANDS = new Set(["get", "list"]);

// Whether git config sets or unsets core.hooksPath (any scope, any case), or
// removes or renames the whole core section. Reading it is fine.
function configChangesHooksPath(args) {
  let writes = false;
  const positional = [];
  for (let j = 0; j < args.length; j++) {
    const arg = args[j];
    if (CONFIG_OPTIONS_WITH_VALUE.has(arg)) j++;
    else if (arg.startsWith("-")) writes ||= CONFIG_WRITE_OPTIONS.has(arg.split("=")[0]);
    else positional.push(arg);
  }
  let operands = positional;
  if (CONFIG_READ_SUBCOMMANDS.has(positional[0])) return false;
  if (CONFIG_WRITE_SUBCOMMANDS.has(positional[0])) {
    writes = true;
    operands = positional.slice(1);
  }
  const key = (operands[0] ?? "").toLowerCase();
  if (key === "core.hookspath") return writes || operands.length >= 2;
  return key === "core" && writes;
}

function checkGit(policy, rules, words, ctx) {
  let hooksPathOverridden = false;
  let targetsOtherRepository = false;
  let i = 1;
  while (i < words.length && words[i].startsWith("-")) {
    const option = words[i];
    const takesValue = GIT_OPTIONS_WITH_VALUE.has(option);
    const value = takesValue ? words[i + 1] ?? "" : option.slice(option.indexOf("=") + 1);
    if ((option === "-c" || option.startsWith("--config-env")) && /^core\.hookspath=/i.test(value)) hooksPathOverridden = true;
    targetsOtherRepository ||= /^(?:-C|--git-dir|--work-tree)(?:=|$)/.test(option);
    i += takesValue ? 2 : 1;
  }
  const subcommand = words[i];
  const args = words.slice(i + 1);
  const findings = [];
  const noVerify = hooksPathOverridden || args.some(isNoVerifyOption) || (subcommand === "commit" && commitSkipsHooks(args));
  if (rules.has("no-verify") && noVerify) findings.push({ decision: "deny", message: NO_VERIFY_MESSAGE });
  if (rules.has("no-verify") && subcommand === "config" && configChangesHooksPath(args)) {
    findings.push({ decision: "deny", message: HOOKS_PATH_CONFIG_MESSAGE });
  }
  trackBranchChange(subcommand, args, targetsOtherRepository, ctx);
  if (subcommand !== "push") return findings;

  const flags = [];
  const positional = [];
  let force = false;
  let remoteGivenByOption = false;
  for (let j = 0; j < args.length; j++) {
    const arg = args[j];
    if (arg === "--") {
      positional.push(...args.slice(j + 1));
      break;
    }
    remoteGivenByOption ||= arg === "--repo" || arg.startsWith("--repo=");
    if (PUSH_OPTIONS_WITH_VALUE.has(arg)) j++;
    else if (arg.startsWith("--")) flags.push(arg);
    else if (arg.startsWith("-")) {
      const { letters, valueInNextWord } = shortCluster(arg, "o");
      force ||= letters.includes("f");
      if (valueInNextWord) j++;
    } else positional.push(arg);
  }
  const refspecs = remoteGivenByOption ? positional : positional.slice(1);
  if (rules.has("force-push")) {
    force ||= flags.includes("--force") || refspecs.some((r) => r.startsWith("+"));
    const lease = flags.some((f) => f.startsWith("--force-"));
    if (force) findings.push({ decision: "deny", message: FORCE_PUSH_MESSAGE });
    else if (lease) {
      findings.push({ decision: "ask", message: "Force push with lease still rewrites remote history. Confirm the branch is yours alone." });
    }
  }
  if (rules.has("push-protected-branch")) {
    const pushesEveryBranch = flags.some(
      (f) => isAbbreviationOf(f, "--all", 4) || isAbbreviationOf(f, "--mirror", 4) || isAbbreviationOf(f, "--branches", 4)
    );
    if (pushesEveryBranch) {
      findings.push({
        decision: "deny",
        message: `git push --all/--mirror/--branches also pushes protected branches (${policy.protectedBranches.join(", ")}). Push one feature branch and open a PR.`,
      });
    }
    if (targetsOtherRepository && !ctx.pushTargetResolved) ctx.repositoryUnknown = true;
    const localBranch = ctx.repositoryUnknown ? UNKNOWN_BRANCH : ctx.effectiveBranch;
    const branches = refspecs.length === 0 ? [localBranch] : refspecs.map((spec) => pushedBranch(spec, localBranch));
    for (const branch of branches) {
      if (branch === UNKNOWN_BRANCH) {
        findings.push({ decision: "ask", message: UNKNOWN_BRANCH_PUSH_MESSAGE });
      } else if (branch && policy.protectedBranches.includes(branch)) {
        findings.push({
          decision: "deny",
          message:
            `Pushing to protected branch "${branch}" is blocked. Push a feature branch and open a PR. ` +
            "For another repository run `git -C /abs/path push` as its own command.",
        });
      }
    }
  }
  return findings;
}

// Case-insensitive, like the filesystems rm runs on for most users.
function isAncestorOrSelf(ancestor, target) {
  const relative = path.relative(ancestor.toLowerCase(), target.toLowerCase());
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

// "dir/*", "dir/.*" and "*" delete what their directory holds, so they are
// judged as that directory.
function withoutTrailingGlob(target) {
  const segments = target.replace(/(.)\/$/, "$1").split("/");
  const last = segments.at(-1);
  if (!/[*?]/.test(last) || !/^[.*?]+$/.test(last)) return target;
  return segments.slice(0, -1).join("/") || (target.startsWith("/") ? "/" : ".");
}

const expandPwd = (value, ctx) => value.replace(/^\$(?:PWD|\{PWD\})(?=$|\/)/, ctx.cwd);

// After $HOME and $PWD are expanded, a target that still starts with "$" is an
// unknown variable or a command substitution ($(pwd) leaves "$" in the word).
const startsWithUnknownExpansion = (expanded) => expanded.startsWith("$");

function checkRm(words, ctx) {
  let recursive = false;
  let endOfOptions = false;
  const targets = [];
  for (const arg of words.slice(1)) {
    if (!endOfOptions && arg === "--") endOfOptions = true;
    else if (!endOfOptions && arg.startsWith("--")) recursive ||= isAbbreviationOf(arg, "--recursive", 3);
    else if (!endOfOptions && arg.startsWith("-") && arg.length > 1) recursive ||= /[rR]/.test(arg);
    else targets.push(arg);
  }
  if (!recursive) return [];
  const home = homedir();
  const realHome = ctx.realpath(home);
  const findings = [];
  for (const target of targets) {
    const expanded = expandHome(expandPwd(withoutTrailingGlob(target), ctx));
    if (startsWithUnknownExpansion(expanded)) {
      findings.push({
        decision: "ask",
        message:
          `rm -r "${target}" starts with a variable or command substitution; if it is empty or unset, rm deletes from the ` +
          "filesystem root. Use a literal path, or confirm with the human.",
      });
      continue;
    }
    const resolved = path.resolve(ctx.cwd, expanded);
    const real = ctx.realpath(resolved);
    const deletesTooMuch =
      resolved === path.parse(resolved).root ||
      isAncestorOrSelf(resolved, ctx.root) ||
      isAncestorOrSelf(resolved, home) ||
      isAncestorOrSelf(real, ctx.realRoot) ||
      isAncestorOrSelf(real, realHome);
    if (deletesTooMuch) {
      findings.push({
        decision: "deny",
        message: `rm -r "${target}" would delete the filesystem root, the home directory or the whole repo. Delete the specific paths you mean.`,
      });
    }
  }
  return findings;
}

// A word may hide a path behind "--option=" or "rev:" (git show HEAD:.env).
function pathForms(word) {
  const forms = [word];
  if (word.includes("=")) forms.push(word.slice(word.indexOf("=") + 1));
  if (word.includes(":")) forms.push(word.slice(word.indexOf(":") + 1));
  return forms;
}

// A word with an unquoted glob character (* ? [ or {a,b}) as a glob, with
// quoted and escaped characters escaped, else null. maskedWord marks those
// characters with "_".
function shellGlob(word, maskedWord) {
  if (maskedWord === undefined || maskedWord.length !== word.length) return null;
  let glob = "";
  let hasGlobCharacter = false;
  for (let k = 0; k < word.length; k++) {
    const isQuoted = maskedWord[k] !== word[k];
    if (!isQuoted && "*?[{".includes(word[k])) hasGlobCharacter = true;
    glob += isQuoted || word[k] === "\\" ? `\\${word[k]}` : word[k];
  }
  return hasGlobCharacter ? glob : null;
}

const TEXT_PRINTERS = new Set(["echo", "printf"]);
// git subcommands whose -m/--message value is text, not a path.
const GIT_MESSAGE_SUBCOMMANDS = new Set(["commit", "tag", "merge", "stash", "notes"]);
const ENV_FILE_OPTION = /^--env-file(?:-if-exists)?$/;
const ENV_FILE_OPTION_WITH_VALUE = /^--env-file(?:-if-exists)?=/;

function gitSubcommandIndex(words) {
  let i = 1;
  while (i < words.length && words[i].startsWith("-")) i += GIT_OPTIONS_WITH_VALUE.has(words[i]) ? 2 : 1;
  return i;
}

// Indices of the words that are data, not paths: the arguments of echo and
// printf (their redirect targets are still checked), git -m/--message text,
// and the operands of git rm --cached, which untracks files without reading them.
function dataWordIndices(words) {
  const data = new Set();
  const program = programName(words);
  if (TEXT_PRINTERS.has(program)) {
    for (let j = 1; j < words.length; j++) data.add(j);
    return data;
  }
  if (program !== "git") return data;
  const subcommandAt = gitSubcommandIndex(words);
  const subcommand = words[subcommandAt];
  const rest = words.slice(subcommandAt + 1);
  if (subcommand === "rm" && rest.includes("--cached")) {
    for (let j = subcommandAt + 1; j < words.length; j++) data.add(j);
  }
  if (!GIT_MESSAGE_SUBCOMMANDS.has(subcommand)) return data;
  for (let j = subcommandAt + 1; j < words.length; j++) {
    const word = words[j];
    if (word === "--") break;
    if (word === "--message") data.add(++j);
    else if (word.startsWith("--message=")) data.add(j);
    else if (/^-[^-]/.test(word)) {
      const { letters, valueInNextWord } = shortCluster(word, "mFcCt");
      if (letters.at(-1) === "m") data.add(valueInNextWord ? ++j : j);
      else if (valueInNextWord) j++;
    }
  }
  return data;
}

// Env files a program loads itself (--env-file x, --env-file=x, dotenv -e x),
// as { index, file }: the agent does not read their content.
function envFileArguments(words) {
  const envFiles = [];
  const program = programName(words);
  for (let j = 1; j < words.length; j++) {
    const word = words[j];
    if (ENV_FILE_OPTION.test(word) || (program === "dotenv" && word === "-e")) {
      if (j + 1 < words.length) envFiles.push({ index: j + 1, file: words[j + 1] });
      j++;
    } else if (ENV_FILE_OPTION_WITH_VALUE.test(word)) {
      envFiles.push({ index: j, file: word.slice(word.indexOf("=") + 1) });
    }
  }
  return envFiles;
}

const envFileMessage = (p) =>
  `"${p}" matches sensitivePaths in ${POLICY_FILE}, and the command has a program load it (--env-file, dotenv -e). ` +
  "Loading a secrets file for the program keeps its values out of the agent's context only if the program never prints " +
  "them: confirm with the human.";

// Commands that delete or move their operands. For rsync only --delete
// (destination) and --remove-source-files (sources) delete.
const REMOVERS = new Set(["rm", "unlink", "rmdir", "shred"]);
const MV_OPTIONS_WITH_VALUE = new Set(["-t", "--target-directory", "-S", "--suffix"]);

function removedOperands(program, words) {
  const operands = [];
  let targetDirectoryGiven = false;
  let endOfOptions = false;
  for (let j = 1; j < words.length; j++) {
    const word = words[j];
    if (!endOfOptions && word === "--") endOfOptions = true;
    else if (!endOfOptions && word.startsWith("-") && word.length > 1) {
      if (program === "mv" && /^(?:-t|--target-directory)(?:=|$)/.test(word)) targetDirectoryGiven = true;
      if (program === "mv" && MV_OPTIONS_WITH_VALUE.has(word)) j++;
    } else operands.push(word);
  }
  if (REMOVERS.has(program)) return operands;
  if (program === "mv") return targetDirectoryGiven ? operands : operands.slice(0, -1);
  if (program !== "rsync") return [];
  const removed = [];
  if (words.some((w) => w.startsWith("--remove-source-files"))) removed.push(...operands.slice(0, -1));
  if (words.some((w) => w.startsWith("--delete"))) removed.push(...operands.slice(-1));
  return removed;
}

// The literal directory part of each selfProtected entry, lowercased:
// ".git/hooks/" → ".git/hooks", "config/*.yml" → "config/". A name without
// "/" matches at any depth and names no directory, so it is skipped.
function guardedPathPrefixes(selfProtected) {
  const prefixes = [];
  for (const entry of selfProtected) {
    if (entry.startsWith("!")) continue;
    const body = entry.replace(/^\//, "").replace(/\/$/, "").toLowerCase();
    const globAt = body.search(/[*?[]/);
    const literal = globAt === -1 ? body : body.slice(0, body.lastIndexOf("/", globAt) + 1);
    if (literal.includes("/")) prefixes.push(literal);
  }
  return prefixes;
}

const guardedDirectoryMessage = (p) =>
  `Deleting or moving "${p}" also removes guardrail files under it (selfProtected in ${POLICY_FILE}). ` +
  "Remove only the paths you mean, or confirm with the human.";

function containsGuardedFiles(target, policy, ctx) {
  ctx.guardedPathPrefixes ??= guardedPathPrefixes(policy.selfProtected);
  return policyPathCandidates(withoutTrailingGlob(target), ctx).some((candidate) => {
    const directory = `${candidate.toLowerCase().replace(/\/+$/, "")}/`;
    return ctx.guardedPathPrefixes.some((prefix) => prefix.startsWith(directory));
  });
}

// Arguments that look like paths are checked against sensitivePaths. A word
// counts as a path when it contains "/", starts with "." or names an existing
// file, so plain words such as "id_user" never match; a program run by path
// counts too. Data words (echo text, commit messages) are skipped, and an env
// file a program loads asks instead of denying. An unquoted glob word is
// judged by the files it matches when expandsGlobs is set and ctx.expandGlob
// lists them; otherwise (not expandable, or no match, so the program gets the
// pattern itself) by the names it may match (globTouchesSensitive). Arguments
// of commands that write (and redirect targets) are also checked against
// selfProtected, and deleting or moving a directory that holds selfProtected
// files asks.
function checkPathArguments(policy, words, maskedWords, redirects, ctx, expandsGlobs) {
  const findings = [];
  const program = words[0] ?? "";
  const programName = path.basename(program);
  const dataIndices = dataWordIndices(words);
  const envFiles = envFileArguments(words);
  const envFileIndices = new Set(envFiles.map(({ index }) => index));
  const isPathCandidate = (j) => !dataIndices.has(j) && !envFileIndices.has(j);
  const args = words
    .flatMap((word, j) => (j > 0 && isPathCandidate(j) ? pathForms(word) : []))
    .filter((w) => w && !w.startsWith("-"));
  const looksLikePath = (w) => w.includes("/") || w.startsWith(".") || ctx.pathExists(w);
  const accessed = [...(program.includes("/") ? [program] : []), ...args.filter(looksLikePath), ...redirects];
  for (const word of accessed) {
    if (touchesSensitive(word, policy, ctx)) findings.push({ decision: "deny", message: sensitiveMessage(word) });
  }
  for (let j = 1; j < words.length; j++) {
    const glob = isPathCandidate(j) ? shellGlob(words[j], maskedWords[j]) : null;
    if (!glob || words[j].startsWith("-")) continue;
    const matches = expandsGlobs ? ctx.expandGlob(glob, ctx.globBudget) : null;
    const sensitiveMatch = matches?.find((match) => touchesSensitive(match, policy, ctx));
    if (sensitiveMatch !== undefined) {
      findings.push({ decision: "deny", message: sensitiveMessage(path.relative(ctx.cwd, sensitiveMatch) || sensitiveMatch) });
    } else if (!matches?.length && globTouchesSensitive(glob, ".", policy, ctx)) {
      findings.push({ decision: "deny", message: sensitiveMessage(words[j]) });
    }
  }
  for (const { file } of envFiles) {
    if (touchesSensitive(file, policy, ctx)) findings.push({ decision: "ask", message: envFileMessage(file) });
  }
  const inPlaceEdit =
    (programName === "sed" || programName === "perl") && words.some((w) => /^-[A-Za-z]*i/.test(w) || w.startsWith("--in-place"));
  const written = MUTATORS.has(programName) || inPlaceEdit ? args : [];
  for (const word of [...written, ...redirects]) {
    if (policyPathCandidates(word, ctx).some((p) => matchesAny(p, policy.selfProtected))) {
      findings.push({ decision: "ask", message: selfProtectedMessage(word) });
    }
  }
  for (const target of removedOperands(programName, words)) {
    if (containsGuardedFiles(target, policy, ctx)) findings.push({ decision: "ask", message: guardedDirectoryMessage(target) });
  }
  return findings;
}

const RANK = { allow: 0, ask: 1, deny: 2 };

const ACTION_KINDS = ["command", "read", "write"];
const MALFORMED_ACTION_MESSAGE =
  'The guardrail check got a malformed tool call (it needs { kind: "command" | "read" | "write", value: "<string>" }), ' +
  "so the call is blocked. Retry with the command or path as a plain string, or ask the human.";

// User patterns run against the masked command and each simple command, so
// they must be linear-time regexes (no nested quantifiers such as (a+)+).
function compileProjectRules(deniedCommands) {
  return deniedCommands
    .filter((rule) => typeof rule === "object")
    .map((rule) => ({ pattern: new RegExp(rule.pattern), message: rule.message }));
}

// A malformed call (no string value, unknown kind) fails closed: deny.
export function evaluate(policy, action, context = {}) {
  const globIsValid = action?.glob === undefined || (action.kind === "read" && typeof action.glob === "string");
  if (typeof action?.value !== "string" || !ACTION_KINDS.includes(action.kind) || !globIsValid) {
    return { decision: "deny", message: MALFORMED_ACTION_MESSAGE };
  }
  policy = { ...policy, selfProtected: [...policy.selfProtected, ...PROTECTED_FLOOR] };
  const ctx = { root: process.cwd(), currentBranch: null, pathExists: () => false, expandGlob: () => null, ...context };
  ctx.cwd ??= ctx.root;
  ctx.realpath ??= realpathOfDeepestAncestor;
  ctx.realRoot = ctx.realpath(path.resolve(ctx.root));
  ctx.effectiveBranch = ctx.currentBranch;
  ctx.globBudget = { entriesRead: 0 };
  ctx.builtinRules = new Set(policy.deniedCommands.filter((rule) => typeof rule === "string"));
  ctx.projectRules = compileProjectRules(policy.deniedCommands);
  const findings = action.kind === "command" ? checkCommand(policy, action.value, ctx) : checkPath(policy, action, ctx);
  const decision = findings.reduce((worst, f) => (RANK[f.decision] > RANK[worst] ? f.decision : worst), "allow");
  const messages = [...new Set(findings.filter((f) => f.decision === decision).map((f) => f.message))];
  return { decision, message: messages.join("\n") };
}

// Static Read deny rules for .claude/settings.json, so sensitive reads stay
// blocked when hooks are off. A name pattern becomes **/name; an anchored
// pattern becomes /path, which Claude Code resolves from the project
// directory in project settings (./path would be relative to the cwd). Deny
// rules have no exceptions, so a pattern that a "!" entry re-includes is left
// to the hook.
export function claudeReadDenyRules(sensitivePaths) {
  const reincluded = sensitivePaths.filter((p) => p.startsWith("!")).map((p) => p.slice(1));
  return sensitivePaths
    .filter((p) => !p.startsWith("!") && !reincluded.some((literal) => matchesPattern(literal, p)))
    .map((p) => {
      const body = p.replace(/\/$/, "").replace(/^\//, "");
      const anchored = p.replace(/\/$/, "").includes("/");
      return `Read(${anchored ? "/" : "**/"}${body}${p.endsWith("/") ? "/**" : ""})`;
    });
}
