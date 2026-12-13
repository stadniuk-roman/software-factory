# Plugin reference

The plugin `sf` ships inside the `sf-harness` package. `sf init` writes the two entries that enable it into
`.claude/settings.json` (`extraKnownMarketplaces` pointing at `./node_modules/sf-harness`, and
`"sf@software-factory": true` in `enabledPlugins`). Run the package manager's install before starting Claude Code,
then restart it and trust the folder.

    "extraKnownMarketplaces": { "software-factory": { "source": { "source": "directory", "path": "./node_modules/sf-harness" } } },
    "enabledPlugins": { "sf@software-factory": true }

`sf init` writes these lines; copy them by hand only into a `.claude/settings.json` it kept.

The plugin holds skills and agents only. The guard hooks are not in the plugin: they stay in the committed
`.claude/settings.json` so that a clone without the plugin is still guarded, and they block when `sf` is not
installed.

The agents carry no `model:`: every spawn passes the model `harness.models.json` names for its role, and the
`PreToolUse` hook blocks one that does not ([config](config.md#harnessmodelsjson)).

## What every skill needs

- The `sf` CLI (the `sf-harness` dependency) and the `sf init` scaffold: `docs/TESTING.md`, `docs/prompts/`,
  `harness.review.json` and `AGENTS.md`. `sf:harness` installs both.
- The project's runner, as `AGENTS.md` writes it (`pnpm exec sf`, `npx --no-install sf`, `yarn sf`).
- When a named file or command is missing, a skill skips only the step that needs it and says so. It never skips review
  or verification this way: without a prompt file it still spawns the agent; without `sf` it runs the project's own
  test, lint and type-check commands and reports the change as not verified by `sf`.

## Skills

Invoke as `/sf:<name>` or let Claude pick one from the task.

| Skill | Use it to | Also needs |
|---|---|---|
| `sf:harness` | Install or update the harness in the current project and fill `AGENTS.md`, `ARCHITECTURE.md` and `docs/OWNERSHIP.md` with facts verified in the code. | `sf-harness` installed first (it prints the install line and stops if not). Runs `sf init`, or `sf init --update` when `.sf-harness.json` exists. |
| `sf:feature` | Build a feature from spec to a change ready for review: spec, plan, red/green implementation, `sf verify`, independent review. A light path for plain changes, a full path for money, auth, concurrency, migrations and `high` paths. | The `reviewer` agent; the `advisor` agent on the full path. |
| `sf:bugfix` | Fix a defect with a failing test first: reproduce, root cause, regression test, minimal fix, review, a guard against recurrence. | The `reviewer` agent. |
| `sf:refactor` | Change structure without changing behavior, from a green baseline, justifying every test change. | A green `sf verify` to start; the `reviewer` agent. |
| `sf:migration` | Change a schema, stored data, a public interface or a dependency major version: plan, expand/contract steps, rollback, human approval. Used with `feature` or `bugfix` when behavior changes too. | A human: it treats the work as `high` risk and never runs a migration against production. |
| `sf:decision` | Record a load-bearing decision as a numbered ADR in `docs/decisions/` and update its index. | `docs/decisions/` (seeded by `sf init`); the `advisor` agent when the choice is still open. |
| `sf:lesson` | Turn an observed failure into an enforced guard and a row in `docs/RATCHET.md` (a failing test, a lint rule, a check, a guard rule). | `docs/RATCHET.md`. |
| `sf:pr-description` | Write the pull request description from the diff, in the `.github/pull_request_template.md` sections that `sf check intake` and `sf check gates` read. | `.github/pull_request_template.md`, a pushed branch, `gh` to open the PR. |

## Agents

Both are read-only (tools: Read, Grep, Glob, Bash) and report findings; they never edit.

| Agent | Use it for | Needs |
|---|---|---|
| `reviewer` | An independent review of a finished change, in a fresh context, before hand-off. Follows `docs/prompts/review-agent.md`. The skills `feature`, `bugfix` and `refactor` spawn it. | `docs/prompts/review-agent.md` (without it, the agent reviews correctness first and uses its built-in output format). |
| `advisor` | A second opinion on code where a mistake is silent or costly (auth, tokens, crypto, concurrency, migrations, `high` paths) or before a load-bearing design decision. Follows `docs/prompts/review-adversarial.md`. | `docs/prompts/review-adversarial.md`. |
