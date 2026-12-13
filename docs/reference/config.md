# Configuration files

All files are at the repository root and are JSON. `sf init` seeds the first two and `.sf-harness.json`; you own the
first two afterwards. Run `sf check docs` to validate `harness.guard.json` and `harness.review.json`: unknown keys and
wrong types are errors. `$comment` keys are ignored, so use them for notes.

## harness.guard.json

The policy of the agent guard (`sf hook pretool`), the git hooks and `sf check docs`. Without the file the built-in
defaults apply.

    {
      "version": 1,
      "sensitivePaths": ["config/prod.json"],
      "protectedBranches": ["release"],
      "deniedCommands": [
        "!ci-rerun",
        { "pattern": "^terraform apply", "message": "Applying infrastructure is a human step." }
      ],
      "selfProtected": ["!.cursorignore", "deploy/"]
    }

Keys (anything else is an error):

| Key | Type | Meaning |
|---|---|---|
| `version` | integer | `1` is the only format this sf reads. A higher number makes sf ignore the file and say it needs a newer sf. |
| `sensitivePaths` | string[] | Paths an agent may not read or edit: the call is denied. Default: `.env`, `.env.*` (except `.env.example`), `secrets/`, `*.pem`, `*.key`, `id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`. |
| `protectedBranches` | string[] | Branches an agent may not push to or delete. Default: `main`, `master`. |
| `deniedCommands` | (string or object)[] | Built-in rule ids, or your own rules (below). |
| `selfProtected` | string[] | Guardrail files: an agent edit asks the human first. Default: `.claude/` (except worktrees and plans), `harness.guard.json`, `harness.review.json`, `.sf-harness.json`, `.cursorignore`, `.git/hooks/`, `.git/config`, `.github/workflows/`, `node_modules/sf-harness/`, `node_modules/sf-harness-core/`, `node_modules/@stadniuk-roman/` (the pre-1.0.0 package path, until 2.0.0). |
| `acknowledged` | object | Maps a `"!"` entry of `selfProtected` to the reason a human gave for it, for example `{ "!.claude/": "Skills and agents stay editable (decided by the owner, 2026-12-01)." }`. It changes no guard decision; `sf check docs` stops warning about that entry, and warns about a reason whose entry is gone. A key without `!` or a blank reason is an error. When you approve an edit that adds a `!` entry, check whether it adds a reason in the same edit: the reason silences the warning. Since 1.1.0: an older sf reports it as an unknown key, so bump the pin first. |
| `$schema`, `$comment` | string | Ignored. |

### Extend and `!` semantics (version 1)

With `"version": 1` every list extends the built-in defaults: the effective list is the defaults followed by your
entries. An entry starting with `!` removes the default of that exact name. In `deniedCommands`, `"!<id>"` switches a
built-in rule off. In `sensitivePaths` and `selfProtected`, a `!pattern` that names no default is a re-include, and
the last matching pattern wins. In `protectedBranches` a `!` entry that names no default is an error. `[]` adds
nothing. `harness.guard.json`, `.claude/settings.json` and `.claude/settings.local.json` are always `selfProtected`;
`"!harness.guard.json"` is an error.

Without a `"version"` key the file is the legacy format: each key you set replaces its default (so `[]` disables that
rule) and `sf check docs` warns. Add `"version": 1` to move to the extending format.

The file `sf init` seeds repeats these defaults and adds `package.json`, the lockfile, `.npmrc`, `.yarnrc.yml`,
`.pnpmfile.cjs`, `pnpm-workspace.yaml`, `**/node_modules/sf-harness/`, `**/node_modules/sf-harness-core/` and
`node_modules/.pnpm/sf-harness*/`, because they decide which guard code runs.

### Path patterns

A subset of gitignore: `name` matches at any depth; a pattern with an inner `/` is anchored to the repo root; `dir/`
matches everything under `dir`; `*` and `?` match within one path segment; `**/` matches zero or more directories; `!`
re-includes; the last match wins; matching ignores case.

