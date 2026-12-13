# Architecture

<!-- Describe what is in the code today. Keep this file authoritative: agents
     treat the dependency rules here as invariants. -->

## Domains

One row each: name, responsibility, entry point.

| Domain | Responsibility | Entry point |
|---|---|---|

## Dependency rules

<!-- Which parts may import which. Leave empty until you have a rule to keep. -->

None recorded yet.

## Enforcement

`{{RUN}} sf check arch` enforces domain boundaries and layers once
`arch.config.json` lists them. Until then reviewers (human or agent) apply the
rules above.
