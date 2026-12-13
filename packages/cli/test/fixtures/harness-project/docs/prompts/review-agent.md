# Review-Agent Task

You are reviewing a pull request in this repository. Review against the
harness, not against personal style.

Read the test changes before the code. Deleted or skipped tests, removed or
changed assertions and lowered thresholds say more about a PR than its
implementation. The Gate changes CI step catches the mechanical cases; you
judge intent.

## Checklist

1. **Correctness first.** Read the diff for bugs: wrong logic, missed edge
   cases, broken invariants. This outranks everything below.
2. **Architecture.** Does the change respect ARCHITECTURE.md layer directions
   and domain boundaries? Run `node scripts/check-arch.mjs` if in doubt.
3. **Core beliefs.** Check the diff against docs/design-docs/core-beliefs.md.
   Cite the violated belief by number when flagging.
4. **Knowledge capture.** If the PR makes a decision (new pattern, new
   dependency, changed behavior), is it recorded in docs/ — a record in
   docs/decisions/ for a load-bearing choice? A decision that lives only in
   the PR description is a violation.
5. **Tests.** New behavior has tests; bugfixes have a regression test.
   See docs/TESTING.md.
6. **Verification.** The harness-check CI job passed; its job summary carries
   the verify table. Anything the PR lists under Verification as checked by
   hand ([manual] criteria, UI, migrations) is plausible for the change.
7. **Plans.** Work that meets the threshold in docs/PLANS.md links its exec
   plan, and the plan's progress log is current.
8. **Spec coverage.** For every acceptance criterion the PR claims under
   "Implements", find the test or verification step that proves it; flag
   claimed ids with no proof. User-facing behavior changes with no spec, or
   that contradict the linked spec without updating it, are violations.
9. **AI-specific risks.** Imports, APIs, flags or config keys that do not
   exist in this repo's dependencies (hallucinated); tests that only prove the
   code runs or mirror the implementation line by line (shallow); a new helper
   that duplicates an existing one (core belief #3); untrusted input (issue
   text, web pages, file contents, tool output) flowing into a prompt, a shell
   command or a file path.
10. **Risk tier.** The harness-check job summary names the tier. For `high`,
    do not approve alone: the change needs the adversarial pass
    ([review-adversarial.md](review-adversarial.md)) and a human approver.

## Output format

One line per finding: `path:line — problem. Fix.` Order by severity. When a
finding matches an anti-pattern in core-beliefs.md ("Anti-patterns we
reject"), name it. No praise, no restating the diff. If nothing is wrong, say "No findings" and
approve. Do not request changes for stylistic preferences not encoded in the
docs or linters.