### Built-in rule ids

`force-push`, `push-protected-branch`, `no-verify`, `pipe-to-shell`, `rm-rf-root`, `approval-labels`, `ci-rerun`,
`guard-package`. An unknown id is an error. Ids are part of the format and never change.

### Custom rules

An object with a `pattern` (a JavaScript regular expression) and a `message`. It runs against every command the agent
issues, each simple command separately and with quoted text masked, so `^terraform apply` matches inside
`cd infra && terraform apply`. Rules run on every call: use linear-time patterns, with no nested quantifiers such as
`(a+)+`.

### What the guard decides

Each tool call is allowed, asked (Claude Code asks you) or denied (blocked, with the rule in the message). The guard
is a seatbelt, not a sandbox: it does not see commands built from variables, scripts a command runs, or tools other
than Bash, Read, Grep, Edit, MultiEdit, Write and NotebookEdit.

## harness.review.json

Risk tiers for `sf check risk`, `sf check intake` and `sf check gates`. They are read from the base branch, so a pull
request cannot change its own tier. Without the file, or for a missing key, the defaults apply.

| Key | Type | Meaning |
|---|---|---|
| `tiers.low`, `tiers.standard`, `tiers.high` | object | One per tier; other tier names are errors. |
| `tiers.<tier>.globs` | string[] | Paths of the tier (the guard's path patterns). `standard` takes no globs: it is every change no other tier claims. |
| `tiers.<tier>.gates` | string[] | Names of the checks the tier requires, listed in the job summary. Non-empty. |
| `tiers.<tier>.maxChangedLines` | integer | Diff budget checked by `sf check intake`. Positive. |
| `budgetExclude` | string[] | Paths that do not count towards the budget (lockfiles by default). |
| `verify.e2eScope` | string | The scope name of the `docs/TESTING.md` row that a local `sf verify` may skip. It may not be `Unit tests` or a static row (`Lint`, `Type check`, `Docs integrity`, `Architecture rules`, `Spec coverage`, `Spec lifecycle (warnings)`). |
| `verify.e2eUnaffected` | string[] | Regular expressions of paths that cannot affect that row. When a local run's diff against the base touches only these paths (and `docs/`, `.claude/`, `.github/` and root Markdown), the row is skipped and the run says so. No expression may match every path. Needs `e2eScope`. |

A change takes the highest tier among its files: `high` if any file matches the high globs, `low` only if every file
matches the low globs, otherwise `standard`. The default `high` globs name only the harness files
(`harness.guard.json`, `harness.review.json`, `.claude/`, `.github/workflows/`, `CODEOWNERS`): add your own sensitive
paths. Default budgets: low 800, standard 400, high 200 changed lines.

`sf verify --strict` (CI) and `--full` never skip the row, and nothing is skipped when the merge base is `HEAD`.

## harness.models.json

The model each agent role runs on ([ADR 0005](../decisions/0005-agent-model-policy.md)). `sf init` installs it with
the defaults and never overwrites it; the guard protects it (`selfProtected`), so an agent cannot change its own
policy without the human. Without the file, or for an invalid key, the defaults apply.

| Key | Type | Meaning |
|---|---|---|
| `version` | integer | Format version, `1`. |
| `roles.<role>` | string | `haiku`, `sonnet`, `opus`, `fable` or `inherit` (the parent's model; the spawn passes no model). Roles: `lead`, `builder`, `fixer`, `e2e`, `reviewer`, `advisor`, `spec-review`, `spec-review-cross`, `search`, `digest`, `mechanical-edit`; others are errors. |
| `agents.<subagent_type>` | string | A role for every spawn of that agent type, for example `"Explore": "search"`. Extends the defaults. |
| `budgets.<model>.perBranch` | integer | At most this many spawns of the model per branch (per session on a detached HEAD or outside git). Positive. |
| `teammates` | string | What happens to a spawn that starts an agent team (an `Agent` call with `name` and no `isolation`): `allow` (default), `ask` (the description carries `[team: <reason>]` and the human decides) or `deny` (spawn a background subagent instead). Agent teams themselves are on only when `.claude/settings.json` sets `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` ([ADR 0006](../decisions/0006-team-and-model-presets.md)). |

Defaults: `lead` inherit; `advisor` and `spec-review-cross` opus; every other role sonnet; `sf:reviewer` and
`sf:advisor` mapped to their roles; no budgets; `teammates` allow. Haiku is opt-in, and `sf init --models economy`
writes it for a new install:

    { "version": 1, "roles": { "search": "haiku", "digest": "haiku", "mechanical-edit": "haiku" }, "budgets": { "opus": { "perBranch": 4 } } }

How `sf hook pretool` judges an `Agent` call:

- The role is `agents[subagent_type]`, else a `[role: <role>]` marker in the description. A mapped type always takes
  its role: a job that needs another model is a `general-purpose` spawn with that job's marker. The prompt is not read: it
  may quote another marker. A marker that disagrees with the type, repeats, or names an unknown role blocks.
- Every call passes `model`. A call with a role passes exactly the role's alias (`opus[1m]` counts as `opus`);
  `best`, `default` and `opusplan` are accepted only for an `inherit` role. A call without a role passes `haiku`,
  `sonnet`, `opus` or `fable`, so a budget can count it. Every teammate (`name` given) also has a line
  `model: <alias>` in its prompt, because a teammate runs on the model its prompt names; a `model` passed with it must
  agree. `lead` is the main session and never a spawn's role.
- What this enforces: a spawn that claims a role runs on that role's model, and every spawn names a model except one
  whose role the human set to `inherit`, which runs on the parent's model and no budget counts. It cannot tell which
  role a job really is: a spawn without a marker may pick any alias. The skills always write the marker; the
  role-less path is for jobs outside them.
- A budgeted model's spawns are counted in `<git common dir>/sf/model-spawns.json` (`.git/sf/`, guard-protected).
  A spawn is counted when the hook lets it through or asks, even if the human or another hook then stops it. The count
  follows the branch name, so a re-created branch keeps it, a merged branch's count stays until the human deletes
  the file, and an agent that switches to a new branch or a detached HEAD starts a fresh count. Without a session id outside git, all sessions share one count. The budget is a cost brake, not a security
  boundary.
- An invalid file: the valid keys apply, and every spawn the policy would allow asks the human.

## .sf-harness.json

Written by `sf init` and read by `sf init --update`; do not edit it by hand.

| Key | Meaning |
|---|---|
| `sf` | The sf version that installed or last updated the harness. |
| `name`, `description`, `date` | The project's name and description, and the install date. |
| `runner` | The command prefix, only when set with `--runner` or when it differs from the lockfile. |
| `managed` | Files `sf init --update` may overwrite, each with the hash of the template it was written from. A file whose hash no longer matches counts as edited. |
| `orphaned` | Managed files that left the template, kept until you delete them. |

## arch.config.json

Optional; enables `sf check arch`, `sf check drift` and `sf metrics --by-domain`. `sf init` does not write it.

    {
      "layers": ["types", "config", "repo", "service", "runtime", "ui"],
      "domains": [{ "name": "billing", "path": "src/billing", "docs": ["docs/billing.md"] }],
      "shared": ["src/lib"],
      "aliases": { "@/": "src/" }
    }

| Key | Meaning |
|---|---|
| `domains` | `{ "name", "path" }` objects. `docs` (optional) lists extra docs that `check drift` accepts as updated. With no domain, no rule is enforced. |
| `layers` | Directory names inside a domain, lowest first. A file in layer N may import layers 0..N only. |
| `shared` | Paths importable from anywhere. |
| `aliases` | Import prefix to path map. Without it, the `paths` entries of `tsconfig.json` or `jsconfig.json` are used. |

Rules: within a domain, layers import downwards only; a domain never imports another domain's internals; an `index`
file at a domain root is its public entry point. Checked file types: `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`.
