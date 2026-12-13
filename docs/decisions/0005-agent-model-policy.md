# 0005. The model of each agent role is repo config, enforced by the PreToolUse hook

Status: accepted
Date: 2026-12-11
Owner: Roman Stadniuk
Supersedes: none

## Context

Which model a subagent runs on was decided by whoever typed the spawn. A product repo kept its policy as prose (a
"Model per task" table in a design doc), and a spawn with the wrong model or none passed silently. In one multi-step
task there (2026-12-11) every model was typed by hand, Haiku-sized jobs ran on Sonnet, and making the owner's new
policy stick took a local doc edit and an agent memory, neither enforced. A project that wanted another
policy could only edit plugin files, which the next update overwrites.

Facts from the Claude Code docs (hooks, sub-agents, agent teams, model config) that bound the design:

- The spawn tool is `Agent` (`Task` is an alias). Its `tool_input` has `prompt`, `description`, `subagent_type`,
  `model`, and for teams `name`. `model` takes an alias (`haiku`, `sonnet`, `opus`, `fable`, `best`, `default`,
  `opusplan`, `sonnet[1m]`, `opus[1m]`), never a full id or `inherit`.
- With no `model` the subagent runs on the definition's `model:`, else `CLAUDE_CODE_SUBAGENT_MODEL`, else the parent's
  model; `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` makes the variable win over everything.
- A teammate (an `Agent` call with `name` under agent teams) runs on the model its spawn prompt names.
- PreToolUse can block (exit 2, stderr to the model) or rewrite the call (`updatedInput`, which replaces the whole
  input). SessionStart input carries an optional `model` (full id); no PreToolUse input names the session's model.

## Decision

We will declare the model of each agent role in `harness.models.json` at the repo root and enforce it in
`sf hook pretool` on every `Agent` call.

- **Format: JSON**, like `harness.guard.json` and `harness.review.json`. `sf init` seeds it with the defaults and never
  overwrites it. Shape: `{"version": 1, "roles": {<role>: <alias>}, "agents": {<subagent_type>: <role>},
  "budgets": {<alias>: {"perBranch": <n>}}}`. The role set is fixed in sf: `lead`, `builder`, `fixer`, `e2e`,
  `reviewer`, `advisor`, `spec-review`, `spec-review-cross`, `search`, `digest`, `mechanical-edit`. A role takes
  `haiku`, `sonnet`, `opus`, `fable` or `inherit`. An unknown key, role or alias is a problem: that key keeps its
  default and `sf check docs` and `sf models check` fail.
- **Defaults reproduce today:** `lead` inherit; `builder`, `fixer`, `e2e`, `reviewer`, `spec-review`, `search`,
  `digest`, `mechanical-edit` sonnet; `advisor`, `spec-review-cross` opus; `agents` maps `sf:reviewer` and `sf:advisor`
  to their roles; no budgets. Haiku is opt-in. The defaults live in one place, `packages/cli/lib/models.mjs`, and the
  template equals them (a test holds this).
- **CLI:** `sf models` prints the resolved table and where each value came from, `sf models --role <role>` prints one
  alias, `sf models check` validates the file (exit 1 on problems). `sf check docs` reports the same problems.
- **No per-run override** by environment variable or flag. It would change models without a trace in the repo, and the
  repo is the truth. An uncommitted local edit of the file serves an experiment and shows in `git status`.
- **Role of a spawn:** the `agents` map of `subagent_type`, else a `[role: <role>]` marker in `description`. Only the
  description is read: a prompt may quote skill text or a diff containing a marker. A marker that disagrees with the
  mapped type, or names no known role, blocks.
- **Model of a spawn: only the explicit `tool_input.model`.** The hook does not copy Claude Code's precedence (agent
  definitions on disk, managed settings, `--agents`, built-in types, environment variables): that copy would drift and
  then block every spawn or pass a wrong one, while an explicit model is something the agent can always supply. So
  every `Agent` call must pass `model`; a call without a role passes `haiku`, `sonnet`, `opus` or `fable`, so a budget can count it. A role's alias must match exactly
  (`opus[1m]` counts as `opus`, `sonnet[1m]` as `sonnet`); `best`, `default` and `opusplan` change meaning over time
  and are accepted only for an `inherit` role, which also accepts no model (an `inherit` spawn runs on the parent's
  model, so no budget counts it; only the human sets a role to `inherit`). `lead` is the main session and never a
  spawn's role. Every teammate spawn (`name` given), with a
  role or without, must also name the model on a line of its own in its prompt, `model: <alias>`, agreeing with any
  `model` it passes. When `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` sets a different model
  than the role's, the hook blocks and tells the agent to ask the human to unset it.
