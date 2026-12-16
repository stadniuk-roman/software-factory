---
name: migration
description: Change a schema, stored data, a public interface or a dependency major version. Use for work that cannot be undone by reverting a commit, together with the feature or bugfix skill when the same change also adds or repairs behavior. Covers plan, expand/contract steps, rollback and human approval.
last-reviewed: 2026-12-16
---

# Migration

Needs the `sf` CLI and the `sf init` scaffold (`sf:harness` installs them). Run `sf` through the project's runner, as `AGENTS.md` writes it. If a file or command named here is missing, skip only what needs it and say so. Never skip review or verification this way: without a prompt file, still spawn the agent; without `sf`, run the project's own test, lint and type-check commands and report the change as not verified by `sf`; if there are none, stop.

Who builds: the lead delegates as the `feature` skill's "Spawning agents" says (at most about 20 lines of its own per plan step, or per PR without a plan).

Treat a migration as `high` risk (the project's `harness.review.json` names the paths): a human approves, and the agent never runs one against production.

1. **Plan first.** Write a plan file where the project keeps plans: this changes stored data or an interface. The plan lists the steps, the order, the rollback for each step and how success is measured. Have the `sf:advisor` subagent (no `name`, on the `advisor` role's model in `harness.models.json`) review the plan before the first change.
2. **Decision record.** A non-obvious path (dual write, backfill, big bang) gets a record through the `decision` skill before the first change.
3. **Expand, then contract.** Ship additive changes first (new column, new field, new endpoint read by nobody yet). Move readers, then writers. Remove the old shape in a later change, after the plan's soak period.
4. **Reversible steps.** Every step has a tested way back. A step with no rollback is marked in the plan and needs explicit human sign-off before it runs.
5. **Rehearse.** Run the migration on a copy of realistic data or a fixture with edge cases (empty, null, very large, duplicated). Record the command and result in the plan's progress log.
6. **Hand over to a human to run.** The agent prepares the change and the run instructions; a human runs it where real data lives. Do not add credentials to commands, and do not weaken `harness.guard.json` to run one.

Stop and ask a human before: any step without a rollback, any run outside local or CI fixtures, and any change to a public interface's contract.
