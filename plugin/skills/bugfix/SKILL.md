---
name: bugfix
description: Fix a defect with a failing test first. Use when the task is to repair behavior that is wrong, not to add behavior. Covers reproduction, root cause, regression test, minimal fix, a review pass and a guard against recurrence.
last-reviewed: 2026-12-16
---

# Bugfix

Needs the `sf` CLI and the `sf init` scaffold (`sf:harness` installs them). Run `sf` through the project's runner, as `AGENTS.md` writes it. If a file or command named here is missing, skip only what needs it and say so. Never skip review or verification this way: without a prompt file, still spawn the agent; without `sf`, run the project's own test, lint and type-check commands and report the change as not verified by `sf`; if there are none, stop.

Who builds: the lead delegates as the `feature` skill's "Spawning agents" says (at most about 20 lines of its own per plan step, or per PR without a plan). Reproduction goes to `builder`, wide reads to `search`.

1. **Reproduce.** Get the failure to happen on demand and note the exact input, state and output. If you cannot reproduce it, say so and stop; do not fix a guess.
2. **Failing test.** Write the smallest test that fails because of the bug, in the nearest test file. Run it and read the failure: it must fail for the reason in the bug report, not for a typo.
3. **Root cause.** Find why it fails before changing code. Fix the cause, not the symptom: a guard that hides the bad value is a second bug.
4. **Fix.** Make the smallest change that turns the test green. Touch nothing unrelated; a cleanup goes into its own change (`refactor` skill).
5. **Mutate.** For each lock, constraint, rounding or rule you touched, break it by hand (remove the lock, flip the comparison, remove the check), run the tests and see one fail. A surviving mutant is equivalent (say why) or a weak test: strengthen the test, not the code. `docs/TESTING.md` names the mutation tool, if the project has one.
6. **Review pass.** Spawn the `sf:reviewer` subagent, on the `reviewer` role's model (`harness.models.json`; spawning rules in the `feature` skill), to review the fix in a fresh context, following `docs/prompts/review-agent.md`; under a plan, after each step on its commit range. A fix in code where a mistake is silent or costly (authentication, tokens, passwords, cryptography, concurrency, migrations) or on a `high`-risk path (`harness.review.json`) also gets one `sf:advisor` pass before the PR.
7. **Verify.** Run affected tests while working, then one full `sf verify` on the final tree, after the review findings are applied; `docs/TESTING.md` (Verifying a change) says when a rerun is needed (without that section, rerun in full after any later fix). Never retry a failing test to get green. The new test stays in the PR; deleting or skipping it is a gate violation.
8. **Close the loop.** If the bug reached a user, a reviewer or CI before you, run the `lesson` skill: a row in `docs/RATCHET.md` with the strongest guard that would have caught it.
9. **Hand off.** Branch and pull request, never a commit to `main`; the `pr-description` skill fills the PR template. Open items that need no answer now (owner questions, tech debt, manual checks) go into the plan's Hand-off section and the tracker, and into the final report once, labelled "parked", not phrased as questions. Later short messages ("merged", "done", "completed?") get a short answer, without those items and without offering new work.

Stop and ask a human when two attempts at the same failing check did not move it. Before you escalate, write the premise both attempts share in one sentence, in the plan or the escalation, and drop that premise rather than trying a third fix on it. Also stop when the "bug" is how the spec says it should behave (the spec is wrong, not the code), or the fix needs an interface or data change.
