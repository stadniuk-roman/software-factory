---
title: 'software-factory on its own harness'
type: 'chore'
created: '2026-12-03'
status: 'draft'
route: 'dispatch'
review_loop_iteration: 0
---

## Intent

As the owner, I want this repo installed with its own `sf init` and filled with `sf:harness`, so that the scaffold is
proven on the most agent-written repo and the gaps it shows become stories. Source: Story 7.10; design: [design](../../../design/software-factory.md).

## Tasks

1. Run `node packages/cli/bin/sf.mjs init --runner "node packages/cli/bin/sf.mjs"` (this repo runs sf from source).
   Keep existing files; apply the merge notes by hand.
2. Run `sf:harness`: ARCHITECTURE.md (layers: `packages/core/lib`, `packages/cli/commands`, `plugin/`, templates),
   `arch.config.json` domains, `docs/TESTING.md` rows, OWNERSHIP, METRICS owner and budget, RATCHET rows for the guard
   fixes (`ci-rerun`, `gate-integrity`, `testing-row-changed`).
3. Move `docs/design/` to `docs/design-docs/` with an index, or keep `docs/design/` and record the exception in
   AGENTS.md; pick one and write an ADR only if the choice is load-bearing.
4. `sf maturity --write`; every gap the report names that is not closed here becomes a backlog story.
5. Keep AGENTS.md within 120 lines.

**Acceptance Criteria:**

- Given this repo, when `sf verify --strict` runs in CI, then every row passes, including `check docs`, `check specs`, `check arch`.
- Given `sf maturity`, when it runs, then it reports S3 or names each blocking gap, and each gap has a story or a written reason.
- Given AGENTS.md, when `sf check docs` runs, then it is within 120 lines and links every new doc.

## Tests

CI on this repo; no new test file.
