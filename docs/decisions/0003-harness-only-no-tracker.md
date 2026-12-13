# 0003. Harness only: no tracker integration and no control plane

Status: accepted
Date: 2026-12-04
Owner: Roman Stadniuk
Supersedes: 0001 (file removed; full text in git history)

## Context

The repo carried a project tracker adapter (sync, leases, run records, webhook write-back, a deployed service and
per-factory manifests) next to the harness. The tracker is not in use. What product repos use is the plugin's skills
and the CLI's harness commands.

## Decision

We will build only the `sf` plugin and the `sf` CLI with its core library. The tracker adapter, its service and the
factory manifests are removed. Work in this repo is tracked in git, in `sprint-status.yaml` and the story files. There
is no control plane, run store, worker host or web dashboard. Plugin, core and CLI stay at one version, and the plugin
ships in the CLI package.

## Alternatives

- **Keep the adapter unused.** Lost: code, tests, docs and a deployed service that need upkeep and mislead agents.
- **Keep it as an optional package.** Lost: no user for it today; git history keeps the code.

## Consequences

- The removal is breaking; the upgrade steps are in [the 1.0.0 release notes](../releases/1.0.0.md).
- A new need for a tracker, hosted state or a UI starts with a new ADR that shows the need first.
