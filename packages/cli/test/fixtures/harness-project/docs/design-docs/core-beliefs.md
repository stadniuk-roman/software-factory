# Core Beliefs

Golden principles for this codebase. Subjective but mechanical: each one is
phrased so an agent can check its own work against it. Edit for your project;
delete what you disagree with. Keep each belief to a few lines.

## 1. Knowledge lives in the repo or it does not exist

Decisions from chat, review threads, or meetings are invisible to agents and
future contributors. Every decision that shapes code lands in `docs/`: a
[decision record](../decisions/index.md) for a single load-bearing choice, a
design doc for a subsystem, the exec plan's decision log while work is in
flight.

## 2. Validate at boundaries, not opportunistically

Parse and validate data where it enters the system (API edge, queue consumer,
file import). Inside the boundary, trust the types. No defensive re-validation
scattered through business logic — an agent working on guessed shapes is a bug
factory.

## 3. Shared utilities over one-off helpers

Before writing a helper, look for an existing one. Invariants (concurrency
limits, retry policy, telemetry) stay centralized. A duplicated helper is tech
debt: record it in the tracker if you cannot fix it now.

## 4. Boring dependencies

Prefer stable, composable, well-documented libraries that can be fully
reasoned about from inside this repo. For small subsets of functionality, a
local, fully-tested implementation integrated with our telemetry often beats a
generic package with opaque behavior.

## 5. Error messages are remediation instructions

Lint rules, assertion failures, and CI errors are read by agents mid-task.
Write them as instructions for fixing the problem, not as descriptions of it.

## 6. Correct, maintained, and legible beats stylish

Code must be correct, covered by tests, and readable for future agent runs.
Human stylistic preferences beyond that are captured here or in lint rules —
not enforced ad hoc in review.

## 7. Pay tech debt continuously

Small, frequent cleanup PRs over painful bursts. When you spot drift from
these beliefs, either fix it in a focused change or record it in
[../exec-plans/tech-debt-tracker.md](../exec-plans/tech-debt-tracker.md).

## Anti-patterns we reject

Reviews cite these by name. Each has the fix next to it.

- **Shipping without a spec.** User-facing behavior with no numbered
  acceptance criteria cannot be checked. Write the spec first
  ([product-specs](../product-specs/index.md)).
- **Accepting output unread.** Merging agent output nobody read and nobody can
  explain. Read the diff, starting with the tests; if you cannot explain a
  change, do not merge it.
- **Recycling prompts blindly.** Reusing a prompt or skill that worked once
  without checking it still fits the task, the model and the repo. Re-read it
  before use and fix it in place when it is wrong.
- **Rubber-stamping under deadline.** Approving because the clock is running.
  Shrink the PR or defer the change; do not shrink the review.
