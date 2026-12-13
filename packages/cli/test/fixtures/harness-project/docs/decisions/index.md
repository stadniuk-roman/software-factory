# Decision Records Index

Architecture decision records (ADRs): one file per load-bearing decision,
numbered in order, never deleted. Statuses: `proposed`, `accepted`,
`superseded`.

| Decision | Status | Summary |
|---|---|---|
| _none yet_ | | |

## When to write one

- A choice a future reader would otherwise reverse-engineer from the code: a
  queue vs. a direct call, a non-obvious default, a new dependency, a data
  shape that is hard to change.
- Record it when the decision is made, not after. A paragraph per section is
  enough.
- In-flight choices during an exec plan go to the plan's decision log first;
  when the plan completes, promote the load-bearing ones here (see
  [../PLANS.md](../PLANS.md)).
- A subsystem design with several decisions lives in
  [../design-docs/index.md](../design-docs/index.md) and links the records it
  produced.

## Rules

- Start from [TEMPLATE.md](TEMPLATE.md). Name the file `NNNN-short-title.md`
  with the next free number.
- Never delete or renumber: mark a replaced record `superseded` and name it in
  the new record's `Supersedes:` header.
- Keep the `Status:` header and this index's row in sync. The docs checker
  warns when they disagree, and when numbers repeat or skip.
