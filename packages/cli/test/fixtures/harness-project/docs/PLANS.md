# Planning Rules

When to plan, and at which weight.

## Ephemeral plan (default)

For small changes — a bugfix, a copy tweak, a single-file refactor — plan in
the task itself (a short checklist in the PR description is enough). No file
in the repo.

## Execution plan (required)

Create a plan file from [exec-plans/TEMPLATE.md](exec-plans/TEMPLATE.md) in
[exec-plans/active/](exec-plans/active/) when the work is any of:

- touches 3+ domains or crosses a layer boundary in a new way;
- spans more than one working session or PR;
- changes a public interface, schema, or stored data;
- is likely to be handed off between agents or people mid-flight.

## Lifecycle

1. Create in `exec-plans/active/` with a `Last-updated:` header and a `Spec:`
   header naming the product spec (or design doc) and the acceptance criteria
   ids it delivers. User-facing behavior without a spec gets one written first
   from [product-specs/TEMPLATE.md](product-specs/TEMPLATE.md).
2. Append to the progress log and decision log as you work — the plan is the
   system of record, not chat.
3. On completion, promote each load-bearing decision-log entry to a record in
   [decisions/](decisions/index.md), then move the file to
   `exec-plans/completed/`. Do not rewrite history; the logs are the value.
4. Leftover work discovered during execution goes to
   [exec-plans/tech-debt-tracker.md](exec-plans/tech-debt-tracker.md).

Stale active plans (old `Last-updated:`) are flagged by
`scripts/check-docs.mjs`; missing `Spec:` headers and cited AC ids the spec
does not define by `scripts/check-specs.mjs --lifecycle`.
