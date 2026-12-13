# 0004. Publish on the public npm registry, without a token

Status: accepted
Date: 2026-12-09
Owner: Roman Stadniuk
Supersedes: the consequence of [0002](0002-sf-only-harness-engine.md) that products need a registry token

## Context

Until 1.0.0 the packages were `@stadniuk-roman/sf` and `@stadniuk-roman/sf-core` on GitHub Packages. Installing them
needed a token with `read:packages`, locally and in CI, and an `.npmrc` registry line. That was the first thing every
new user hit, and it kept forks and Dependabot from running the seeded workflow.

## Decision

We will publish one package, `sf-harness` (the `sf` binary, its engine in `lib/` and the plugin), on npmjs.com, public.
A product repo installs it without a token, and the seeded `harness-check` workflow reads no secret. The old scoped
names are no longer published; `sf init --update` names the files that still refer to them.

## Alternatives

- **Stay on GitHub Packages.** Lost: a token for every install, and no install for forks.
- **Publish under the old scope on npmjs.** Lost: a scope tied to one account; the unscoped names are shorter to type.

## Consequences

- No token plumbing in `.npmrc`, `.yarnrc.yml` or workflows.
- A published version cannot be changed; mistakes are fixed with the next version ([RELEASING.md](../RELEASING.md)).
- The package name is public API: renaming it again needs a new record.
- The engine ships inside `sf-harness`: it was a second package, `sf-harness-core`, until the merge before the first
  publish on 2026-12-10, so one install and one publish carry everything. Nothing depended on the second name, which
  stays only as a legacy path the seeded guard protects.
