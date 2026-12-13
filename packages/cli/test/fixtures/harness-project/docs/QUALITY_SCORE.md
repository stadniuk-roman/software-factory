# Quality Scorecard

Per-domain quality assessment, updated when a domain changes meaningfully.
Purpose: make gaps visible so cleanup work targets the worst areas first.

Scores: `A` (solid) / `B` (usable, known gaps) / `C` (needs work) — with a one-line
justification. A score without a justification is noise.

Last-updated: 2026-12-03

| Domain | Tests | Docs | Architecture conformance | Notes |
|---|---|---|---|---|
| _example: billing_ | _B_ | _A_ | _A_ | _missing failure-path tests for refunds_ |

## Process

- Update the row for a domain when you finish significant work in it.
- Objective columns come from `node scripts/agent-metrics.mjs --by-domain`. A
  manual grade that differs from them needs a one-line justification in Notes.
- A `C` in any column should have a matching entry in
  [exec-plans/tech-debt-tracker.md](exec-plans/tech-debt-tracker.md).
