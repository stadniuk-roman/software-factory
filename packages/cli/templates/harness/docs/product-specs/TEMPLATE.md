# Spec: <feature name>

Status: draft
Owner: <person accountable for the behavior>
Shipped: <YYYY-MM-DD, added when Status becomes done>

## Why

The problem, who has it, and the business goal. One short paragraph. If this
section is hard to write, the feature is not ready to build.

## Users and flows

Who uses it and the main journeys, step by step from the user's side. Include
states the user can see (empty, loading, error) and links to external designs.

## Acceptance criteria

Numbered and checkable against the running product. Plans, PRs and tests cite
these ids; never renumber or reuse an id. Tests name the criterion they prove
as `<spec file name>:AC-n` (e.g. `checkout:AC-1`). Mark a criterion `[manual]`
when only a person can verify it, and `[retired]` instead of deleting it.

- AC-1: <observable behavior>
- AC-2: <observable behavior>

## Non-functional

Performance, security, accessibility, data retention — only the ones that
constrain this feature. Delete the section if none apply.

## Out of scope

What this spec deliberately does not cover, so agents do not build it.

## Success signal

How we will know, after shipping, that this solved the problem in "Why": a
metric, a support-ticket trend, a user quote. Decided before building.

## Outcome

<!-- Filled after shipping (`{{RUN}} sf check specs --lifecycle` warns 30 days after the Shipped date):
     did the success signal move? What did users do differently than the spec
     expected? Follow-up specs or fixes, linked. -->
