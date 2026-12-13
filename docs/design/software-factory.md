# Design: the sf harness

`sf` is the one harness engine for agent-written product repos. Decisions:
[ADR 0002](../decisions/0002-sf-only-harness-engine.md) (one engine) and
[ADR 0003](../decisions/0003-harness-only-no-tracker.md) (harness only), published on the public npm registry
([ADR 0004](../decisions/0004-public-npm-registry.md)). The model of each agent role is repo config enforced by the
guard ([ADR 0005](../decisions/0005-agent-model-policy.md)); agent teams are opt-in at install
([ADR 0006](../decisions/0006-team-and-model-presets.md)). What each command, file and skill does:
[reference](../reference/commands.md).

## Parts

| Part | Where | Holds |
|---|---|---|
| Engine | `packages/cli/lib/` | policy engine, checks, scaffold logic, metrics |
| CLI | `packages/cli/commands/`, `packages/cli/command-table.mjs` | the `sf <words>` commands |
| Templates | `packages/cli/templates/` | what `sf init` writes; data only, never imported as code |
| Plugin | `plugin/` | task skills and the `reviewer` and `advisor` agents; no hooks |

The CLI and plugin share one version, and the plugin ships inside the CLI package. Product repos pin
`sf-harness` and hold no copy of engine code. Product facts live in the product repo's own files
(`docs/TESTING.md`, `harness.guard.json`, `harness.review.json`, `harness.models.json`, `docs/`, and `arch.config.json` when the project adds one).

## Files in a product repo

| Kind | Files | `sf init --update` |
|---|---|---|
| Managed | the workflow `.github/workflows/harness-check.yml` | overwritten while untouched (hash in `.sf-harness.json`); an edited one is kept and reported, `--force` keeps a `.bak` |
| Seeded | everything else `sf init` writes | never overwritten; missing files are added; template changes are reported as merge notes |

Guard hooks stay in the product's committed `.claude/settings.json` and call `sf hook pretool` with
`onFailure: "block"`: a plugin runs only after a per-clone install, so hooks inside it would fail open.
