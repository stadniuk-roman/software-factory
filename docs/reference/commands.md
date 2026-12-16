# Command reference

Run `sf` through your package runner: `pnpm exec sf`, `npx --no-install sf` or `yarn sf`. `sf --help` lists the
commands, `sf <command> --help` shows one command's usage, `sf check` with no subcommand lists them and exits 2 and
`sf --version` prints the version. An unknown command, flag or extra argument exits 2.

The reference below was checked against `sf --help` and `sf <command> --help` of the same version.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | OK, or deliberately skipped (for example `sf check intake` outside a pull request) |
| 1 | Findings: the check ran and found a problem |
| 2 | Usage or environment error: a bad flag, a missing `docs/TESTING.md`, a base that cannot be diffed, not a git repository |

The `hook` commands follow the Claude Code contract instead: 0 allows, 2 blocks (the message goes to stderr and
to the agent). `sf hook session` and `sf hook prompt` never block.

## Commands

### `sf verify`

    sf verify [--strict] [--summary-file <path>] [--skip <scope>]... [--force] [--keep-going] [--full] [--base <git ref>]

Runs every command in backticks in the commands table of `docs/TESTING.md` (the table whose second column header is
`Command`), prints a pass/fail summary and exits 1 if a row fails. On a terminal the Result column is colored and the
last line gets a ✔ or ✖, with the failed rows named; `NO_COLOR`, `TERM=dumb`, piped output and `--summary-file` stay
plain.

- `--strict`: a row whose command is not in backticks fails the run (CI uses this). Without it such rows are reported
  as not configured.
- `--summary-file <path>`: also append the summary table to the file (CI passes `$GITHUB_STEP_SUMMARY`).
- `--skip <scope>`: leave out the row with that scope; repeatable. An unknown scope exits 2. A run with `--skip` does
  not read or write the verify stamp.
- `--force`: run even when the stamp says this exact tree already passed.
- `--keep-going`: run the unit-test and other later rows even when a static row (lint, type check, docs, architecture)
  failed. Without it they are not started.
- `--full`: do not skip the end-to-end row (see `verify.e2eScope` in [config](config.md)).
- `--base <git ref>`: the branch the work started from (default `origin/main`). A ref with no merge base exits 2.

Static rows (`Lint`, `Type check`, `Docs integrity`, `Architecture rules`, `Spec coverage`, `Spec lifecycle (warnings)`) run in parallel; the others run one after another. After an all-green run the tree is stamped under
`.git/`, and a second run on the same tree and Node major version exits at once.

### `sf init`

    sf init [dir] [--name <name>] [--description <text>] [--update] [--force] [--git-hooks] [--runner <prefix>]
            [--models <preset>] [--teams <mode>]

Installs the harness into `dir` (default: the current directory).

On a terminal, a first install without `--name` and `--description` is guided, and so is `--update`:
1. A first install asks its questions. Models and agent teams are menus (`↑` `↓` or `j` `k` to move, `enter` to
   choose, `esc` or `ctrl+c` to cancel).
2. A dry run lists what the real run will do: files added, managed files updated or removed, edited files kept, the
   runner. Then it asks `Install?` or `Update?`. The answer No, or a cancel, writes nothing.
3. It ends with a short colored summary. After a first install, press `c` to copy the install command to the clipboard
   (OSC 52, which also works over SSH in most terminals).

`NO_COLOR` or `TERM=dumb` turns the colors off. Scripted runs and piped output print plain text, as before.

- `--name`, `--description`: project name and one-line description. On a terminal, `sf init` asks for them when they
  are missing; without a terminal, pass both or fill the `{{PROJECT_NAME}}` and `{{PROJECT_DESCRIPTION}}` placeholders
  in `AGENTS.md` yourself. A repo that already has `.sf-harness.json` keeps its recorded values.
- `--models default|economy`: the model policy written to a new `harness.models.json`. `economy` puts `search`,
  `digest` and `mechanical-edit` on haiku, maps the built-in `Explore` agent to `search`, and allows at most 3 opus
  spawns per branch.
- `--teams ask|off|on`: `ask` (default on a first install) adds `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` to a new
  `.claude/settings.json` and sets `teammates` to `ask`; `on` does the same with `allow`; `off` leaves agent teams off.
  An `--update` or a re-run on an installed repo reads the mode back from the kept `.claude/settings.json` and `harness.models.json` (`off` when the variable is absent), so it changes nothing unless you pass the flag
  ([ADR 0006](../decisions/0006-team-and-model-presets.md), [ADR 0007](../decisions/0007-teams-ask-by-default.md)). On a terminal, a first install asks for both. Neither flag
  rewrites a file the repo already has: `sf init` prints what to change in it.
