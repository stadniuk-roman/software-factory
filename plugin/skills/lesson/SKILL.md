---
name: lesson
description: Turn an observed failure into a guard so it cannot recur (the ratchet). Use after a revert, a review finding, a broken build, an agent that lowered a bar or any mistake that cost time. Picks the strongest enforceable guard and records it in docs/RATCHET.md. Not for design choices; those go to the decision skill.
last-reviewed: 2026-12-09
---

# Lesson

Needs the `sf` CLI and the `sf init` scaffold (`sf:harness` installs them). Run `sf` through the project's runner, as `AGENTS.md` writes it. If a file or command named here is missing, skip only what needs it and say so. Never skip review or verification this way: without a prompt file, still spawn the agent; without `sf`, run the project's own test, lint and type-check commands and report the change as not verified by `sf`; if there are none, stop.

A lesson that lives only in chat is forgotten. Each failure ends as a guard plus a row in `docs/RATCHET.md`.

1. **State the failure.** One sentence: what happened and what it cost. Facts, not blame.
2. **Pick the strongest guard that can be enforced.** In this order, and take the first that works:
   1. a test or lint rule (fails the build);
   2. a hook (`sf hook pretool` policy in `harness.guard.json`, or a git hook);
   3. a check (a command of the `sf` CLI, or a project check script, wired into `docs/TESTING.md` or CI);
   4. a rule in `AGENTS.md`;
   5. prose in a doc (last resort: say why nothing stronger fits).
3. **Write the guard** in this change, with a test that shows it catches the failure (red/green: the guard must fail on the old behavior).
4. **Record it.** Add a row to the table in `docs/RATCHET.md`: date, failure observed, guard added (kind), a markdown link to the guard file or test, status `active`. `sf check docs` fails an active row with no link. Where the project's commit format allows, start the subject with `ratchet:` (for example `ratchet: reject unpinned actions`), so `git log` lists them.
5. **Retire, never delete.** A guard that no longer applies keeps its row with status `retired`.

Changes to hooks, check scripts and workflows are `high` risk: they need a human reviewer. The agent never grants itself a gate override.
