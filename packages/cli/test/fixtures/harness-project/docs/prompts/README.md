# Agent Prompts

Reusable prompts for background and review agents. Kept in the repo so they
version with the code they operate on.

| Prompt | Purpose | Used by |
|---|---|---|
| [doc-gardening.md](doc-gardening.md) | Scan docs for drift against code, open fix PRs | `.github/workflows/doc-gardening.yml` (scheduled) |
| [review-agent.md](review-agent.md) | Review a PR against the harness rules | manual or CI-triggered agent review |
| [review-adversarial.md](review-adversarial.md) | Second, skeptical review of `high`-risk PRs; run on a different model or tool | manual or CI-triggered agent review |