- `--update`: refresh the managed workflow where it still matches the template, add missing files, remove unedited
  managed files that left the template (an edited one is kept and reported), and list template changes to files you own as notes.
  It also prints the format version 1 file that matches a legacy `harness.guard.json` (no `"version"`), for you to
  review and write, and lists docs that name a removed command or a missing workflow.
- `--force`: with `--update`, replace an edited managed file after saving a `.bak`.
- `--git-hooks`: also install `pre-commit`, `commit-msg` and `pre-push` hooks that call `sf git-hooks`.
- `--runner <prefix>`: the command prefix for scripts, such as `pnpm exec`. It is detected from the lockfile
  (`pnpm exec`, `yarn`, `npx --no-install`) and recorded in `.sf-harness.json`.

A file you own is never overwritten. The managed workflow is not added when another workflow in
`.github/workflows/` has the same `name:`; `sf init` reports it instead. Exit codes: 0 done, 1 a file under `.claude/` or `.github/` was not written (a
symlink in the way), 2 refused (a bad `--runner`, a target that is not a directory, a harness-starter 3.x install).

### `sf check docs`

    sf check docs

Checks the docs tree. Errors (exit 1): `AGENTS.md` over 120 lines, dead relative markdown links, markdown under `docs/`
that `AGENTS.md` or an `index.md` does not link (orphans), an invalid `harness.guard.json` or `harness.review.json`
(unknown keys, wrong types), and `docs/RATCHET.md` rows that link no guard. Other findings are warnings (exit 0), such
as decision records that do not follow `NNNN-title.md`, skill files missing front matter, or code in a doc that names
an sf command removed in 1.0.0 or a `.github/workflows/` file that does not exist. It reads Markdown at the root and
under `docs/` and `evals/`, but not release notes, changelogs, decision records, `archive/` folders or finished plans.

### `sf check arch`

    sf check arch

Checks the import rules of `arch.config.json` (see [config](config.md)). Exits 0 with a note when the file is absent or
lists no domain (rules are then not enforced), 1 on violations, 2 when the file does not parse.

### `sf check gates`

    sf check gates [--base <git ref>] [--event <path>]

Finds changes that make a check easier to pass instead of meeting it: deleted or skipped tests, removed assertions,
lowered coverage thresholds, disabled lint rules, weakened workflows, removed `docs/TESTING.md` rows. Mechanical rules
fail at every tier; heuristic ones fail on a `high` change and warn elsewhere. A deliberate change is approved by the
`gate-change-approved` label plus a `Gate change: <reason>` line in the pull request body. `--base` defaults to
`origin/$GITHUB_BASE_REF` in a pull request, else `origin/main`; `--event` to `$GITHUB_EVENT_PATH`. Exits 2 when the
base cannot be diffed.

### `sf check intake`

    sf check intake [--base <git ref>] [--event <path>]

For a pull request: fails (1) when the `What` or `Implements` section of the description is missing or only holds
template comments, or when the diff is over the line budget of its risk tier (the `large-pr-approved` label allows
it). Outside a pull request event it is skipped (0). Same `--base` and `--event` defaults as `check gates`.

### `sf check risk`

    sf check risk [--base <git ref>] [--summary-file <path>]

Prints the risk tier of the branch (`low`, `standard`, `high`) with the gates it requires and its diff budget, and
appends the same to `--summary-file`. The tiers are read from `harness.review.json` on the base branch, so a pull
request cannot reclassify itself. Never fails on the tier; warns when a high-tier file has no row in
`docs/OWNERSHIP.md`. Exits 2 when the base cannot be diffed.

### `sf check drift`

    sf check drift [--base <git ref>]

Warns (never fails) when a domain in `arch.config.json` gains, loses or renames files without a change to
`ARCHITECTURE.md` or the domain's own `docs`, or when `arch.config.json` changes without `ARCHITECTURE.md`. Exits 2 when
the base cannot be diffed.

### `sf check specs`

    sf check specs [--lifecycle]

Reads `docs/product-specs/`. For each spec with `Status: done`, every acceptance criterion (a list item starting with
its id, such as `- AC-2: ...`) must be named by a test file as `<spec>:<id>`, for example `checkout:AC-2`; criteria
marked `[manual]` or `[retired]` are exempt. Exits 1 on a gap. `--lifecycle` instead prints warnings only (always
exit 0): specs without numbered criteria, unknown statuses, a done spec without a `Shipped:` date, active plans without
a `Spec:` header.

### `sf scan-secrets`

    sf scan-secrets --staged | --diff <base>

Blocks credentials in added lines: `--staged` checks the index (the pre-commit hook), `--diff <base>` checks
`<base>...HEAD` (CI on pull requests). It lists `file:line` and the kind of secret, never the value. A line containing
`harness:allow-secret` is skipped. Exits 1 on a finding, 2 on a usage or git error.

