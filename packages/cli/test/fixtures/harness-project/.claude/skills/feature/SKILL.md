---
name: feature
description: Build a user-facing feature from spec to a change ready for review. Use when the task adds or changes behavior a user can observe. Covers spec, plan, red/green implementation, verification and an independent checker pass.
last-reviewed: 2026-10-17
---

# Feature

1. **Spec.** Find the spec in `docs/product-specs/` (catalog: `docs/product-specs/index.md`). None exists: write one from `docs/product-specs/TEMPLATE.md` with numbered acceptance criteria (`AC-1`, `AC-2`) before any code. A criterion nobody can check is not a criterion.
2. **Plan.** At the threshold in `docs/PLANS.md`, create an exec plan in `docs/exec-plans/active/` whose `Spec:` header names the spec and the AC ids it delivers. Below it, a checklist in the PR description is enough.
3. **Red.** For each acceptance criterion write the test first, named `<spec>:AC-n` (`docs/TESTING.md`). Run it and see it fail for the right reason. A test that passes before the change proves nothing.
4. **Green.** Write the smallest change that passes. Respect the layer directions in `ARCHITECTURE.md`. A choice a future reader would reverse-engineer goes into the plan's decision log; load-bearing ones become records through the `decision` skill.
5. **Verify.** Run `node scripts/verify.mjs`. Fix what fails. Never skip a test, weaken an assertion or lower a threshold to get green.
6. **Checker pass.** Review the diff in a fresh context (new session or subagent) that did not write it, following `docs/prompts/review-agent.md`. The author does not approve their own work. A `high`-risk change also gets `docs/prompts/review-adversarial.md` and a human.
7. **Hand off.** Fill the PR template (Implements lists the AC ids). Append to the plan's progress log and rewrite its Hand-off section.

Stop and ask a human when: the spec is ambiguous or its criteria must change, the change touches a `high`-risk path (`harness.review.json`), or two attempts at the same failing check did not move it.
