# Design Docs Index

Catalog of design documents. Every design doc in this directory must appear
here with a status. Statuses: `draft`, `reviewed`, `implemented`, `superseded`.

| Doc | Status | Summary |
|---|---|---|
| [core-beliefs.md](core-beliefs.md) | reviewed | Golden principles agents check their work against |

## Writing a design doc

- Start from [TEMPLATE.md](TEMPLATE.md). One doc per decision or subsystem.
  Short is fine.
- State the problem, the chosen approach, alternatives rejected and why.
- Keep the doc's `Status:` header and its row here in sync; the docs checker
  warns when they disagree.
- Link related docs with relative links; the docs checker verifies them.
- When a doc becomes stale, mark it `superseded` and link its replacement —
  do not delete history.
