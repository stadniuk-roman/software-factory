# Security policy

## Supported versions

Only the latest release of `sf-harness` gets security fixes. Upgrade with `pnpm add -D -E sf-harness@latest` and
`sf init --update`.

## Reporting a vulnerability

Do not open a public issue. Report it privately through GitHub:
**Security → Report a vulnerability** on this repository
([direct link](https://github.com/stadniuk-roman/software-factory/security/advisories/new)).

Include the `sf --version` output, the steps or tool call that shows the problem, and what an attacker gains. This is
a small project maintained on a best-effort basis; reports are answered as soon as possible. Once a fix is released, the
advisory is published with credit, unless you ask otherwise.

## What counts

In scope:

- A way for an agent's tool call to get past a rule in `harness.guard.json` that should have blocked or asked, for
  example pushing `main`, reading a file listed in `sensitivePaths` or editing a protected file.
- `sf` itself leaking a secret: into its output, a log, a file it writes, or a pull request it reads.
- Code execution or file writes outside the repository when running `sf` commands on untrusted input.
- A problem in the published npm package (unexpected files, install scripts, dependencies).

Out of scope:

- A determined or compromised agent getting past the guard. The guard is a seatbelt for common mistakes, not a sandbox
  (see [What it is, and what it is not](README.md#what-it-is-and-what-it-is-not)). A plain tool call that a rule should
  catch and does not is in scope, as above.
- Agents other than Claude Code, which the agent guard does not cover.
- Problems in Claude Code, Node, npm or GitHub themselves: report those to their maintainers.
