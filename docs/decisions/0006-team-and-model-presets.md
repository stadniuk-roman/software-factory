# 0006. Agent teams are opt-in at install, and the guard decides when a teammate may start

Status: accepted (the `--teams` default is superseded by [0007](0007-teams-ask-by-default.md))
Date: 2026-12-12
Owner: Roman Stadniuk
Supersedes: none

## Context

[ADR 0005](0005-agent-model-policy.md) made the model of each agent role repo config, but left two things open. The
owner's goal is to stop wasting usage limits, and the defaults of 0005 save nothing: Haiku and budgets are opt-in, and
nothing said how to opt in at install. Second, which kind of spawn the lead picks was not governed. A product repo's
policy said to use background subagents by default and an agent team only when builders must agree on an unsettled
contract. That is prose, and a teammate costs much more than a subagent: it is a full session that keeps its context and
messages the others. A first draft of 0005 also turned agent teams on in every new install's settings, which would have
raised usage with nothing governing it. The release review (advisor, 2026-12-12) named that as the main risk.

## Decision

We will make both choices at install time and enforce the team choice in the hook.

- **`sf init --models default|economy`.** `economy` writes `haiku` for `search`, `digest` and `mechanical-edit` and
  `"budgets": { "opus": { "perBranch": 3 } }` into a new `harness.models.json`, and since 1.2.1 maps the built-in
  `Explore` agent to `search` (`"agents": { "Explore": "search" }`), so the most common search spawn is held to Haiku.
  `general-purpose` and `Plan` stay unmapped: no single role fits them. `default` writes the file as 0005 defines it.
- **`sf init --teams off|ask|on`.** `off` (the default) leaves agent teams off: the settings template no longer sets
  `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS`. `ask` and `on` add that variable to a new `.claude/settings.json` and write
  `"teammates": "ask"` or `"allow"`.
- In a terminal, a first install asks both questions; scripts pass the flags. A file the repo already has is never
  rewritten: `sf init` prints what to change in it.
- **`teammates` in `harness.models.json`: `allow` (default), `ask` or `deny`.** It applies to an `Agent` call with
  `name` and no `isolation`, which is how Claude Code starts a teammate. `deny` blocks it and says to spawn a
  background subagent. `ask` blocks it unless the description carries `[team: <reason>]`, then asks the human with that
  reason. The model rules of 0005 still apply first, and an asked spawn is counted against its budget before the
  question.
- The `feature` skill and the session context say: subagents by default, a team only for an unsettled contract.
- The spawn tool is hooked under both its names, `Agent` and `Task`.

## Alternatives

- **Turn agent teams on in the template (the first draft).** Lost: it raises usage for every new install before
  anything governs teams, the opposite of the goal.
- **A budget of teammates per branch.** Lost for now: `ask` already puts a human on every teammate, and a count adds
  state without a case that needs it. It can be a key of `teammates` later.
- **Leave the team choice to the skills' prose.** Lost: that is what the product repo had, and the lead's memory is
  what failed.
- **Default `teammates` to `ask`.** Lost: a repo that already uses teams would start getting questions on upgrade.
  Defaults keep today's behaviour, as in 0005; a new install picks `ask` with one answer.
- **Presets beyond `economy`.** Lost: one preset covers the policy that product repo adopted; a repo can edit the
  file for anything else.

## Consequences

- A new install can cut usage on day one with two answers, and teams stay off unless chosen.
- Existing repos change nothing on upgrade: teams are not turned on, `teammates` defaults to `allow`, and the merge
  note only asks to add `Task` next to `Agent` in the matcher.
- Whether a team was the right call is still judged by the human under `ask`; sf only makes the choice visible.
- Upgrade note: [1.2.0](../releases/1.2.0.md).
