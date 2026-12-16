# 0008. The lead delegates build work; the rule is prose, not a gate

Status: accepted
Date: 2026-12-16
Owner: Roman Stadniuk
Supersedes: none

## Context

[Issue #5](https://github.com/stadniuk-roman/software-factory/issues/5): a lead session built a whole plan phase
itself and spawned only a reviewer. It carried every file read, filled its context and spent lead-model tokens on build
work. The skills said how to spawn, never when. A product repo had such a rule for team mode only.

## Decision

We will state one rule in the `feature` skill, point to it from `bugfix`, `refactor` and `migration`, and put one
sentence in the `sf hook session` context: the lead delegates build work and edits at most about 20 lines itself per
plan step (per PR without a plan). Building more is allowed with the reason recorded. Without the `Agent` tool the lead
builds inline and says so; a spawn blocked by a budget is a question for the human.

## Alternatives

- A line counter in a hook or `sf verify`: every commit comes from the lead, so `sf verify` cannot tell who wrote a
  line.
  A notice-only counter in `sf hook pretool` is possible, since hook input carries `agent_id` inside a subagent; the
  issue asked for it only as an option, and sf has no evidence yet that the prose rule is not enough.
- A configurable threshold: nothing enforces the number, so a config key would govern nothing.
- A blocking guard: it would stop legitimate inline fixes.

## Consequences

The rule rests on the agent reading it, which ADR 0006 named as a weak point for team mode. It is accepted here because
no check is built yet. Look again if leads still build inline despite the rule (then add the notice-only counter), or
if builder spawns cost more than they save on small changes (then raise the limit).
