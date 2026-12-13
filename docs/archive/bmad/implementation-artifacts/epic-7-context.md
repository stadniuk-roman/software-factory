# Epic 7 Context: One harness engine (harness-starter folded into sf)

## Goal

`sf` is the only harness engine. The engine, templates and installer are here (Stories 7.1 to 7.7 and 7.9, done); what
is left is the skill's manual check, running this repo on its own harness and retiring harness-starter.
[Design](../../../design/software-factory.md); decision: [ADR 0002](../../../decisions/0002-sf-only-harness-engine.md).

## Open stories

- Story 7.8: `sf:harness` skill (in review: the manual criterion is open)
- Story 7.10: software-factory on its own harness (needs sf 1.0.0)
- Story 7.11: Retire harness-starter (needs 7.10)

## Starting a story in a fresh session

Read, in order: [AGENTS.md](../../../../AGENTS.md), the [design](../../../design/software-factory.md), then the story file.
Work on a branch named after the story key and open a pull request whose description `sf:pr-description` writes.