### `sf metrics`

    sf metrics [--days <n>] [--by-domain] [--json] [--no-gh]

A read-only report on commits, pull requests and CI runs. A commit counts as AI-attributed when it has an
`AI-Assisted:` trailer or a `Co-authored-by:` naming a known AI tool. `--days` is a whole number of days, 1 or more.
`--by-domain` slices by the domains of `arch.config.json`. `--json` prints JSON. `--no-gh` skips pull request and CI
figures; without it those need `gh` logged in and are left out with a note when it is not.

### `sf git-hooks`

    sf git-hooks pre-commit | commit-msg <file> | pre-push <remote> <url>

Run by the git hooks that `sf init --git-hooks` installs; you do not call it yourself.

- `pre-commit`: `sf scan-secrets --staged`, then `sf check docs`.
- `commit-msg`: fails (1) on an `AI-Assisted:` trailer with no tool name; when `SF_AI_TOOL` is set and the message has
  no such trailer, appends `AI-Assisted: <tool>`.
- `pre-push`: blocks pushes to, or deletions of, `protectedBranches` and pushes that rewrite remote history, per
  `harness.guard.json` (a human can bypass with `git push --no-verify`).

### `sf models`

    sf models [check] [--role <role>]

Prints the agent model policy: the defaults merged with `harness.models.json`, with the source of each value
(`default` or `harness.models.json`), the agent types mapped to roles and the spawn budgets. `--role <role>` prints
only that role's model alias, for scripts and skills; an unknown role exits 2. `check` validates the file: unknown
keys, roles and models exit 1. `sf check docs` reports the same problems. See the
[config reference](config.md#harnessmodelsjson) and [ADR 0005](../decisions/0005-agent-model-policy.md).

### `sf hook pretool`

The Claude Code `PreToolUse` guard. It reads the tool call from stdin and evaluates it against `harness.guard.json`:
allow (exit 0), ask the human (exit 0 with a prompt), or block (exit 2). It also blocks when it cannot read its input.
An `Agent` call (or `Task`, its old name) is judged against `harness.models.json` instead: a spawn that passes no
model, passes another model than its role's, or goes past a budget is blocked with the role, the expected model and
the config path. Wired in `.claude/settings.json` by `sf init` (the matcher must include `Agent`); see the
[config reference](config.md#harnessguardjson).

### `sf hook stop`

The Claude Code `Stop` hook. When the agent tries to finish and the working tree has uncommitted changes to
`AGENTS.md`, `ARCHITECTURE.md` or `docs/`, it runs `sf check docs` and blocks (exit 2) on errors, handing the report
back to the agent. It lets the stop through when the agent is already continuing because of this hook.

### `sf hook session`

The Claude Code `SessionStart` hook. It adds the resolved model policy (the role table, the spawn rules and the
budgets) to the agent's context, so spawns name the right model without a Bash call each. It also says that the lead delegates build
work ([ADR 0008](../decisions/0008-lead-delegates-build-work.md)). When the session's model
belongs to another family than the `lead` role (not `inherit`), it adds a warning for the agent to pass on: no hook
can enforce the main session's model. It always exits 0.

### `sf hook prompt`

The Claude Code `UserPromptSubmit` hook. When the human's message is a bare status word or phrase ("merged", "done",
"ok", "thanks", "plan completed?", "step 20 completed?"), it adds a one-line reminder to the agent's context: when the
message closes a finished task, answer briefly, do not restate parked items, do not offer or start new work; when the
agent's last reply asked a question or reached a gate, the message answers only that. A message that asks for
anything more gets nothing. The word list is built in. It always exits 0.

## Environment variables

| Variable | Used by | Effect |
|---|---|---|
| `SF_AI_TOOL` | `sf git-hooks commit-msg` | Name of the AI tool; added as an `AI-Assisted:` trailer when the commit message has none. `HARNESS_AI_TOOL`, the name before 1.0.0, still works. |
| `GITHUB_BASE_REF` | `check gates`, `check intake`, `check risk`, `check drift` | Default base is `origin/$GITHUB_BASE_REF` (else `origin/main`). Set by GitHub Actions on pull requests. |
| `GITHUB_EVENT_PATH` | `check gates`, `check intake` | Default pull request event payload. |
| `GITHUB_ACTIONS` | `check gates`, `check drift` | When set, findings are also printed as GitHub annotations. |
| `CLAUDE_PROJECT_DIR` | `hook pretool`, `hook stop`, `hook session` | The project root, set by Claude Code; falls back to the hook's `cwd`. |
| `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`, `CLAUDE_CODE_SUBAGENT_MODEL` | `hook pretool` | Claude Code's own variables. When FORCE is set and the forced model differs from a spawn's role, the spawn is blocked and the agent asks the human to unset it. sf reads no override of its own. |
