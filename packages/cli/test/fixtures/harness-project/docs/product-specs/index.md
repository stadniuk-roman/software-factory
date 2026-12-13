# Product Specs Index

Catalog of product specifications: user-facing behavior, acceptance criteria,
edge cases. Every spec in this directory must appear here with a status.
Statuses: `draft`, `approved`, `shipped`, `superseded`.

| Spec | Status | Summary |
|---|---|---|
| _none yet_ | | |

## Writing a spec

- Start from [TEMPLATE.md](TEMPLATE.md): why, users and flows, acceptance
  criteria, non-functional, out of scope, success signal.
- Describe behavior from the user's point of view; implementation lives in
  design docs.
- Number acceptance criteria `AC-1`, `AC-2`, … and make each checkable — an
  agent should be able to verify it against the running product. Exec plans
  (`Spec:` header) and PRs cite these ids; `scripts/check-specs.mjs --lifecycle`
  warns when a spec has none or a plan cites an id the spec lacks.
- User feedback that changes expected behavior updates the spec first,
  code second.

## Lifecycle

1. `draft` — being written; nothing is built against it yet.
2. `approved` — the owner agreed; exec plans may cite its criteria.
3. `shipped` — released. Add a `Shipped: YYYY-MM-DD` header. From here
   `scripts/check-specs.mjs` requires a test tagged `<spec>:AC-n` for every
   criterion not marked `[manual]`.
4. Within 30 days of shipping, fill the spec's Outcome section against its
   success signal (`check-specs.mjs --lifecycle` warns after that).
5. `superseded` — replaced; link the replacement.

Keep the `Status:` header and this index's row in sync; the docs checker
warns when they disagree.
