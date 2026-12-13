# Ownership

Who answers for each load-bearing part of the system. An agent that changes a
part asks its owner (or the owner reviews the change); a part with no owner is
a risk. Owners are people or teams, not agents.

`{{RUN}} sf check risk` warns about every file in a `high` tier path
(`harness.review.json`) that no row below covers, once the table has a row.

## Owners

| System | Owner | Paths | Decision record |
|---|---|---|---|

## Rules

- **One row per load-bearing system**, with a human owner and the path globs it
  covers (harness.guard.json syntax, in backticks, comma separated).
- **The owner is a reviewer of last resort**: mirror the rows in
  `.github/CODEOWNERS` so GitHub requests their review.
- **The decision record column** links the document an agent reads before changing
  the system; use a relative markdown link, or leave it as `none`.
- Start with the harness files: `/.github/workflows/`, `/.claude/`,
  `/harness.guard.json`, `/harness.review.json` and `CODEOWNERS`.
