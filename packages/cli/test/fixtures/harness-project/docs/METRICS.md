# Metrics

Owner: @OWNER
Cadence: monthly, from the `metrics` workflow summary; read it in the first
planning session of the month.

The readout is trend data for the harness, not a review of people. A number
that moves is a question to ask, not a verdict.

## Metrics

Run `node scripts/agent-metrics.mjs` (add `--by-domain` for slices, `--days N`
for another window). Sources: git history and, when `gh` is logged in, merged
pull requests.

| Metric | Reads as | Source |
|---|---|---|
| AI-attributed vs other commits | adoption: how much work carries `AI-Assisted:` | git trailers |
| Revert rate per group | quality: reverted commits over commits, per group | `This reverts commit` lines |
| 14-day churn | rework: a later commit touched the same file within 14 days | git history |
| Commit and pull request size | reviewability: shares by changed lines | git, gh |
| Zero-review merges | review discipline: merged pull requests with no approving review | gh |
| Gate overrides | bar-lowering: `gate-change-approved` and `large-pr-approved` labels | gh |
| Incidents, AI-related share | harm: counted from `docs/incidents/` | incident files |

A revert is a commit whose subject starts with `Revert "` or `Reapply "`; the
reverted commit is found through its `This reverts commit` line. Reverting and
then reapplying a change leaves the original counted as reverted.

Churn is blind to commits younger than 14 days (nothing can have touched their files yet), so read the last two weeks of it as incomplete. Attribution only works if commits carry the trailer: see "AI authorship and IP"
in [SECURITY.md](SECURITY.md).

## Cost

Token spend is not in git. Pick one place that shows it per project (the model
provider's usage dashboard or a gateway's report) and write it here.

- Where it is read:
- Monthly budget:
- Alert at: 80 percent of the budget, to the owner above.
- When the alert fires: the owner checks which workflow or person drove it, and
  pauses scheduled agents (see the kill switch in [AUTONOMY.md](AUTONOMY.md))
  before raising the budget.

## Audit trail

Scheduled agent runs upload their execution log as a workflow artifact (see
`.github/workflows/doc-gardening.yml`; retention is set there). Keep them as
long as the regulations that apply to this project require, and no longer.

For paths where compliance needs more (who approved what, which model wrote
which change), record: the commit trailers (`AI-Assisted:`), the pull request
approvals, the workflow run logs, and the model and max-turns pinned in the
workflow. Write the retention rule and who may read the logs here:

## Decisions this drove

Add a line whenever a reading changed what the team did.

| Date | Reading | Decision |
|---|---|---|
| _example: 2026-11-01_ | _AI-attributed churn 2x other_ | _added a failing-test requirement to the bugfix skill_ |
