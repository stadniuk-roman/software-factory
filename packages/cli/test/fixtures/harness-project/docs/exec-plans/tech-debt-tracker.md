# Tech Debt Tracker

Known debt, recorded so it gets paid continuously instead of accumulating.
Add an entry when you spot drift you cannot fix in the current change.
Remove the entry in the PR that fixes it.

Each entry must contain enough context for a future agent to act on it
without this conversation: file paths, what is wrong, what right looks like.

| ID | Recorded | Location | Problem | What right looks like |
|---|---|---|---|---|
| _example: TD-1_ | _2026-01-01_ | _src/billing/helpers.ts_ | _duplicated retry helper_ | _use shared util from src/lib/retry.ts_ |
