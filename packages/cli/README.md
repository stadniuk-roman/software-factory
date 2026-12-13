# sf-harness: software factory

**An SDLC run by AI agents, from spec to merged pull request, with guardrails at every step.**

[![npm](https://img.shields.io/npm/v/sf-harness.svg)](https://www.npmjs.com/package/sf-harness)
[![license](https://img.shields.io/npm/l/sf-harness.svg)](https://github.com/stadniuk-roman/software-factory/blob/main/LICENSE)
[![node](https://img.shields.io/node/v/sf-harness.svg)](https://www.npmjs.com/package/sf-harness)

Coding agents such as Claude Code are fast, and they make the same mistakes again and again: they push to `main`, read
`.env`, skip hooks with `--no-verify`, delete the test that fails, lower the coverage threshold, open a 3,000-line pull
request with no description. Speed without a process means slop.

`sf` (software factory) turns your repo into a factory line for agent-written code. Each change goes through the same
stages a good team uses: spec, plan, test-first build, verification, independent review and a gated merge. Agents do
the work, and the harness makes sure no stage gets skipped:

    spec -> plan -> red/green build -> sf verify -> reviewer agent -> PR checks -> human merge
            (sf:feature, sf:bugfix, ...)              (guard on every tool call)

One dev dependency gives your repo:

- **A guard on every agent tool call.** A Claude Code `PreToolUse` hook allows, asks about or blocks each command and
  file edit by a policy you keep in the repo.
- **Checks that run in CI.** One GitHub Actions workflow verifies tests, docs, import rules, pull request descriptions,
  risk tier and lowered quality gates on every pull request.
- **An `AGENTS.md` map and docs tree** that tell agents where knowledge lives: scaffolded by `sf init`, filled with
  facts from your code by `/sf:harness`.
- **A Claude Code plugin** of task skills (feature, bugfix, refactor, migration and more) and an independent reviewer
  agent, so agents work test-first and get reviewed before hand-off.

## Quick start

    pnpm add -D -E sf-harness
    pnpm exec sf init --name my-app --description "What my app does"

Restart Claude Code in the repo, trust the folder, then run `/sf:harness` in it. Run `pnpm exec sf verify`, commit,
open a pull request: the `harness-check` workflow runs on it.

npm: `npm install -D -E sf-harness` then `npx --no-install sf init`. yarn: `yarn add -D -E sf-harness` then
`yarn sf init`. No registry token needed.

Check `pnpm exec sf --version` after installing. A package manager with a release-age policy (pnpm 12 was seen doing
this) can install an older `sf-harness` for about a day after a release; name the version to get the new one, for
example `pnpm add -D -E sf-harness@<version>`.

## What the guard blocks

Out of the box, before the agent runs it:

| The agent tries to | The guard |
|---|---|
| `git push origin main`, `git push --force` | blocks |
| `git push --force-with-lease` | asks you first |
| `git commit --no-verify` | blocks |
| `curl ... \| sh`, `rm -rf /` | blocks |
| apply an approval label or rerun CI to get past a check | blocks |
| read `.env`, `*.pem`, `secrets/` | blocks |
| edit `harness.guard.json`, `.claude/`, workflows, `package.json`, the lockfile, `.npmrc` | asks you first |
| change the `sf-harness` version that runs the guard | asks you first |

Every rule is in `harness.guard.json`, which you review like code. A blocked call says why and what to do instead.
Git hooks (`sf init --git-hooks`) apply the push and secret rules (protected branches, force push, secret scan, docs
check) to people and to agents other than Claude Code.

## What the checks catch

| Command | Does |
|---|---|
| `sf verify` | runs the commands table in `docs/TESTING.md`: tests, lint, type check, anything you list |
| `sf check gates` | lowered coverage thresholds, disabled lint rules, weakened workflows, removed test rows |
| `sf check intake` | a pull request with an empty description or over its size budget |
| `sf check risk` | prints the risk tier of the change (low, standard, high) and the gates it requires |
| `sf check docs` | dead links, a broken docs tree, invalid policy files |
| `sf check arch` | imports that break the rules in `arch.config.json` |
| `sf check drift` | structure that changed without its docs |
| `sf scan-secrets` | credentials in added lines |

`sf metrics` reports on commits, pull requests and CI runs over time.

Risk tiers are read from the base branch, so a pull request cannot reclassify itself. A deliberate gate change is
approved with a label that only maintainers apply.

## The plugin

`sf init` enables the `sf` plugin (or prints what to merge into an existing `.claude/settings.json`). The plugin ships
inside this package, so its version always matches the CLI:

| Skill | For |
|---|---|
| `/sf:feature` | spec, plan, red/green implementation, verification, review |
| `/sf:bugfix` | failing test first, root cause, minimal fix |
| `/sf:refactor` | structure changes with a green baseline, no behavior change |
| `/sf:migration` | schema, stored data or public interface changes, with rollback |
| `/sf:decision` | record an ADR |
| `/sf:lesson` | turn a mistake into a guard so it cannot recur |
| `/sf:pr-description` | write the pull request description the checks read |
| `/sf:harness` | install or refresh the harness, filled with facts from your repo |

Agents: `reviewer` reads every finished change cold; `advisor` gives a second opinion on high-risk code such as auth,
crypto, concurrency and migrations.

## Why sf-harness

- **The whole lifecycle, not just one hook.** Intake, build, test, review, risk tiers, merge gates and metrics share
  one tool and one policy.
- **Zero runtime dependencies.** Node built-ins only; small supply-chain surface for a tool that guards your repo.
- **Safe to rerun.** `sf init` never overwrites a file you own; `sf init --update` refreshes only what you did not edit.
- **Policy as code.** The guard and review rules are JSON files in your repo, changed by reviewed pull requests.
- **One pin.** CLI, guard and plugin share one version.

## Requirements and limits

- Node 22 or later; macOS, Linux or WSL. A Node project with an npm, pnpm or yarn lockfile.
- The agent guard is a Claude Code hook; other agents get the git hooks and CI checks.
- The workflow targets GitHub Actions; other CI can run `sf verify` directly.
- The guard is a seatbelt for common mistakes, not a sandbox against a hostile agent.

## Documentation

- [Full guide: install, upgrade, troubleshooting](https://github.com/stadniuk-roman/software-factory#readme)
- [Commands](https://github.com/stadniuk-roman/software-factory/blob/main/docs/reference/commands.md)
- [Configuration files](https://github.com/stadniuk-roman/software-factory/blob/main/docs/reference/config.md)
- [Plugin](https://github.com/stadniuk-roman/software-factory/blob/main/docs/reference/plugin.md)
- [Release notes](https://github.com/stadniuk-roman/software-factory/tree/main/docs/releases)

Exit codes: 0 ok or skipped, 1 findings, 2 usage or environment error. The hooks follow the Claude Code contract
instead: 2 blocks.

MIT licensed.
