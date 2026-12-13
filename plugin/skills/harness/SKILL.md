---
name: harness
description: Install or update the agent-first harness (AGENTS.md map, docs/ knowledge tree, policies, guard, workflows) in the current project and fill it with facts verified in the repo. Use when the user says "add harness", "harness this project", "/sf:harness", or wants an agent-first docs structure set up.
last-reviewed: 2026-12-09
---

# Harness installation and content fill

Install the harness scaffold, then replace its placeholders with real content verified in the codebase.

`<run>` below is the project's package runner, chosen from the lockfile: `pnpm exec sf ...`, `npx --no-install sf ...`
(also with no lockfile) or `yarn sf ...`.

## Step 1: Check the package, then install

First check that `node_modules/sf-harness/package.json` exists. If it does not, print the install line and stop
until the user has run it: `npm install -D -E sf-harness` (or the same exact dev dependency with the project's own
package manager). It comes from the public npm registry and needs no token. A project that still depends on
`@stadniuk-roman/sf`, the name before 1.0.0, gets notes from `sf init --update` for package.json, `.npmrc` and
`.yarnrc.yml`: show them to the user, who makes those changes.

Then take the first case that matches:

- `.sf-harness.json` exists: run `<run> sf init --update`, report the updated, removed and locally edited files, then fill
  only the placeholders still open (Step 2).
- Otherwise: run `<run> sf init . --name "<real name>" --description "<one line taken from the code, not a guess>"`.

Read the whole output: kept files, merge notes and next steps drive what follows. If the installer refuses, report why
and stop; never delete or rename files to get past a refusal.

- A SECURITY notice comes first in your report: an edited workflow may be holding back sandboxing fixes.
- Existing files are never overwritten. Pass `--update --force` only with the user's go-ahead: it replaces edited managed files and keeps each old copy as `.bak`.
- Offer, and apply only with consent, each merge the output names: the "Merge by hand" and "differs" files; for an
  existing `.claude/settings.json` the hooks (the PreToolUse one with `"onFailure": "block"`), `permissions.deny` and
  plugin entries; for an existing `CLAUDE.md` moving its durable content into `docs/`.
- Existing files under `docs/` are skipped, not merged: list the collisions and ask how to reconcile them.

## Step 2: Fill the content

Explore the repo and replace template placeholders with truth. Write only what you verified in the code.

1. **AGENTS.md**: fill the name and description, and add build and run rows to the Project commands table from
   `package.json` scripts and the existing CI config. Run each command once before recording it; ask first when it would
   deploy, publish, migrate data or reach a production system, and leave an unconfirmed command marked as such. Test,
   lint and type-check commands go only in `docs/TESTING.md`. Keep the file within 120 lines.
2. **ARCHITECTURE.md**: fill the domains table from the real top-level tree and record only dependency rules the code
   follows; mark a wanted but unmet rule as "target, not yet enforced".
3. **arch.config.json**: create it with the real domain paths only if the code separates domains. Without the file
   `<run> sf check arch` is skipped.
4. **docs/TESTING.md**: fill the commands table with commands you ran and saw work; check the rows `sf init` filled
   from `package.json` script names the same way. It is the single list that
   `<run> sf verify` and CI run. Delete a row only when the project has no such check at all, and tell the user which;
   never delete or weaken a row because its command fails.
5. **docs/product-specs/**: offer to draft specs for the one to three core user-facing features from the template.
   Acceptance criteria describe only behavior verified in the code or its tests. Set `Status: draft`, add each to the
   index, and leave "Why" and "Success signal" as questions for the user.

## Policies and guard

These files are protected: the guard asks the user before an agent edits them. A denied edit is reported, never worked
around.

- `harness.guard.json`: ask which branches are protected and which commands must never run (production migrations,
  deploys). Propose additions; never remove an entry or add a `!` opt-out.
- `harness.review.json`: propose adding the project's sensitive paths to the `high` globs. Never narrow the `high`
  tier or raise a diff budget on your own.
- Offer `<run> sf init --git-hooks` when the project is not driven only by Claude Code or humans should get the same
  guards. It reruns the whole install and recreates template files the project deleted, so review `git status`
  afterwards. Its commit-msg hook adds the `AI-Assisted:` trailer only when the agent's environment sets
  `SF_AI_TOOL=<tool>`.
- Branch protection, Code Owners review, the `harness-check` required status, the `large-pr-approved` and
  `gate-change-approved` labels are the user's to set up. Never create or apply an approval label.
- `.github/CODEOWNERS`: owner names are the user's.

## Step 3: Fill the TODOs a human must decide

These are human decisions: ask the user, and write only the answers given.

- `docs/OWNERSHIP.md`: one row per load-bearing system with a real owner, covering every `high` tier path, the harness
  files included.

## Step 4: Verify and report

Run `<run> sf check docs`, then `<run> sf verify --strict`. Fix the cause of every failure; never skip a test, lower a
threshold or remove a check to get green. If a failure needs a decision or the environment, report it as open.

Summarize what was installed, what was filled from the code, the verify result and the TODOs still waiting for a human.
Do not commit, push or publish: leave the changes for review unless the user asks.