- **Block, not rewrite.** Exit 2 with the role, the expected model, the given model and the config path. Blocking is
  visible and keeps the guard a judge that never changes what the agent asked; `updatedInput` cannot fix the model a
  teammate prompt names, and `updatedInput` with `allow` would skip the permission prompts.
- **Budgets** count the allowed spawns of a budgeted alias per branch in `<git common dir>/sf/model-spawns.json`
  (session id when HEAD is detached or there is no git), under a lock that expires after 10 seconds and is taken over
  by an atomic rename. A spawn is counted before the hook asks, so an approval does not switch the budget off, and a
  spawn stopped later stays counted. The spawn past the
  budget blocks. `.git/sf/` joins the guard's `selfProtected` defaults.
- **Invalid file:** like the guard, the valid keys apply and every spawn the policy would allow asks the human instead,
  because the file is `selfProtected` and the agent cannot fix it itself.
- **Lead:** a hook cannot enforce the main session's model. A new `sf hook session` (SessionStart) adds the resolved
  role table to the agent's context, so skills need no Bash call per spawn, and warns when the session model's family
  differs from `roles.lead` (skipped for `inherit`, a missing model or an unrecognised family).
- **Plugin:** the `reviewer` and `advisor` definitions carry no `model:` (true since 1.0.0); the hook requires the model
  on the spawn. The skills say to spawn with the model the policy names for the role.

## Alternatives

- **YAML, as the owner suggested.** Lost: sf has no runtime dependency (AGENTS.md rule 5, `yaml` is a dev dependency
  only), the other harness configs are JSON, and the file is a flat map that JSON states as clearly.
- **Generate `model:` into the agent definitions at `sf init` time.** Lost: the plugin is installed from
  `node_modules/sf-harness`, not copied into the repo, so there is no per-repo copy to write, and an edited copy would
  be overwritten by the next install.
- **Resolve the effective model as Claude Code does when `model` is absent.** Lost: see "Model of a spawn"; the
  advisor's design review named this as the main risk.
- **Rewrite the model with `updatedInput`.** Lost: quieter but invisible, cannot reach a teammate's prompt, and the
  allow it needs bypasses the permission rules.
- **Leave spawns without a role unpoliced.** Lost: a spawn with neither role nor model runs on the parent's model,
  often Opus, which is the cost leak this closes, and dropping the marker would escape the budget.
- **Read the marker from the prompt too.** Lost: a reviewer prompt that quotes a diff of the skills would carry another
  role's marker and be blocked.
- **Budget per plan phase or per session.** Lost: sf cannot see a plan phase, and a session budget resets on restart.
  Per branch name is what sf can observe; a re-created branch keeps the old count, and a Bash `rm` of the state file
  needs the human's confirmation (selfProtected) but is not impossible. An agent that switches to a new branch or a
  detached HEAD also starts a fresh count without asking. The budget is a cost brake, not a security boundary.
- **An environment override such as `SF_MODEL_BUILDER=opus`.** Lost: not auditable from the repo (see Decision).

## Consequences

- One line in `harness.models.json` changes the model of every later spawn of a role, or the spawn is blocked with the
  fix in the message. `sf models` shows the effective policy.
- Every `Agent` call now names a model; a spawn that omits it is blocked once and retried. This is new friction for
  agents outside the sf skills (for example a built-in Explore spawn).
- Existing repos keep their seeded `.claude/settings.json`: `sf init --update` prints merge notes to add `Agent` to
  the PreToolUse matcher and the SessionStart hook; a legacy `harness.guard.json` (no `"version"`) gets
  `harness.models.json` and `.git/sf/` from the version 1 file that `sf init --update` proposes. Upgrade note: [1.2.0](../releases/1.2.0.md).
- The eval the request asked for is a recorded hook-stdin test (`packages/cli/test/model-policy-hook.test.mjs`): the
  repo has no `evals/` directory since evals were cut before 1.0.0, and the hook is deterministic.
- Agent teams and install-time presets are decided in [ADR 0006](0006-team-and-model-presets.md): teams are opt-in
  at `sf init`, not set by the template.
- If Claude Code adds the effective model to the PreToolUse input, the hook should check that and stop requiring an
  explicit `model`.
