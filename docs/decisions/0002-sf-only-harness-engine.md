# 0002. sf is the only harness engine

Status: accepted (the registry statement and the `packages/core` location are superseded by [0004](0004-public-npm-registry.md): the engine now lives in `packages/cli/lib`)
Date: 2026-12-03
Owner: Roman Stadniuk
Supersedes: none

## Context

The harness engine existed twice: as files that an earlier project, harness-starter, copied into each product repo
(scripts, skills, workflows), and as the `sf` CLI, core library and plugin. The copies drifted: the same guard fixes
were present in one and missing in the other, and the task skills existed in a generic and a product-specific version.
Current design: [the sf harness](../design/software-factory.md).

## Decision

We will make `sf` the only harness engine. Checks, hooks, skills and the installer live in `packages/core`,
`packages/cli` and `plugin/`; `sf init` (with `--update`) installs the templates. Product repos hold no copy of engine
code and get updates by bumping the pinned `sf-harness` dependency. harness-starter is archived.

## Alternatives

- **Keep both and port fixes by hand.** Lost: it is how the copies drifted within six weeks.
- **Keep harness-starter as a separate repo that depends on sf.** Lost: two release trains for one engine.
- **Vendored mode (sf copies its scripts into a product).** Lost: it brings back per-repo copies, the original problem.

## Consequences

- One place to fix a guard; every product gets it with the next pin bump.
- The scaffold must be generic: product facts left in shared code or skills become failing tests.
- 3.x harness-starter installs are not migrated by sf 1.0; they migrate first with `@stadniuk-roman/sf` 0.9.x from GitHub Packages.
