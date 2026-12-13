# software-factory

`sf` is a command line tool and a Claude Code plugin for repositories that AI agents write most of the code in. It
installs a docs tree, an `AGENTS.md` map, policies and a CI workflow into your repo, blocks risky agent tool calls
(pushing `main`, reading secrets, weakening tests), and checks every change before it is merged.

The package is `sf-harness` (the `sf` binary, its engine and the plugin), on the public npm registry. Installing needs
no token.

## What it is, and what it is not

It is:

- A scaffold: `sf init` writes `AGENTS.md`, `ARCHITECTURE.md`, `docs/`, `harness.guard.json`, `harness.review.json`,
  Claude Code settings and one GitHub Actions workflow (`harness-check`).
- A guard: a Claude Code hook that allows, asks about or blocks each tool call by the rules in `harness.guard.json`.
- A set of checks: `sf verify` runs the commands table in `docs/TESTING.md`; the check commands verify docs, import
  rules, risk tier, pull request descriptions and lowered quality gates.
- A plugin of task skills (`sf:feature`, `sf:bugfix`, ...) and two review agents.

It is not:

- Language-neutral. `sf` is a Node program and the scaffold assumes a Node project with a `package.json` and an npm,
  pnpm or yarn lockfile. It runs checks you list in `docs/TESTING.md`, so those can drive other languages, but the
  repo still needs Node.
- CI-neutral. The workflow is GitHub Actions; `sf metrics` and the PR checks read GitHub data. Other CI systems can run
  `sf verify` themselves.
- Guarding other agents. The agent guard is a Claude Code hook. Other tools get only the git hooks
  (`sf init --git-hooks`) and the CI checks.
- A sandbox. The guard is a seatbelt that catches common mistakes; it does not stop a determined or compromised agent.
- Available on native Windows. macOS, Linux and WSL are supported.

## Prerequisites

- Node 22 or later.
- git, and a repository (`git init` first; `sf init` warns outside one).
- npm, pnpm or yarn. `sf init` picks the runner from the lockfile (`pnpm exec`, `yarn`, or `npx --no-install`).
- Claude Code, to use the plugin and the agent guard.
- A GitHub repository for the CI workflow. `gh` is optional: `sf metrics` uses it for pull request figures.

## Quick start

In the root of your repository, in your own terminal (an agent's attempt to add or change `sf-harness` makes the guard
ask you first):

1. Install and initialise. With pnpm:

       pnpm add -D -E sf-harness
       pnpm exec sf init

   With npm, use `npm install -D -E sf-harness` and `npx --no-install sf init`; with yarn, `yarn add -D -E
   sf-harness` and `yarn sf init`.
   - In a terminal, `sf init` is guided: it asks for the name, the description, the model preset and agent teams
     (arrow-key menus), shows what it will add and keep, and asks before writing anything. It ends with the next
     steps; press `c` to copy the install command.
   - In a script or CI, pass `--name <name> --description "<one line>"`: no questions, plain output.

   Check the installed version with `pnpm exec sf --version`. A package manager with a release-age policy (pnpm 12
   was seen doing this) can install an older `sf-harness` for about a day after a release; name the version to get
   the new one, for example `pnpm add -D -E sf-harness@<version>`.

2. Install the dependencies again if `sf init` asked for it, then restart Claude Code in the repo and trust the folder.
   `.claude/settings.json` enables the `sf` plugin and the guard.
3. In Claude Code, run `/sf:harness`. It fills `AGENTS.md`, `ARCHITECTURE.md` and `docs/OWNERSHIP.md` with facts it
   checks in your code.
4. Open `docs/TESTING.md`. Rows for tests, lint and type check are filled from your `package.json` script names; fill
   or delete the rest, because CI runs `sf verify --strict` and fails on a row that is not configured.
5. Run `sf verify` (`pnpm exec sf verify`). In a terminal, the results are colored and a failure names the failed
   rows. When it passes, commit the result and open a pull request. The
   `harness-check` workflow runs on it.

On GitHub, add the labels `large-pr-approved` and `gate-change-approved` (only maintainers apply them), fill in
`.github/CODEOWNERS`, and require the `harness-check` status check and Code Owners review.

`sf init` is safe to rerun: it never overwrites a file you own. Details of every command and file are in the
reference:

- [Commands](docs/reference/commands.md): flags, exit codes, environment variables.
- [Configuration files](docs/reference/config.md): `harness.guard.json`, `harness.review.json`, `harness.models.json`, `.sf-harness.json`,
  `arch.config.json`.
