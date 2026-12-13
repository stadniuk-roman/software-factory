# Test App — Agent Guide

Fixture project

This file is a map, not an encyclopedia. It stays within 120 lines (CI-enforced).
Follow the pointers below instead of loading everything upfront.

## Where knowledge lives

| Topic | Location |
|---|---|
| Architecture: domains, layers, dependency rules | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Golden principles (non-negotiable) | [docs/design-docs/core-beliefs.md](docs/design-docs/core-beliefs.md) |
| Design docs catalog | [docs/design-docs/index.md](docs/design-docs/index.md) |
| Decision records (ADRs): why load-bearing choices were made | [docs/decisions/index.md](docs/decisions/index.md) |
| Product specs catalog | [docs/product-specs/index.md](docs/product-specs/index.md) |
| Planning rules: when a plan is required | [docs/PLANS.md](docs/PLANS.md) |
| Active execution plans | [docs/exec-plans/active/](docs/exec-plans/active/) |
| Known tech debt | [docs/exec-plans/tech-debt-tracker.md](docs/exec-plans/tech-debt-tracker.md) |
| Quality scorecard per domain | [docs/QUALITY_SCORE.md](docs/QUALITY_SCORE.md) |
| Testing strategy and commands | [docs/TESTING.md](docs/TESTING.md) |
| Security constraints | [docs/SECURITY.md](docs/SECURITY.md) |
| Dependency references (llms.txt) | [docs/references/README.md](docs/references/README.md) |
| Generated docs (schemas, etc.) | [docs/generated/README.md](docs/generated/README.md) |
| Prompts for background agents | [docs/prompts/README.md](docs/prompts/README.md) |
| Ratchet: failures turned into guards | [docs/RATCHET.md](docs/RATCHET.md) |
| Autonomy tiers, halt conditions, agent governance | [docs/AUTONOMY.md](docs/AUTONOMY.md) |
| Ownership: who answers for load-bearing systems | [docs/OWNERSHIP.md](docs/OWNERSHIP.md) |
| Onboarding: the agentic workflow ramp | [docs/ONBOARDING.md](docs/ONBOARDING.md) |
| Maturity: stage per dimension and what closes the next one | [docs/MATURITY.md](docs/MATURITY.md) |
| Metrics readout, cost budget and audit trail | [docs/METRICS.md](docs/METRICS.md) |
| Incidents: what broke and whether AI was involved | [docs/incidents/index.md](docs/incidents/index.md) |
| Evals: cases that test prompts and skills | [evals/README.md](evals/README.md) |
| Task skills: feature, bugfix, refactor, migration, decision, lesson | [.claude/skills/](.claude/skills/) |
<!-- PRESET_DOCS -->

## Operating rules

1. **Knowledge lives in the repo or it does not exist.** Decisions made in chat,
   review comments, or discussion must land in `docs/` before the task is done.
2. **Plan first for non-trivial work.** See [docs/PLANS.md](docs/PLANS.md) for the
   threshold. Complex work gets an exec plan in `docs/exec-plans/active/` with a
   progress log; move it to `completed/` when done. User-facing behavior starts
   from a spec in `docs/product-specs/` with numbered acceptance criteria.
3. **Verify before opening a PR.** Run `node scripts/verify.mjs` — it executes
   the commands table from [docs/TESTING.md](docs/TESTING.md). CI runs the same
   table on every PR and is the record; do not paste results into the PR.
4. **Update the map when you add knowledge.** New doc → link it from the relevant
   index (or this file). The docs checker fails on orphaned docs.
5. **Respect the architecture.** Dependency directions in
   [ARCHITECTURE.md](ARCHITECTURE.md) are invariants, not suggestions.
6. **Record tech debt instead of silently working around it.** Add an entry to
   the tech debt tracker with enough context for a future agent to fix it.
7. **Turn failures into guards.** After a revert, a review finding or a broken
   build, run the `lesson` skill: the strongest enforceable guard plus a row in
   [docs/RATCHET.md](docs/RATCHET.md).

## What you must NOT do

- Do not hand-edit files under `docs/generated/` — regenerate them instead
  (each file's header names the command).
- Do not grow this file with content that belongs in `docs/`. Add a pointer.
- Do not delete or rewrite an active exec plan created by someone else without
  being asked; append to its decision log instead.
- Do not add dependencies for problems a small local utility solves. See
  core-beliefs.md ("boring dependencies").

## Project commands

<!-- Fill in after init: build and run, one line each. Test, lint, type-check
     and the harness checkers live only in docs/TESTING.md (check-docs warns
     on copies here). -->

| Action | Command |
|---|---|
| Build | _fill in_ |
| Run locally | _fill in_ |
| Run full verification (before every PR) | `node scripts/verify.mjs` |
| Warn on docs drift vs main | `node scripts/check-drift.mjs` |
| Compute quality metrics | `node scripts/agent-metrics.mjs --by-domain` |

Verification commands: [docs/TESTING.md](docs/TESTING.md).
