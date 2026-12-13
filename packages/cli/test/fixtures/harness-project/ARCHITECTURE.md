# Architecture

<!-- Replace the examples below with your real domains and layers.
     Keep this file authoritative: agents treat dependency rules here as invariants. -->

## Domains

List the product domains. One line each: name, responsibility, entry point.

| Domain | Responsibility | Entry point |
|---|---|---|
| _example: billing_ | _invoices, payment providers_ | _src/billing/_ |

## Layers

Within each domain, code depends in one direction only:

```
Types → Config → Repo → Service → Runtime → UI
```

- **Types** — data shapes, no logic, no imports from lower layers.
- **Config** — static configuration, feature flag definitions.
- **Repo** — persistence and external data access.
- **Service** — business logic. No UI, no direct I/O outside Repo.
- **Runtime** — wiring, process lifecycle, schedulers, handlers.
- **UI** — presentation only.

Cross-cutting concerns (auth, telemetry, feature flags, connectors) enter
through a single Providers interface, never imported ad hoc across domains.

## Dependency rules

1. A layer may import only from layers to its left (Types is leftmost).
2. Domains do not import each other's internals; they talk through published
   interfaces listed here.
3. Anything not explicitly allowed is forbidden.

## Enforcement

<!-- Name the linter/structural tests that enforce the rules once they exist.
     Until then, this section is the checklist reviewers (human or agent) apply. -->

Not yet mechanically enforced. When adding an enforcement tool, write lint
error messages as remediation instructions — they land in an agent's context.
