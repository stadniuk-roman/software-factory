---
name: bugfix
description: Fix a defect with a failing test first. Use when the task is to repair behavior that is wrong, not to add behavior. Covers reproduction, root cause, regression test, minimal fix and a guard against recurrence.
last-reviewed: 2026-10-17
---

# Bugfix

1. **Reproduce.** Get the failure to happen on demand and note the exact input, state and output. If you cannot reproduce it, say so and stop; do not fix a guess.
2. **Failing test.** Write the smallest test that fails because of the bug, in the nearest test file. Run it and read the failure: it must fail for the reason in the bug report, not for a typo.
3. **Root cause.** Find why it fails before changing code. Fix the cause, not the symptom: a guard that hides the bad value is a second bug.
4. **Fix.** Make the smallest change that turns the test green. Touch nothing unrelated; a cleanup goes into its own change (`refactor` skill).
5. **Verify.** Run `node scripts/verify.mjs`. The new test stays in the PR; deleting or skipping it is a gate violation.
6. **Close the loop.** If the bug reached a user, a reviewer or CI before you, run the `lesson` skill: a row in `docs/RATCHET.md` with the strongest guard that would have caught it.

Stop and ask a human when the "bug" is how the spec says it should behave (the spec is wrong, not the code), or the fix needs an interface or data change (`docs/PLANS.md` threshold).
