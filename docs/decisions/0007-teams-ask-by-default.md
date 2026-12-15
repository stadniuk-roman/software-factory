# 0007. A first install turns agent teams on with teammates asked

Status: accepted
Date: 2026-12-15
Owner: Roman Stadniuk
Supersedes: the `--teams` default of [0006](0006-team-and-model-presets.md)

## Context

[ADR 0006](0006-team-and-model-presets.md) made agent teams opt-in: `--teams off` was the default, so a new
`.claude/settings.json` did not set `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS`. In practice an install that skipped the
question (a scripted run, or a repo that already had the file) ended with no teams, and the lead could only spawn
plain subagents even where a team was the right tool. The reason 0006 gave for off, that nothing governed teams, no
longer holds: `teammates: ask` makes the guard require a `[team: <reason>]` and the human's approval for every
teammate.

## Decision

We will default a first install to `--teams ask`: the env variable is written and `teammates` is `ask`. `--teams off`
still leaves teams off and `--teams on` still means `teammates: allow`. An `--update`, or a re-run on a repo with
`.sf-harness.json`, reads the mode back from the kept `.claude/settings.json` and `harness.models.json` (`off` when
the env variable is absent), so an upgrade of an existing repo prints no new notes unless the flag is passed.

## Alternatives

- **Default `on`.** Lost: teammates would start without a human decision, the usage risk 0006 named.
- **Keep `off` and only fix prompting.** Lost: scripted installs and repos with an existing settings file still end up
  without teams.

## Consequences

- A new install can use agent teams, and each teammate costs one human approval.
- A repo that wants no teams passes `--teams off`, or picks off in the menu.
- Existing repos change nothing on upgrade.
