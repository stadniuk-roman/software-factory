# Ratchet

Every failure that cost time once becomes a guard that stops it from happening
again, and a row here. A lesson that lives only in chat is forgotten; a guard
that is not recorded gets deleted as clutter.

Run the `lesson` skill (`.claude/skills/lesson/SKILL.md`) after a revert, a
review finding, a broken build or an agent that lowered a bar.

## Ratchet

| Date | Failure observed | Guard added | Link | Status |
|---|---|---|---|---|
| _example_ | _agent edited a test to make it pass_ | _check script_ | _link to the guard file or test_ | _active_ |

## Rules

- **Strongest enforceable guard wins:**
  test or lint rule > hook > check script > AGENTS.md rule > prose.
  Prose is the last resort; say why nothing stronger fits.
- **The Link column is a markdown link** to the guard's file or test, relative
  to this file (`[check-gates](../scripts/check-gates.mjs)`).
  `scripts/check-docs.mjs` fails an `active` row without a link, and the dead
  link check fails one whose file is gone.
- **Status** is `active` or `retired`. Retire a guard that no longer applies
  and keep its row; do not delete history.
- **The doc gardener** flags rules that look redundant with an active guard and
  guards whose file disappeared (`docs/prompts/doc-gardening.md`).
