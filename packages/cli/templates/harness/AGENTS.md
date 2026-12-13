# {{PROJECT_NAME}} — Agent Guide

{{PROJECT_DESCRIPTION}}

This file is a map, not an encyclopedia. It stays within 120 lines (CI-enforced).
Follow the pointers below instead of loading everything upfront.

## Where knowledge lives

| Topic | Location |
|---|---|
| Architecture: domains, layers, dependency rules | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Decision records (ADRs): why load-bearing choices were made | [docs/decisions/index.md](docs/decisions/index.md) |
| Product specs catalog | [docs/product-specs/index.md](docs/product-specs/index.md) |
| Testing strategy and commands | [docs/TESTING.md](docs/TESTING.md) |
| Security constraints | [docs/SECURITY.md](docs/SECURITY.md) |
| Review prompts for agents | [docs/prompts/README.md](docs/prompts/README.md) |
| Ratchet: failures turned into guards | [docs/RATCHET.md](docs/RATCHET.md) |
| Ownership: who answers for load-bearing systems | [docs/OWNERSHIP.md](docs/OWNERSHIP.md) |
| Task skills: feature, bugfix, refactor, migration, decision, lesson, pr-description, harness | the `sf` plugin (`sf:feature`, `sf:bugfix`, ...) |

## Operating rules

1. **Knowledge lives in the repo or it does not exist.** Decisions made in chat,
   review comments, or discussion must land in `docs/` before the task is done.
2. **Spec and plan first for non-trivial work.** User-facing behavior starts
   from a spec in `docs/product-specs/` with numbered acceptance criteria.
   Write the plan down before work that spans several steps or sessions.
3. **Verify before opening a PR.** Run `{{RUN}} sf verify` — it executes
   the commands table from [docs/TESTING.md](docs/TESTING.md). CI runs the same
   table on every PR and is the record; do not paste results into the PR.
4. **Update the map when you add knowledge.** New doc → link it from the relevant
   index (or this file). The docs checker fails on orphaned docs.
5. **Respect the architecture.** Dependency directions in
   [ARCHITECTURE.md](ARCHITECTURE.md) are invariants, not suggestions.
6. **Turn failures into guards.** After a revert, a review finding or a broken
   build, run the `sf:lesson` skill: the strongest enforceable guard plus a row in
   [docs/RATCHET.md](docs/RATCHET.md).
7. **Start from the matching skill.** New or changed behavior: `sf:feature`.
   Defect: `sf:bugfix`. Same behavior, new structure: `sf:refactor`. Schema, data,
   public interface or major dependency: `sf:migration`. Load-bearing choice:
   `sf:decision`. PR body: `sf:pr-description`. Updating the harness: `sf:harness`.
8. **When the task ends, report once.** Open items that need no answer now
   (owner questions, tech debt, manual checks) go into the plan's Hand-off
   section and the tracker, and into the final report once, labelled "parked",
   not phrased as questions. Later short messages ("merged", "done",
   "completed?") get a short answer, without those items and without offering
   new work. `{{RUN}} sf hook prompt` adds this reminder to a bare status word.

## What you must NOT do

- Do not grow this file with content that belongs in `docs/`. Add a pointer.
- Do not add dependencies for problems a small local utility solves.

## Project commands

<!-- Add the build and run commands to this table, one row each. Test, lint,
     type-check and the harness checkers live only in docs/TESTING.md
     (check-docs warns on copies here). -->

| Action | Command |
|---|---|
| Run full verification (before every PR) | `{{RUN}} sf verify` |
| Warn on docs drift vs main | `{{RUN}} sf check drift` |
| Compute quality metrics | `{{RUN}} sf metrics --by-domain` |

Verification commands: [docs/TESTING.md](docs/TESTING.md).
