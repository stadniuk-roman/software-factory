---
name: feature
description: Build a feature from spec to a change ready for review. Use when the task adds or changes behavior, whether a user sees it or it is reached through an API, CLI or library. A schema, stored data or contract change also loads the migration skill. Covers spec, plan, the light and full paths, red/green implementation, verification and independent review.
last-reviewed: 2026-12-16
---

# Feature

Needs the `sf` CLI and the `sf init` scaffold (`sf:harness` installs them). Run `sf` through the project's runner, as `AGENTS.md` writes it. If a file or command named here is missing, skip only what needs it and say so. Never skip review or verification this way: without a prompt file, still spawn the agent; without `sf`, run the project's own test, lint and type-check commands and report the change as not verified by `sf`; if there are none, stop.

## Pick the path

What the change does decides. The risk tier of the files (`harness.review.json`) can only raise the path.

| Path | When | Steps |
|---|---|---|
| Light | reads, lists, plain create/update/delete, presentation changes | 1 (short spec), 2, 4 (tests with the code), 6, 7 (once per PR), 8, 10 |
| Full | money, authentication or authorization, concurrency, migrations, any `high` path | all steps |

## Spawning agents

Every `Agent` call passes `model`: the model `harness.models.json` names for the job's role. The session context lists the roles (`sf hook session`); `sf models --role <role>` prints one. `sf:reviewer` and `sf:advisor` take their role from their type; any other spawn puts `[role: <role>]` in its description (`builder`, `fixer`, `e2e`, `spec-review`, `spec-review-cross`, `search`, `digest`, `mechanical-edit`). A teammate's prompt also has a line `model: <alias>`. A spawn without a role names one of the model aliases the policy accepts for a role, never `best`, `default` or `opusplan`. `sf hook pretool` blocks a spawn that does not follow the policy: fix the call. Only a human changes the policy.

Subagent or team: a background subagent (no `name`) for each builder that owns its own files once the contract it builds against is settled and committed, and for every read-only job. An agent team only when builders must agree on a contract while both write code; a teammate is a full session and costs more. When the policy's `teammates` is `ask`, the teammate's description carries `[team: <reason>]` and the human decides.

Who builds: the lead (the main session) delegates build work to subagents. It keeps git, gates, `sf verify`, the plan and its own edits of at most about 20 lines per plan step (per PR without a plan; tests count, generated files do not), such as shared wiring and small review fixes. A whole change under that limit is built inline. Code, tests, red and mutation runs go to `builder`, end-to-end tests to `e2e`, larger review fixes to `fixer`, wide reads to `search`. A coupled change with no separable files goes to one builder, not a wave. A contract several builders share goes to one builder first; the lead commits it, then builders that own separate files work in parallel.

A builder's prompt names the task (the spec and AC ids, or the bug report or plan step) and the file paths; it pastes no file contents, the builder reads them. The prompt also states these rules. Fix the bugs and blockers your own change causes. A change to a contract or the design that your task does not include stops you: return to the lead. Report an unrelated problem, do not fix it. Stop after two failed attempts at the same check (an expected red or a killed mutant is not one) and return the premise both attempts share; the lead does not respawn or take over for that check, and the stop condition below applies. A builder returns the files changed, the red failure, the mutants run (with why any survived), its decisions and departures from the spec, each changed or removed assertion with its reason, and for a bug the root cause; the lead reads that and the diff stat, checks that `git status --short` lists the files the builders claim and no others, and the reviewer reads the diff.

Without the `Agent` tool, build inline and say so in the PR. A spawn blocked by a budget: stop and ask, do not build it inline. A lead that builds more records why in the plan's decision log (no plan: the PR description). A builder, fixer or teammate builds its own task and does not re-delegate.

## Steps

1. **Spec.** Find the spec in the project's story or product spec folder (catalog: `docs/product-specs/index.md`). None exists: write one from `docs/product-specs/TEMPLATE.md`, or in the story format the project uses, with numbered acceptance criteria (`AC-1`, `AC-2`) before any code. A criterion nobody can check is not a criterion.
2. **Plan.** For work that spans several steps or sessions, write a plan file (where the project keeps plans) that names the spec and the AC ids it delivers, with a checklist, a decision log and a progress log. For smaller work a checklist in the PR description is enough.
3. **Red** (Full). For each acceptance criterion write the test first, named `<spec>:AC-n` (`docs/TESTING.md`). Run it and see it fail for the right reason. A test that passes before the change proves nothing.
4. **Green.** Write the smallest change that passes (Light: write the tests with the code, named the same way). Respect the layer directions in `ARCHITECTURE.md`. A choice a future reader would reverse-engineer goes into the plan's decision log; load-bearing ones become records through the `decision` skill.
5. **Mutate** (Full). For each lock, constraint, rounding or rule you wrote or touched, break it by hand (remove the lock, flip the comparison, remove the check), run the tests and see one fail. A surviving mutant is equivalent (say why) or a weak test: strengthen the test, not the code. `docs/TESTING.md` names the mutation tool, if the project has one.
6. **Review.** Spawn the `sf:reviewer` subagent on the `reviewer` role's model (no `name`; only agents that write code get one) on the diff in a fresh context, following `docs/prompts/review-agent.md`. The author does not approve their own work. Under a plan it runs after each step on that step's commit range; the findings and what was done go into the progress log. Light path: one pass per PR.
7. **Verify.** Run affected tests while working, then one full `sf verify` on the final tree, after the review findings are applied; `docs/TESTING.md` (Verifying a change) says when a rerun is needed (without that section, rerun in full after any later fix). Never skip or retry a test, weaken an assertion or lower a threshold to get green. A migration follows the `migration` skill.
8. **Next step.** Under a plan with unchecked steps, tick the step, log it and start the next one without asking, only up to a gate the plan names or a stop condition below. When no step is left, or there is no plan, go on to steps 9 (Full) and 10. After the hand-off or a gate: report once, stop, and start nothing the human did not ask for.
9. **Advisor pass** (Full). After the last step and before the PR, one `sf:advisor` pass on the `advisor` role's model (no `name`, `docs/prompts/review-adversarial.md`) on `main...HEAD`, given the reviewer findings so it does not repeat them. A `high`-risk change also needs a human.
10. **Hand off.** Branch and pull request, never a commit to `main`. Fill the PR template with the `pr-description` skill (Implements lists the AC ids). Append to the plan's progress log and rewrite its Hand-off section. Open items that need no answer now (owner questions, tech debt, manual checks) go into the plan's Hand-off section and the tracker, and into the final report once, labelled "parked", not phrased as questions. Later short messages ("merged", "done", "completed?") get a short answer, without those items and without offering new work.

Stop and ask a human when: the spec is ambiguous or its criteria must change, the change touches a `high`-risk path (`harness.review.json`), or two attempts at the same failing check did not move it (write the premise both attempts share in one sentence before you escalate).
