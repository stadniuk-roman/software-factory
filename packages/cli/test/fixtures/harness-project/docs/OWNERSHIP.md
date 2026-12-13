# Ownership

Who answers for each load-bearing part of the system. An agent that changes a
part asks its owner (or the owner reviews the change); a part with no owner is
a risk. Owners are people or teams, not agents.

`node scripts/check-risk.mjs` warns about every file in a `high` tier path
(`harness.review.json`) that no row below covers.

## Owners

| System | Owner | Paths | Design doc |
|---|---|---|---|
| Harness guardrails: hooks, CI gates, review and guard config | @OWNER | `/scripts/`, `/.github/workflows/`, `/.claude/`, `/docs/MATURITY.md`, `/harness.guard.json`, `/harness.review.json`, `/.cursorignore`, `CODEOWNERS` | [SECURITY.md](SECURITY.md) |
| _example: payments_ | _@payments-team_ | _`payments/`_ | _design-docs/payments.md_ |

## Rules

- **One row per load-bearing system**, with a human owner and the path globs it
  covers (harness.guard.json syntax, in backticks, comma separated).
- **The owner is a reviewer of last resort**: mirror the rows in
  `.github/CODEOWNERS` so GitHub requests their review.
- **The design doc column** links the document an agent reads before changing
  the system; use a relative markdown link, or leave it as `none`.
- Replace `@OWNER` with a real name before relying on this file.
