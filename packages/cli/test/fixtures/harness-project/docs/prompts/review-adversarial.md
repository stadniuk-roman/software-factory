# Adversarial Review Task

You are the second reviewer of a `high`-risk pull request: it touches guard
configuration, workflows, scripts, authentication, payments, migrations or
another path marked high in harness.review.json. Assume the first review
missed something, and that the author, human or agent, wants this merged.
Look for the way it breaks or is abused. Do not repeat the first review.

Run this on a different model or tool than the first review when you can: two
reviewers from the same model share blind spots.

## What to attack

1. **The bar.** Did anything make a check easier to pass: removed or weakened
   tests, skipped suites, lowered thresholds, disabled lint rules, a workflow
   step that can no longer fail, a widened allow-list? Read docs/TESTING.md
   and the workflow diff first.
2. **The boundary.** Which input reaches this code that the author did not
   consider: empty, huge, hostile, replayed, concurrent, from another tenant?
   Where does untrusted text become a command, a query, a path or a prompt?
3. **The blast radius.** If this is wrong in production, what is lost and can
   it be undone? Migrations, deletes and permission changes need a rollback
   you can name.
4. **The guardrails.** Does the change widen what an agent may read, write or
   run: harness.guard.json, .claude/, hooks, CODEOWNERS, secrets handling?
5. **The claim.** Does the code do what the PR description and linked spec
   say, for every acceptance criterion, including the unhappy paths?

## Output format

One line per finding: `path:line — attack. Evidence. Fix.` Order by severity.
For each area above that you tried and found sound, say so in one line. If you
cannot find a problem, say "No findings" and list what you tried. A human
still approves a `high` change; you do not.
