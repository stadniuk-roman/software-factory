# Releasing

For maintainers. `sf-harness` and the plugin share one version. You need an npmjs.com account that owns the package.

1. **Bump in a pull request.** Set the same new version in `packages/cli/package.json` and
   `plugin/.claude-plugin/plugin.json` (a test fails when the two differ), and write the notes in
   `docs/releases/<version>.md`. Merge the pull request.
2. **Start from a clean `main`.** `git switch main`, pull, make sure `git status` is clean, then
   `pnpm install --frozen-lockfile`.
3. **Test.** `pnpm test`, then `node packages/cli/bin/sf.mjs verify --strict`. All green.
4. **Check the tarball.** Build it without publishing:

       (cd packages/cli && pnpm pack --pack-destination "$TMPDIR")
       tar -tzf "$TMPDIR"/sf-harness-<version>.tgz

   The tarball must hold `bin/`, `commands/`, `lib/`, `templates/`, `command-table.mjs`, `plugin/` and
   `.claude-plugin/` (its `prepack` copies the last two in), and its `package.json` must list no `dependencies`.
   `pnpm test` runs the same checks (`plugin.test.mjs`). To try the tarball, create a scratch repo, install it with
   `pnpm add -D -E file:<path to the tarball>`, then run `sf init` and `sf verify`.
5. **Publish.** Log in with `npm login`, then publish without `--no-git-checks`, so that a dirty tree or the wrong
   branch stops the release. If your account has two-factor authentication, add `--otp <code>`:

       (cd packages/cli && pnpm publish)

   The package is public (`publishConfig.access`). A version cannot be republished: if step 5 fails after the upload,
   fix forward with the next patch version.
6. **Tag.** Only after the publish succeeded: `git tag v<version>` on the released commit, then
   `git push origin v<version>`. Push the tag only; never push `main` (the guard blocks agents from it, and the bump
   already reached `main` through its pull request).
7. **Product repos.** Each bumps its pin in a pull request (a human step there: `package.json` is guard-protected) and
   runs `sf init --update`.

## Manual checklist after publishing

Do this on a machine that has never had the packages or an npm token (or in a fresh container or user account).

- [ ] `npm view sf-harness version` shows the new version.
- [ ] In a new empty git repo with a `package.json`, `pnpm add -D -E sf-harness` installs without a token, and
  `pnpm exec sf --version` prints the new version.
- [ ] `pnpm exec sf init --name demo --description "Release check"` runs, writes the scaffold and reports no errors.
- [ ] Start Claude Code in that repo, trust the folder, and check that the `sf` skills (`/sf:feature`, `/sf:harness`
  and the others) and the `reviewer` and `advisor` agents are listed, loaded from `node_modules/sf-harness`.
- [ ] Commit the scaffold, then `pnpm exec sf verify --strict` finishes with no failed row (fill any TODO row that
  `sf init` printed first).
