# software-factory — Agent Guide

The shared harness for agent-written product repos: the `sf` CLI (`packages/cli`) and the Claude Code
plugin `sf` (`plugin/`: task skills and the reviewer and advisor agents). Product repos install `sf-harness`
and enable the plugin. Adopters read the [README](README.md); this file is for contributors.

## Where knowledge lives

| Topic | Location |
|---|---|
| Design: parts and file ownership in product repos | [docs/design/software-factory.md](docs/design/software-factory.md) |
| Decision records (ADRs) | [docs/decisions/index.md](docs/decisions/index.md) |
| What sf is, install, upgrade, troubleshooting | [README.md](README.md) |
| Command, config and plugin reference | [docs/reference/commands.md](docs/reference/commands.md) |
| Contributing (people), security reports | [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) |
| Release steps (maintainers) | [docs/RELEASING.md](docs/RELEASING.md) |
| Release notes | [1.3.3](docs/releases/1.3.3.md), [1.3.2](docs/releases/1.3.2.md), [1.3.1](docs/releases/1.3.1.md), [1.3.0](docs/releases/1.3.0.md), [1.2.2](docs/releases/1.2.2.md), [1.2.1](docs/releases/1.2.1.md), [1.2.0](docs/releases/1.2.0.md), [1.1.0](docs/releases/1.1.0.md), [1.0.2](docs/releases/1.0.2.md), [1.0.1](docs/releases/1.0.1.md), [1.0.0](docs/releases/1.0.0.md) |
| History: BMAD stories and plans up to 1.0.0 (frozen) | [docs/archive/bmad/index.md](docs/archive/bmad/index.md) |
| Guardrail policy for agents in this repo | [harness.guard.json](harness.guard.json) |
| What `sf verify` runs (the commands table) | [docs/TESTING.md](docs/TESTING.md) |

## Operating rules

1. **The repo is the truth.** A change to status or content is a commit.
2. **Work from a written request.** A GitHub issue or the owner's brief. Say in the pull request's Implements section
   what it implements; the commit subject says what changed. The BMAD stories under `docs/archive/` are history: do
   not update them.
3. **Tests before commit.** `pnpm test` must pass. New behavior gets a test; nothing talks to a real network in tests.
4. **No product facts in shared code.** Anything product-specific comes from the product repo's own config and docs.
5. **Boring dependencies.** Node built-ins first; a dependency only when a small local utility cannot do the job
   (today none).
6. **Commits and pushes.** Commit on a branch; the guard blocks pushing `main`. No AI attribution lines in commits.

## Memory (NeuroCore)

Optional local memory, still in development. These rules apply only when the `recall`, `memorize` and `feedback` MCP
tools are available. The repo stays the truth: when a note disagrees with code or docs, the repo wins.

- Before starting a task or debugging, call `recall` with the topic.
- After solving a non-obvious problem or making a decision, call `memorize`: one fact per note, a clear title, tags and
  links to related note ids. A load-bearing decision still gets an ADR.
- After using a recalled note, call `feedback` (`helpful` or `unhelpful`).
- Never store secrets or credentials.

## Releasing

The versions of `packages/cli` and the plugin move together. Steps are in the README.

## The guard

`.claude/settings.json` runs `sf hook pretool` from this repo's own source on every tool call, with
[harness.guard.json](harness.guard.json): pushes to `main`, secrets and destructive commands are blocked, and edits to
the hook, the policy engine, the guard files, `package.json`, the lockfile and `.npmrc` ask the human first.
