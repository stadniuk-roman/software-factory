# Testing

How this project is verified. Agents run these commands before opening a PR.

## Commands

<!-- Fill in after init. Keep exact, copy-pasteable commands. -->

| Scope | Command |
|---|---|
| Unit tests | _fill in_ |
| Lint | _fill in_ |
| Type check | _fill in_ |
| Docs integrity | `node scripts/check-docs.mjs` |
| Architecture rules | `node scripts/check-arch.mjs` |
| Spec coverage | `node scripts/check-specs.mjs` |
| Spec lifecycle (warnings) | `node scripts/check-specs.mjs --lifecycle` |

## Rules

- New behavior ships with tests in the same PR.
- A bugfix starts with a failing test reproducing the bug.
- A test proving a spec's acceptance criterion names it as `<spec>:AC-n`
  (e.g. `checkout:AC-2`) in its title or a comment. Shipped specs fail
  `scripts/check-specs.mjs` while a criterion has no such test.
- Flaky tests get an entry in the tech debt tracker; do not silently retry
  forever or delete them.
- Verify at the level the change lives: UI change → drive the running app;
  service change → integration test; pure function → unit test.
- Non-trivial logic goes red/green: write the failing test, watch it fail for
  the right reason, then make it pass.
- Tests ship in the same PR as the AI-written code they cover, never "in a
  follow-up". Review the test diff before the code.
- Critical paths (the `high` globs in harness.review.json) may add a
  mutation-testing row to the table above, for example `npx stryker run`; a
  surviving mutant in such a path is a review finding. Leave the row out until
  the tool is configured: verify fails on an unconfigured row.
- Do not lower the bar to get green. The Gate changes CI step fails deleted or
  skipped tests, lowered coverage thresholds, weakened workflows and removed
  rows of this file at any risk tier; removed assertions and disabled lint
  rules fail on `high`-risk changes and warn elsewhere. Fix the code instead.
  A deliberate gate change needs the `gate-change-approved` label, applied by
  a maintainer and never by an agent, plus a `Gate change: <reason>` line in
  the PR body.
