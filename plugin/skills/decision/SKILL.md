---
name: decision
description: Record a load-bearing decision as an ADR. Use when a choice would otherwise have to be reverse-engineered from the code later (new dependency, non-obvious default, data shape, queue vs. direct call), or when promoting a plan's decision-log entry. Not for turning a failure into a guard; that is the lesson skill.
last-reviewed: 2026-12-11
---

# Decision

Needs the `sf` CLI and the `sf init` scaffold (`sf:harness` installs them). Run `sf` through the project's runner, as `AGENTS.md` writes it. If a file or command named here is missing, skip only what needs it and say so. Never skip review or verification this way: without a prompt file, still spawn the agent; without `sf`, run the project's own test, lint and type-check commands and report the change as not verified by `sf`; if there are none, stop.

1. **Check it is load-bearing.** Hard to reverse, or surprising to a future reader. In-flight choices of a plan stay in its decision log until the plan completes. When the choice is still open and costly to get wrong, ask the `sf:advisor` subagent (no `name`, on the `advisor` role's model in `harness.models.json`) for design advice first.
2. **Find the next number.** List `docs/decisions/` and take the highest `NNNN` plus one. Numbers are permanent ids: never reuse, renumber or delete.
3. **Write the record.** Copy `docs/decisions/TEMPLATE.md` to `docs/decisions/NNNN-short-title.md`. Fill Context (link the spec, design doc or plan), Decision ("We will ..."), Alternatives (each with the concrete reason it lost) and Consequences (include follow-up work and where it is tracked). Set `Status: proposed`, or `accepted` when the decision is already made.
4. **Index it.** Add a row to `docs/decisions/index.md` with the same status. `sf check docs` warns when the header and the row disagree.
5. **Supersede, do not edit history.** A reversed decision gets a new record with `Supersedes: NNNN`; mark the old one `superseded` in both header and index.
6. **Link it.** From the design doc or plan that produced it, so it is reachable.

Run `sf check docs` before finishing. Decisions made in chat that are not in `docs/decisions/` do not exist.
