# Testing

`sf verify` runs every command in the table below, in order. A row whose command is not in backticks is reported as
unconfigured; CI runs `sf verify --strict`. New behavior gets a test; nothing talks to a real network in tests.

| Scope | Command |
|---|---|
| Docs integrity | `node packages/cli/bin/sf.mjs check docs` |
| Spec coverage | `node packages/cli/bin/sf.mjs check specs` |
| Story lifecycle | `node packages/cli/bin/sf.mjs check specs --lifecycle` |
| Unit tests | `pnpm test` |
