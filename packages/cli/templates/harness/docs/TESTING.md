# Testing

How this project is verified. Agents run these commands before opening a PR.

## Commands

<!-- Fill in after init. Keep exact, copy-pasteable commands. -->

| Scope | Command |
|---|---|
| Unit tests | _fill in_ |
| Lint | _fill in_ |
| Type check | _fill in_ |
| Docs integrity | `{{RUN}} sf check docs` |
| Architecture rules | `{{RUN}} sf check arch` |
| Spec coverage | `{{RUN}} sf check specs` |
| Spec lifecycle (warnings) | `{{RUN}} sf check specs --lifecycle` |

## Rules

- New behavior ships with tests in the same PR.
- A bugfix starts with a failing test reproducing the bug.
- A test proving a spec's acceptance criterion names it as `<spec>:AC-n`
  (e.g. `checkout:AC-2`) in its title or a comment. Specs with `Status: done` fail
  `{{RUN}} sf check specs` while a criterion has no such test.
- Flaky tests get an issue; do not silently retry forever or delete them.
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

## Verifying a change

- While working run only the affected tests. Run one full `{{RUN}} sf verify`
  on the final tree, after the review findings are applied: the green stamp is
  keyed to the tree, so a full run started while a review is pending or fixes are
  expected is wasted.
- A row that fails because of the environment (database down, port busy): fix the
  environment and rerun only that row's command.
- A schema, migration or database change needs a full run on that exact tree.
  Rerun in full after any other later fix too, unless this file says otherwise.
- A tree already stamped green ("already verified on this tree") needs no rerun;
  `--force` reruns it.
- Never retry a failing test to get green.
- Mutate: for each lock, constraint, rounding or rule you wrote or touched, break
  it by hand (remove the lock, flip the comparison, remove the check), run the
  tests and see one fail. A surviving mutant is either equivalent (say why in the
  plan or PR) or a weak test: strengthen the test, not the code. Name the
  mutation tool here if the project has one.
