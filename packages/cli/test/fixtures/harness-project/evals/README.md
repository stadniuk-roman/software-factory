# Evals

Cases that test the prompts and skills in this repository against a pinned model.
A prompt change that makes the reviewer miss a known failure fails the pull request.

## Layout

```
evals/
  config.json
  <target>/cases/<case>/input.diff   (or input.md)
  <target>/cases/<case>/expected.json
```

`config.json` pins `model` and `maxTokens`, sets `minPassRate` (the share of cases that
must pass) and maps each `<target>` to the prompt file it tests (under `docs/prompts/`
or `.claude/skills/`). `expected.json` has the form:

```json
{ "mustMention": [{ "id": "weakened-assertion", "pattern": "weaken|loosen" }] }
```

A case passes when every `pattern` (a case-insensitive regex) matches the reply. The
model is called with the prompt as the system message and the input as the user
message, with no tools.

## Running

```
ANTHROPIC_API_KEY=... node scripts/run-evals.mjs
```

Runs call the API and cost tokens. Without the key the run is skipped. The workflow
`.github/workflows/evals.yml` runs them on pull requests that touch prompts, skills or
evals, and a failing run fails the job: the pass rate is a gate at `minPassRate`. The pass
rate lands in each run's job summary; read the run history as the trend (see
`docs/METRICS.md`).

## The bar comes from the base branch

The workflow runs the runner from the base branch and passes `--trusted <dir>`, the root of
a base-branch checkout. When that checkout has `evals/config.json`, `minPassRate`, `model`
and `maxTokens` come from it and the pull request's values are ignored. Every target the
base config names must still exist in the pull request's config with at least as many case
directories; otherwise the run fails naming the target and the counts. `--min-pass-rate`
can only raise the bar when `--trusted` is given. When the base branch has no config yet
(the first pull request adding evals), the pull request's config applies.

A pull request therefore cannot lower `minPassRate` or drop cases to get green. To lower
the bar or remove cases on purpose, make that change on the base branch first. A run is
limited to 100 cases; entries under `cases/` that are not directories are ignored.

## Adding a case

Every row in `docs/RATCHET.md` that was a review miss can become a case: put the failing
diff in `input.diff`, write the pattern a correct review would contain in `expected.json`.
The failure becomes a case, so it cannot return unnoticed.

A flaky case is fixed or deleted, never retried until green.
