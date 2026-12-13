# Maturity

How far this project's harness takes it on the agentic-engineering checklist
(62 items, nine dimensions, stages S1 to S4). The overall stage is the lowest
dimension stage. Run `node scripts/maturity.mjs --write` to refresh the report.

The probes check that the harness provides a file, a section or a setting. They
cannot see whether the team uses it, so read the stage as an upper bound and
check the habits in review.

<!-- maturity:begin -->
Run `node scripts/maturity.mjs --write` to fill this block.
<!-- maturity:end -->

## Manual ticks

Items no file can prove. Tick one when it is true across recent work, with the
evidence in a line below the box.

This file is protected in `harness.guard.json`: agents ask before editing it, and a human ticks the boxes.

- [ ] T5.5 Mutation testing or an equivalent guards the critical paths.
- [ ] T7.6 The team makes time for the engineer who can tell a safe refactor from one that shifts behavior users rely on.
- [ ] T8.6 Skills are shared across repositories (for example as a plugin).
- [ ] T9.8 The team can show the factory compounding: fewer repeat mistakes, stable quality as volume grows.
