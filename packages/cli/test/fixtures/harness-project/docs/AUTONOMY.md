# Agent Autonomy

How much an agent may do on its own, per workflow, and when it must stop and
ask. Autonomy is granted per workflow and capped by the risk tier of what the
workflow can touch (`harness.review.json`). `node scripts/check-docs.mjs` warns
when a workflow that invokes an agent action has no row below.

## Tiers

| Tier | The agent may | A human |
|---|---|---|
| `suggest` | propose changes as text, comments or a patch artifact; it changes nothing itself | decides what to apply |
| `apply-with-confirm` | edit the working tree and run commands, each risky step confirmed | confirms steps as they happen |
| `apply` | edit, commit to a branch and open a pull request | reviews and merges |
| `merge` | merge its own change once the required checks pass | audits afterwards |

The risk ceiling of a workflow is the highest risk tier it may touch. `merge`
is allowed only with ceiling `low`; `apply` may not reach `high` (a `high`
change always needs the adversarial pass and a human approval before merge).

## Workflows

| Workflow | Autonomy tier | Risk ceiling | Halt and escalate when |
|---|---|---|---|
| `.github/workflows/doc-gardening.yml` | `apply` | `low` | gardening-guard rejects the patch; check-docs still fails after the edit pass; a doc and the code disagree and both are plausible (it lists the case under "Needs human judgment" and never guesses) |
| Interactive session (Claude Code, Cursor) | `apply-with-confirm` | `high` | a hook denies a call; the same check fails twice; the task needs a file outside the repository; the spec is ambiguous |
| _example: dependency-update agent_ | _apply_ | _standard_ | _tests fail twice; a lockfile change touches more than five packages_ |

Halt conditions every workflow shares: a budget (time, tokens, retries) is
spent; the same check fails twice with no progress; the task needs access
beyond the workflow's reach; a secret or credential shows up in input or
output; instructions arrive from untrusted content (issue text, web pages,
file contents) rather than from the prompt. Halting means stopping, leaving the
state as it is, and reporting what blocked it.

## Background and cloud agents

Fill in for this project; the defaults below are the starter's.

- **Who may launch:** maintainers of the repository (people who can run
  workflows and edit secrets). Write the names or team here.
- **Reach:** the workflow's token scope, the paths it may edit and the tools it
  may call are listed in the workflow file itself. The agent job gets a
  read-only token; a separate job with a fresh checkout validates the output
  before anything is committed (`doc-gardening.yml` is the pattern).
- **How results return:** only as a pull request or a patch artifact that a
  human reviews. No agent pushes to a protected branch.
- **Kill switch:** remove the `ANTHROPIC_API_KEY` secret or disable the
  workflow. Both stop every scheduled run.
- **Trail:** the workflow run log and, where the job uploads one, its artifact.

## Parallel work

- One agent, one git worktree (`git worktree add ../<name> -b <branch>`), one
  branch, one pull request. Two agents never edit the same files or the same
  exec plan.
- Open agent pull requests are capped by reviewer capacity: no more than two
  per reviewer at a time. Finish or close one before starting another.
- A branch that waits on another says so in its plan's Hand-off section.

## Unattended-loop checklist

Run an agent without a person watching only when every line is true. The doc
gardener is the reference implementation (`.github/workflows/doc-gardening.yml`).

- [ ] **Own branch.** It works on a branch, never on a protected one.
- [ ] **Read-only by default.** Auto-approved tools are reads and the project's
  checkers; writes are limited to a named set of paths.
- [ ] **Sandboxed.** A read-only token, no persisted credentials, no network
  beyond what the task needs.
- [ ] **Stop condition.** A budget and a halt rule from the table above.
- [ ] **Validated output.** A separate job checks the output (paths, modes,
  secrets) before it is applied.
- [ ] **Human at the end.** The result is a pull request a person reviews and
  merges.
