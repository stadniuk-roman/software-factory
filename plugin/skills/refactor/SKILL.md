---
name: refactor
description: Change structure without changing behavior. Use when the task is cleanup, renaming, extraction or moving code. Covers a green baseline, behavior-preserving steps and justification of every test change.
last-reviewed: 2026-12-16
---

# Refactor

Needs the `sf` CLI and the `sf init` scaffold (`sf:harness` installs them). Run `sf` through the project's runner, as `AGENTS.md` writes it. If a file or command named here is missing, skip only what needs it and say so. Never skip review or verification this way: without a prompt file, still spawn the agent; without `sf`, run the project's own test, lint and type-check commands and report the change as not verified by `sf`; if there are none, stop.

Who builds: the lead delegates as the `feature` skill's "Spawning agents" says (at most about 20 lines of its own per plan step, or per PR without a plan). Renames and moves across many files go to `mechanical-edit`.

1. **Green baseline.** Run `sf verify` before touching anything. Not green: stop and report; a refactor on a red baseline cannot be judged.
2. **Pin behavior.** If the code you will move has no test, write a characterization test first (assert what it does today, even if odd) and commit it separately.
3. **Small steps.** Subtract before you add: delete dead code and needless indirection first. One kind of change per commit (rename, extract, move). Run the tests after each. Behavior stays identical, including error messages and output order.
4. **Tests are not edited to fit.** A test change is allowed only for a renamed or moved subject. Each changed assertion gets one line in the PR description saying why behavior did not change. A removed or weakened assertion is a gate finding.
5. **Respect the architecture.** Run `sf check arch`. A refactor that crosses a layer boundary is a design change: write a design doc or decision record first.
6. **Verify and review.** An `sf:reviewer` pass on the `reviewer` role's model (`harness.models.json`) in a fresh context against `docs/prompts/review-agent.md` (under a plan, after each step on its commit range), findings applied, then one full `sf verify` on the final tree; `docs/TESTING.md` (Verifying a change) says when a rerun is needed (without that section, rerun in full after any later fix). Never retry a failing test to get green. Large diffs get split: the diff budget in `harness.review.json` applies.
7. **Hand off.** Branch and pull request, never a commit to `main`; the `pr-description` skill fills the PR template. Open items that need no answer now (owner questions, tech debt, manual checks) go into the plan's Hand-off section and the tracker, and into the final report once, labelled "parked", not phrased as questions. Later short messages ("merged", "done", "completed?") get a short answer, without those items and without offering new work.

Stop and ask a human when a behavior change turns out to be necessary: that is a feature or a bugfix, with its own spec or test.
