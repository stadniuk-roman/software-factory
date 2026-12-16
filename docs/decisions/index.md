# Decision Records Index

Architecture decision records (ADRs) of the shared harness: one file per load-bearing decision, numbered in order.
ADR 0001 was removed; its text is in git history, which is why the list starts at 0002. New records start from
[TEMPLATE.md](TEMPLATE.md).
Statuses: `proposed`, `accepted`, `superseded`. Write new ones with the `sf:decision` skill. Product
decisions live in each product repo's own `docs/decisions/`.

| Decision | Status | Summary |
|---|---|---|
| [0002](0002-sf-only-harness-engine.md) | accepted | sf is the only harness engine; harness-starter's engine, templates and installer moved here as `sf init` |
| [0003](0003-harness-only-no-tracker.md) | accepted | Only the sf plugin and the sf CLI; no tracker integration, control plane or web dashboard (replaces 0001) |
| [0004](0004-public-npm-registry.md) | accepted | `sf-harness` is published as one package on public npmjs.com with no token (replaces the token consequence of 0002) |
| [0005](0005-agent-model-policy.md) | accepted | The model of each agent role is declared in `harness.models.json` and enforced by `sf hook pretool` on every `Agent` call |
| [0006](0006-team-and-model-presets.md) | accepted | Agent teams are opt-in at `sf init` (`--teams`, `--models` presets), and `teammates` in `harness.models.json` lets the guard allow, ask or deny a teammate spawn |
| [0007](0007-teams-ask-by-default.md) | accepted | A first `sf init` defaults to `--teams ask`: agent teams on, the guard asks per teammate (changes the default of 0006) |
| [0008](0008-lead-delegates-build-work.md) | accepted | The lead delegates build work to builder subagents and edits at most about 20 lines itself per plan step; prose rule, no gate |
