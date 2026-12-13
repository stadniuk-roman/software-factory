---
title: 'Retire harness-starter'
type: 'chore'
created: '2026-12-03'
status: 'draft'
route: 'dispatch'
review_loop_iteration: 0
---

## Intent

As a user of harness-starter, I want its last release to point me to sf and refuse to install old engine copies, so
that nobody starts a new project on the drifting copy. Source: Story 7.11; design: [design](../../../design/software-factory.md).

## Tasks

In the harness-starter repo (linked here):

1. Release 3.5.0: README top section "Moved to sf" with the `sf init` and `sf init --migrate` commands; `init.mjs`
   prints the same and exits 1 unless `--legacy` is passed; the `harness` skill points to `sf:harness`.
2. `.claude-plugin/plugin.json` description starts with "Deprecated: use the sf plugin".
3. If harness-starter was pushed to GitHub, archive that repo; otherwise tag the final commit `v3.5.0` and stop
   developing it. [manual]

In this repo:

4. Remove mentions that describe harness-starter as current; keep the design and ADR as history; set ADR 0002 to
   `accepted` and update the decisions index.

**Acceptance Criteria:**

- Given harness-starter 3.5.0, when `node init.mjs` runs without `--legacy`, then it prints the sf commands and exits 1 without writing files. [manual]
- Given the harness-starter repo, when its README is read, then it points to software-factory, and the GitHub copy (if any) is archived. [manual]
- Given this repo, when ADR 0002 is read, then its status is `accepted` and the decisions index matches.

## Tests

`sf check docs` (index status agrees with the ADR); the rest is manual.
