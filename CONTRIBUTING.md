# Contributing

Thanks for helping with `sf`. This file is for people; agents working in this repo read [AGENTS.md](AGENTS.md), which
holds the same rules in more detail.

## Before you start

- **Bugs and ideas go to an issue first.** Say what you ran, what you expected and what happened, with the `sf
  --version` output, your OS, Node version and package manager. For a feature, describe the problem before the fix.
- **Security problems do not go to an issue.** See [SECURITY.md](SECURITY.md).
- **Small fixes** (typos, docs, an obvious one-line bug) can go straight to a pull request.

## Set up

You need Node 22 or later, pnpm 10 and git, on macOS, Linux or WSL.

    pnpm install
    pnpm test
    node packages/cli/bin/sf.mjs verify     # the commands table in docs/TESTING.md

`.claude/settings.json` runs this repo's own guard from source. If you use Claude Code here, it will block pushes to
`main` and reading secrets, and ask before edits to the hook, the policy engine, `package.json` or the lockfile.

## Making a change

1. Work on a branch; `main` only changes through pull requests.
2. New behavior gets a test, and a bug fix gets a regression test. Tests never talk to a real network.
3. No runtime dependencies. Node built-ins first; a dependency needs a strong case in the issue.
4. No product-specific facts in shared code. Anything about a particular project comes from that project's config.
5. A load-bearing choice (a new default, a data shape, a dependency) gets a decision record in
   [docs/decisions/](docs/decisions/index.md).
6. User-facing changes update the [README](README.md) or [docs/reference/](docs/reference/commands.md) in the same
   pull request.

## Pull requests

Fill in the sections of the [pull request template](.github/pull_request_template.md): the `harness-check` workflow
reads them. Under **Implements**, name what the change delivers, for example the issue (`#42`), or write
`none: <reason>`.

CI runs `sf verify --strict`. Deleting or skipping tests, lowering a coverage threshold, weakening a workflow or
removing a row from `docs/TESTING.md` fails the check; removing assertions fails on the high risk tier and warns
elsewhere. A deliberate gate change needs the `gate-change-approved` label, and a pull request over the diff budget the
`large-pr-approved` label; only a maintainer applies them. Explain why in the description.

Keep a pull request to one change. Base it on `main`, not on another open branch.

## Releases

Maintainers release; the steps are in [docs/RELEASING.md](docs/RELEASING.md).

## License

By contributing, you agree that your contribution is licensed under the [MIT License](LICENSE).
