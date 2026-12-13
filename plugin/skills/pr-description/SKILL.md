---
name: pr-description
description: Write or refresh the description of the current branch's GitHub pull request from its diff, in the .github/pull_request_template.md sections that check-intake and check-gates read. Use before opening a PR, when harness-check fails on the intake bar or a gate change, or when the user asks for a PR description.
last-reviewed: 2026-12-09
---

# PR description

Needs the `sf` CLI and the `sf init` scaffold (`sf:harness` installs them). Run `sf` through the project's runner, as `AGENTS.md` writes it. If a file or command named here is missing, skip only what needs it and say so. Never skip review or verification this way: without a prompt file, still spawn the agent; without `sf`, run the project's own test, lint and type-check commands and report the change as not verified by `sf`; if there are none, stop.

Where `.github/workflows/harness-check.yml` is installed, it fails a PR whose body lacks a filled `## What` or
`## Implements`, whose diff is over its tier's budget without the `large-pr-approved` label, or whose gate change has no
`gate-change-approved` label and `Gate change: <reason>` line. Those labels are its human approval. A description written
from the diff, and checked locally, keeps a CI run from being spent on that. Without the workflow, skip the label and CI
wording.

1. **Collect the change.** Base is `main` unless `gh pr view --json baseRefName` says otherwise.
   `git log --oneline origin/<base>..HEAD`, `git diff --stat origin/<base>...HEAD`, and the diff of every file that is not
   a generated file or a PNG. Read the plan or spec the commits name.
2. **Read what CI will say.**
   - `sf check risk --base origin/<base>`: the tier and why.
   - `sf check gates --base origin/<base>`: every finding is either a mistake to fix in code, or a
     deliberate gate change that needs a `Gate change:` line and a human's label.
   - The diff budget of the tier (`harness.review.json`) against the changed lines that `check-intake` counts.
3. **Write the body** in English into a scratch file, never into the repo, with the template's headings in its order:
   - `## What`: one or two sentences, what changes and why. Name the problem, not the files.
   - `## Implements`: spec or story path and its AC numbers or story ids, or the plan and its step numbers, or `none: <reason>`.
   - `## Verification`: only what was checked by hand or outside CI (a local run in the CI image, a manual criterion,
     a migration run, a CI run id and what it showed). Never paste the verify table; CI publishes it.
   - `## Risk tier`: the tier from step 2. One `Gate change: <reason>` line per deliberate gate change, with the reason
     a reviewer needs (for example: "the checkout test AC-6 expected the old heading;
     the spec renamed it"). Say which labels a human must add: `gate-change-approved`, `large-pr-approved`.
   - `## Harness checklist`: copied from the template; tick only what is true for this branch, and say why next to
     an item that does not apply.
   Keep it short: group commits into a few logical changes, with file names only where a reviewer needs them.
   No attribution lines to an AI tool.
4. **Check it locally.** Write `{"pull_request": {"body": <body>, "labels": [{"name": "<label>"}...]}}` to a scratch
   event file, with the labels the PR has (`gh pr view --json labels`), then run
   `sf check intake --base origin/<base> --event <file>` and
   `sf check gates --base origin/<base> --event <file>`. The only errors left may be the ones a missing
   approval label causes; name them to the user.
5. **Publish when asked.** `gh pr edit <n> --body-file <file>` or `gh pr create --body-file <file>`. A body or label
   edit re-runs `harness-check`. Labels are applied by a human, never by the agent.
