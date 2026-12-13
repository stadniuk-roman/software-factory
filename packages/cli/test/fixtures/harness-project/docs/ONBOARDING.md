# Onboarding

The agentic workflow in this repository, for someone starting today. Read this
after [AGENTS.md](../AGENTS.md); it is the ramp, not the rules.

## Week one

1. Read [AGENTS.md](../AGENTS.md), then the
   [core beliefs](design-docs/core-beliefs.md), including "Anti-patterns we
   reject". Reviews cite them by name.
2. Run `node scripts/verify.mjs` and read its output. Everything CI checks you
   can check locally with the same command.
3. Pick a small bugfix and run it through the `bugfix` skill
   (`.claude/skills/bugfix/SKILL.md`) with an agent. Read the diff, tests
   first, before you accept anything.
4. Open the pull request and read the harness-check job summary: the risk
   tier, the intake bar and the gate findings are what a reviewer sees too.

## Driver

You hand an agent a task and answer for the result. Expect to:

- Start user-facing work from a spec with numbered acceptance criteria
  ([product-specs](product-specs/index.md)); the `feature` skill walks it.
- Plan work that crosses the threshold in [PLANS.md](PLANS.md), and keep the
  plan's progress log and Hand-off section current so a fresh session can
  continue.
- Read every line you ask someone else to review, tests first, and be able to
  explain it. "The agent wrote it" is not an answer.
- Stop an agent that fails the same check twice; the halt rules are in
  [AUTONOMY.md](AUTONOMY.md).
- After a failure, run the `lesson` skill so it becomes a guard in
  [RATCHET.md](RATCHET.md).

## Reviewer

You decide whether a change merges, and you are not a rubber stamp. Expect to:

- Read the test diff before the code
  ([review-agent.md](prompts/review-agent.md)).
- Treat the tier as binding: `high` needs the adversarial pass
  ([review-adversarial.md](prompts/review-adversarial.md)) and your approval.
- Check that a decision the change makes is recorded
  ([decisions](decisions/index.md)).
- Never apply the `large-pr-approved` or `gate-change-approved` label because
  an author asked; both mean "I read why".
- Know who owns the system the change touches ([OWNERSHIP.md](OWNERSHIP.md)).
  Escalate to them when you cannot judge it.

## Where things are

| Need | Go to |
|---|---|
| What an agent may do alone | [AUTONOMY.md](AUTONOMY.md) |
| Why a check exists | [RATCHET.md](RATCHET.md) |
| Who owns a system | [OWNERSHIP.md](OWNERSHIP.md) |
| How to verify | [TESTING.md](TESTING.md) |
| What is forbidden | [SECURITY.md](SECURITY.md) |
