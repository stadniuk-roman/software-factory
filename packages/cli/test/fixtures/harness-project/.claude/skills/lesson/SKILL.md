---
name: lesson
description: Turn an observed failure into a guard so it cannot recur (the ratchet). Use after a revert, a review finding, a broken build, an agent that lowered a bar or any mistake that cost time. Picks the strongest enforceable guard and records it in docs/RATCHET.md.
last-reviewed: 2026-10-17
---

# Lesson

A lesson that lives only in chat is forgotten. Each failure ends as a guard plus a row in `docs/RATCHET.md`.

1. **State the failure.** One sentence: what happened and what it cost. Facts, not blame.
2. **Pick the strongest guard that can be enforced.** In this order, and take the first that works:
   1. a test or lint rule (fails the build);
   2. a hook (`scripts/claude-pretool-hook.mjs` policy in `harness.guard.json`, or a git hook);
   3. a check script (`scripts/check-*.mjs`, wired into `docs/TESTING.md` or CI);
   4. a rule in `AGENTS.md` or `docs/design-docs/core-beliefs.md`;
   5. prose in a doc (last resort: say why nothing stronger fits).
3. **Write the guard** in this change, with a test that shows it catches the failure (red/green: the guard must fail on the old behavior).
4. **Record it.** Add a row to the table in `docs/RATCHET.md`: date, failure observed, guard added (kind), a markdown link to the guard file or test, status `active`. `node scripts/check-docs.mjs` fails an active row with no link. Start the commit subject with `ratchet:` (for example `ratchet: reject unpinned actions`); the maturity check counts those commits.
5. **Retire, never delete.** A guard that no longer applies keeps its row with status `retired`.

Changes to hooks, `scripts/` and workflows are `high` risk (`harness.review.json`): they need a human reviewer, and the agent never grants itself a gate override.
