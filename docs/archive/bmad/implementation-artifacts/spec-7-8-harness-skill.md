---
title: 'sf:harness skill'
type: 'feature'
created: '2026-12-03'
status: 'in-review'
route: 'dispatch'
review_loop_iteration: 0
---

## Intent

As a team installing the harness, I want the `/harness` skill (fill the scaffold with verified facts from the repo) in
the `sf` plugin, so that `sf init` is followed by real content, not placeholders. Source: Story 7.8; design:
[design](../../../design/software-factory.md).

## Tasks

Paths written `harness-starter/<path>` mean the baseline checkout at commit `816ff84` (design, Sources for the build).

1. Move `harness-starter/skills/harness/SKILL.md` to `plugin/skills/harness/SKILL.md`. Replace the "locate the starter"
   steps and `node "$STARTER/init.mjs"` with: check `@stadniuk-roman/sf` is installed (else print the install line),
   then `<run> sf init ...` (or `--migrate` when a harness-starter marker exists).
2. Keep the content-fill steps (AGENTS.md commands verified by running them, ARCHITECTURE.md from the real tree,
   `arch.config.json`, `docs/TESTING.md`, core beliefs, QUALITY_SCORE from `sf metrics --by-domain`, `sf maturity`),
   rewritten to `sf` commands.
3. Add the step to fill the TODOs `sf maturity` prints (metrics owner, cost budget, ownership rows) and to run
   `sf verify --strict` at the end.
4. `plugin.test.mjs` covers the new skill (commands known, no product words).

**Acceptance Criteria:**

- Given the plugin, when it loads, then `sf:harness` is listed with a description that triggers on "add harness" and "harness this project".
- Given the skill text, when every `sf <words>` in it is checked, then each maps to a known command.
- Given a repo with a harness-starter marker, when the skill's install step is read, then it runs `sf init --migrate`, not `sf init`.
- Given a small Node repo, when an agent runs `sf:harness`, then `sf verify --strict` passes at the end and `sf maturity` reaches S3 after the owner fills the printed TODOs. [manual]

## Tests

`packages/cli/test/plugin.test.mjs`, named `7-8-harness-skill:AC-n`; `packages/core/test/maturity.test.mjs` for the probes behind AC-4.

## Build notes

Decisions on gaps in this spec:

- `sf init --migrate` does not exist yet (Story 7.7), so the skill does not name it: on a harness-starter marker it
  stops and says this version cannot migrate. AC-3 holds only in its "not `sf init`" half. The AC-3 test demands the
  `--migrate` instruction as soon as `init.mjs` has the flag; the follow-up is a task in the 7.7 spec.
- The maturity probes still looked for copied scripts and skills (left open by 7.6), so AC-4's S3 was unreachable.
  They now check what `sf init` installs: workflow run lines (commented ones do not count), the guard hook and the
  enabled plugin in `.claude/settings.json`. The maturity tests run on an `sf init` result instead of the
  harness-starter fixture. An unmigrated harness-starter install therefore scores lower.
- The install line is only printed, for the user to run. It names npm and "the project's own package manager", since
  plugin files may name no other package manager command (7.5).
- An install with `.sf-harness.json` takes `sf init --update`.
- Added safety rules: protected files are never worked around, no approval labels, no `--force` or `maturity --write`
  without the user, commands that deploy or migrate are not run unasked, no commit.

After the independent review:

- Hook probes match a `"command":` value and workflow probes a `run:` line or block, also in the source-run form
  (`sf.mjs`), so a deny rule, a step name or a leading `echo` does not score. Limit: the probes do not parse the files,
  so a command that never executes (a disabled step, a dead shell branch, `true` before it) still scores.
- The skill names `--update --force`, and says what `--git-hooks` reruns and when the AI trailer is added.

Open:

- AC-3, the `--migrate` half: done in Story 7.7; the skill names the command.
- AC-4 (manual): no agent has run the skill on a Node repo. The tests only show that a fresh install reaches S3 once
  the metrics owner, cost budget and an ownership row are filled.