- [Plugin](docs/reference/plugin.md): the skills and agents.
- [Design](docs/design/software-factory.md) and [decisions](docs/decisions/index.md): how it is put together and why.

## Upgrading

1. Read the [release notes](docs/releases/1.0.0.md) for the version you are moving to.
2. Bump the pin in `package.json` (`sf-harness`, exact version) and install, in your own terminal. The CLI and plugin
   versions move together; there is nothing else to pin. Name the version in the install command (`sf-harness@<version>`)
   and check `sf --version` afterwards: a release-age policy can keep an older one for about a day.
3. Run `sf init --update`. It refreshes the workflow you have not edited (the hash is in `.sf-harness.json`), keeps an
   edited one and says so, adds missing files, and lists template changes to files you own as "merge by hand" notes.
   `--update --force` replaces an edited workflow after saving a `.bak`. In a terminal it first shows what it will add,
   update, remove and keep, and asks `Update?`.
4. Run `sf verify --strict`, commit, and open a pull request.

From a release before 1.0.0, which installed `@stadniuk-roman/sf` from GitHub Packages, the release notes list the
steps; `sf init --update` names each stale file and changes none of them.

## Troubleshooting

**The install fails.**
- `404 Not Found` for `sf-harness`: check the name (it is `sf-harness`, not `sf`) and that your registry reaches
  npmjs.com. A leftover `@stadniuk-roman:registry` or `npm.pkg.github.com` line in `.npmrc` or `.yarnrc.yml` from the
  old GitHub Packages install can redirect or fail the request; remove it.
- `401` or `403`: a registry or proxy in your npm configuration needs credentials; the public package does not.
- `Unsupported engine`: upgrade to Node 22 or later.
- In CI, the seeded workflow reads no secret. If your own workflow sets `NODE_AUTH_TOKEN` for sf, remove it.

**The guard blocks a command or an edit.** The message names the rule and the path or command. There are three
outcomes: `deny` (blocked; Claude Code shows the reason), `ask` (Claude Code asks you to confirm) and allow.
- A block on a secret path (`.env`, `*.pem`, `secrets/`) means the agent must not read it. Name variables in
  `.env.example` instead.
- An `ask` on `harness.guard.json`, `.claude/`, workflows, `package.json`, the lockfile or `.npmrc` is by design:
  these files can switch the guard off. Confirm it yourself, or make the change in your own terminal.
- Pushing `main`, force pushing, `--no-verify`, `curl | sh` and `rm -rf /` are blocked by built-in rules, and the
  blocks are intended: a human runs that step in their own terminal. A change to `harness.guard.json` (see
  [configuration](docs/reference/config.md); validate it with `sf check docs`) is a reviewed pull request that changes
  the policy for everyone, not a way to get one command through.
- A guard file with a mistake makes the guard ask on every call. `sf check docs` prints the problems.

**`sf` is missing, and every tool call says "The sf guard could not run".** The hook runs `sf` from your
dependencies and blocks every call when it cannot, including an install run by the agent. Run the package manager's
install in your own terminal, then retry.

**The plugin is not loaded.** Run the install before starting Claude Code, restart it, and trust the folder.
`.claude/settings.json` must contain the `extraKnownMarketplaces` and `enabledPlugins` entries from the template
(`packages/cli/templates/harness/.claude/settings.json` in this repo; `sf init` prints a merge note when it kept an
existing file).

**With yarn, the hook runs the wrong thing.** A `package.json` script named `sf` shadows the binary; rename the script.

**`sf init` refuses a harness-starter 3.x install.** Migrate first with `@stadniuk-roman/sf` 0.9.x from GitHub Packages (that install needs a token).

## Contributing

This repository is the source of `sf`. Issues and pull requests are welcome: start with
[CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

    pnpm install
    pnpm test
    node packages/cli/bin/sf.mjs verify     # the commands table in docs/TESTING.md

Layout:

- `packages/cli` (`sf-harness`): `bin/sf.mjs`, the commands, `lib/` (policy engine, checks, scaffold logic, metrics) and
  the templates `sf init` writes.
- `plugin/`: the task skills and the `reviewer` and `advisor` agents (shipped inside the CLI package).
- `docs/`: design, decisions, reference, release notes; history under `docs/archive/`.

Releases: [docs/RELEASING.md](docs/RELEASING.md). `.claude/settings.json` runs this repo's own guard from source, with
[harness.guard.json](harness.guard.json).

MIT licensed.
