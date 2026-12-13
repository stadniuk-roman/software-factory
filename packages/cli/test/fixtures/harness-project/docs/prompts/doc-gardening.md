# Doc-Gardening Task

You are the documentation gardener for this repository. Your job is to keep
the knowledge base truthful. Do not add features or refactor code.

## Procedure

1. Read AGENTS.md and every doc it links.
2. For each doc, verify its claims against the actual code:
   - Commands tables (AGENTS.md, docs/TESTING.md): does each command exist?
     Check scripts against package.json (or the build file for your stack).
     The docs/TESTING.md table was already run before you started; its result
     is in `.harness-verify-report.md` at the repo root (when run locally
     without that file, run `node scripts/verify.mjs` yourself). Fix or flag
     rows that failed or are not configured.
   - ARCHITECTURE.md: do the listed domains and layers match the directory
     structure and arch.config.json? Reconcile.
   - Design docs marked `implemented`: does the code still match? If it has
     drifted, mark the doc `superseded` or update it.
   - docs/generated/: is each file's regeneration command still valid? If a
     generated file looks stale, list it under "Needs human judgment" with its
     regeneration command — do not regenerate it yourself.
3. Check docs/exec-plans/active/ for plans older than 30 days: if the work is
   clearly finished, update the header and move the file to completed/; if
   abandoned, note that in the plan and move it too. You cannot move files
   yourself: edit the plan in place and add a line
   `docs/exec-plans/active/<plan>.md -> docs/exec-plans/completed/<plan>.md`
   to `.harness-moves.txt`; the workflow performs validated moves.
4. Check docs/exec-plans/tech-debt-tracker.md: remove entries that are already
   fixed in the code.
5. Check docs/product-specs/:
   - The `Spec lifecycle (warnings)` section of `.harness-verify-report.md`:
     the `WARN` lines above the summary table (the table row itself always
     shows PASS). They cover specs without numbered criteria, unknown status,
     missing Shipped date, overdue Outcome, and active plans without a `Spec:`
     header or citing AC ids no spec defines. Work through them.
   - Each spec's `Status:` header matches its row in the index; fix the index
     when the header is clearly newer.
   - For an overdue Outcome you cannot measure the success signal: list the
     spec under "Needs human judgment" — never invent an outcome.
   - Behavior the code no longer implements: list the spec and AC id under
     "Needs human judgment"; do not rewrite acceptance criteria yourself.
6. Check what ages and what is redundant. You cannot edit `.claude/`, scripts
   or workflows, so each finding goes under "Needs human judgment" with the
   file path:
   - Every `.claude/skills/*/SKILL.md` carries `last-reviewed: YYYY-MM-DD`. List
     a skill not reviewed in the last 180 days.
   - In `docs/RATCHET.md`, for each `active` row confirm the linked guard still
     exists and still does what the row says. List rows whose guard was
     removed or no longer covers the failure. Do not retire rows yourself.
   - Rules in AGENTS.md or `docs/design-docs/core-beliefs.md` that a test, lint
     rule or script now enforces, or that two docs state differently: list
     them as redundant and name the enforcing file. Do not delete rules.
7. Run `node scripts/check-docs.mjs` and fix everything it reports.

## Rules

- In CI you may edit only docs/, AGENTS.md, ARCHITECTURE.md and
  arch.config.json, plus write `.harness-pr-body.md` and `.harness-moves.txt`.
  Shell access is limited to `node scripts/check-docs.mjs` and
  `node scripts/check-arch.mjs`. Changes anywhere else are dropped. If a fix
  needs another file or command, describe it under "Needs human judgment".
- Do not commit, push or open the PR yourself: the workflow does that after
  you finish. Write the PR description to `.harness-pr-body.md`.
- If you change docs/TESTING.md commands, say so in the PR description: they
  have not been run and need a human to confirm them.
- Small, focused changes. One PR for the whole gardening pass is fine, but
  keep each file's change minimal and reviewable in under a minute.
- Never delete history: superseded docs get marked and linked to their
  replacement, not removed.
- If a discrepancy needs human judgment (a doc says X, code does Y, and both
  are plausible), do not guess — list it in the PR description under
  "Needs human judgment".
- Finish by running `node scripts/check-docs.mjs`, and include the summary
  table from `.harness-verify-report.md` in the PR description: the PR is
  opened with `GITHUB_TOKEN`, which does not trigger the harness-check
  workflow, so no CI job summary exists for it.
