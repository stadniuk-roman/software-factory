---
name: refactor
description: Change structure without changing behavior. Use when the task is cleanup, renaming, extraction or moving code. Covers a green baseline, behavior-preserving steps and justification of every test change.
last-reviewed: 2026-10-17
---

# Refactor

1. **Green baseline.** Run `node scripts/verify.mjs` before touching anything. Not green: stop and report; a refactor on a red baseline cannot be judged.
2. **Pin behavior.** If the code you will move has no test, write a characterization test first (assert what it does today, even if odd) and commit it separately.
3. **Small steps.** One kind of change per commit (rename, extract, move). Run the tests after each. Behavior stays identical, including error messages and output order.
4. **Tests are not edited to fit.** A test change is allowed only for a renamed or moved subject. Each changed assertion gets one line in the PR description saying why behavior did not change. A removed or weakened assertion is a gate finding.
5. **Respect the architecture.** Run `node scripts/check-arch.mjs`. A refactor that crosses a layer boundary is a design change: write a design doc or decision record first.
6. **Verify and review.** `node scripts/verify.mjs`, then a checker pass in a fresh context against `docs/prompts/review-agent.md`. Large diffs get split: the diff budget in `harness.review.json` applies.

Stop and ask a human when a behavior change turns out to be necessary: that is a feature or a bugfix, with its own spec or test.
