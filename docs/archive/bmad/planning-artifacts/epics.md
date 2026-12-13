# software-factory - Epics

Open work only; finished epics and stories are in git history. Each story below restates its story file, which stays the
source of truth.

## Epic 7: One harness engine (harness-starter folded into sf)

harness-starter's engine, tests, templates and installer live here; `sf init` installs and migrates. What is left is
below. [Design](../../../design/software-factory.md); decision:
[ADR 0002](../../../decisions/0002-sf-only-harness-engine.md).

### Story 7.8: sf:harness skill

As a team installing the harness,
I want the `/harness` skill (fill the scaffold with verified facts from the repo) in the `sf` plugin,
So that `sf init` is followed by real content, not placeholders.

**Acceptance Criteria:**

**Given** the plugin
**When** it loads
**Then** `sf:harness` is listed with a description that triggers on "add harness" and "harness this project".

**Given** the skill text
**When** every `sf <words>` in it is checked
**Then** each maps to a known command.

**Given** a repo with a harness-starter marker
**When** the skill's install step is read
**Then** it runs `sf init --migrate`, not `sf init`.

**Given** a small Node repo (manual)
**When** an agent runs `sf:harness`
**Then** `sf verify --strict` passes at the end and `sf maturity` reaches S3 after the owner fills the printed TODOs.

### Story 7.10: software-factory on its own harness

As the owner,
I want this repo installed with its own `sf init` and filled with `sf:harness`,
So that the scaffold is proven on the most agent-written repo and the gaps it shows become stories.

**Acceptance Criteria:**

**Given** this repo
**When** `sf verify --strict` runs in CI
**Then** every row passes, including `check docs`, `check specs`, `check arch`.

**Given** `sf maturity`
**When** it runs
**Then** it reports S3 or names each blocking gap, and each gap has a story or a written reason.

**Given** AGENTS.md
**When** `sf check docs` runs
**Then** it is within 120 lines and links every new doc.

### Story 7.11: Retire harness-starter

As a user of harness-starter,
I want its last release to point me to sf and refuse to install old engine copies,
So that nobody starts a new project on the drifting copy.

**Acceptance Criteria:**

**Given** harness-starter 3.5.0 (manual)
**When** `node init.mjs` runs without `--legacy`
**Then** it prints the sf commands and exits 1 without writing files.

**Given** the harness-starter repo (manual)
**When** its README is read
**Then** it points to software-factory, and the GitHub copy (if any) is archived.

**Given** this repo
**When** ADR 0002 is read
**Then** its status is `accepted` and the decisions index matches.
