## What

<!-- One or two sentences: what changes and why. -->

## Implements

<!-- Spec and acceptance criteria this PR delivers, e.g.
     docs/product-specs/checkout.md AC-1, AC-3 — or "none: <reason>". -->

## Verification

<!-- The harness-check CI job publishes the verify summary table in its job
     summary; do not paste it here. List only what you verified by hand:
     [manual] acceptance criteria, UI checks, migrations run locally. -->

## Risk tier

<!-- Copy the tier from the harness-check job summary (low / standard / high).
     Deleted or skipped tests, lowered coverage thresholds, weakened workflows
     and removed TESTING.md rows fail the Gate changes step at any tier;
     removed assertions and disabled lint rules fail on high and warn
     elsewhere. A deliberate gate change needs the gate-change-approved label
     (applied by a maintainer, never by the agent) and a line here:
     Gate change: <reason>
     A PR over the diff budget needs the large-pr-approved label, also applied
     by a maintainer. -->

## Harness checklist

- [ ] Decisions made here are recorded in `docs/` (or none were made)
- [ ] Exec plan linked and its progress log updated (or below the docs/PLANS.md threshold)
- [ ] New tech debt recorded in `docs/exec-plans/tech-debt-tracker.md` (or none introduced)
- [ ] New behavior has tests; bugfix has a regression test
- [ ] Each acceptance criterion listed under Implements has a test or a verification step
- [ ] Behavior that differs from the spec updated the spec in this PR
- [ ] Test diff reviewed: no deleted or skipped tests, no weakened assertions, no lowered thresholds
