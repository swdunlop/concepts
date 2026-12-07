---
name: init-concepts
description: Initialize a project with an Open Knowledge Format (OKF) v0.3 concept base in ./concepts and create or surgically update AGENTS.md with instructions for reading, writing, verifying, and pruning it. Use when bootstrapping a project's concept base, upgrading an existing ./concepts directory to OKF v0.3, or adding/updating concept-base instructions in AGENTS.md.
---

# Initialize a concept base

Set up `./concepts` as a living Open Knowledge Format (OKF) v0.3 bundle describing the project's accepted principles, observed research, and built architecture/features, and wire `AGENTS.md` to use it through the `concepts` CLI and the `build-concepts` / `prune-concepts` skills.

## Steps

### 1. Ensure the `concepts` CLI is installed

Check whether `concepts` is available on `PATH`:

```sh
command -v concepts
```

If it is missing, install it with Go:

```sh
go install swdunlop.dev/concepts@latest
```

If `$(go env GOPATH)/bin` is not on `PATH`, mention that to the user so they can add it.

### 2. Confirm project metadata

Inspect existing repo files (`README.md`, `AGENTS.md`, `concepts/index.md`, `go.mod`, `package.json`, `Cargo.toml`, `pyproject.toml`, etc.) to infer defaults, then confirm anything not already stated by the user:

- **Bundle title**: e.g., `"<Project> concepts"`
- **Bundle description**: one honest sentence describing the bundle's scope (architecture, principles, observed research, and built behavior of `<Project>`)
- **Human reviewer actor (optional)**: whether to record a specific `human:<id>` in `AGENTS.md` (for example `human:alice`) or keep `AGENTS.md` generic (`human:<id>`). Never infer a `human:<id>` silently from `git config` or OS login.

### 3. Scaffold or upgrade `./concepts/`

Create or update only these foundational bundle files:

1. **`concepts/index.md`**
   - If missing, create with OKF v0.3 bundle-root frontmatter:
     ```markdown
     ---
     okf_version: "0.3"
     title: "<Bundle title>"
     description: "<One-sentence description>"
     ---
     ```
   - If it already exists, keep existing custom frontmatter keys, ensure `okf_version: "0.3"` is set, and let `concepts index` render the body.
2. **`concepts/open-knowledge-format.md`**
   - If missing (or an older OKF version), copy the verbatim v0.3 specification from this skill's `references/open-knowledge-format.md`:
     ```sh
     cp ~/.agents/skills/init-concepts/references/open-knowledge-format.md concepts/open-knowledge-format.md
     ```
   - Leave it **unverified**; never fabricate a `verified:` entry.
3. **`concepts/log.md`**
   - If missing, create with **no frontmatter** (OKF §9), `# Concepts Update Log`, today's `## YYYY-MM-DD` heading, and an initialization entry:
     ```markdown
     # Concepts Update Log

     ## YYYY-MM-DD
     * **Created** the bundle: root index, update log, and OKF v0.3 specification.
     ```
   - If it already exists, prepend an entry under today's `## YYYY-MM-DD` heading only if files were added or upgraded.

Do **not** create empty placeholder subdirectories (`architecture/`, `principles/`, `research/`, `features/`). Subdirectories are created organically as concepts accumulate.

Do **not** survey the codebase to invent or draft seed concepts during initialization. Concept authoring belongs to the `build-concepts` skill.

### 4. Generate the index and lint the bundle

```sh
concepts index
concepts lint
```

- On a fresh bundle with no human-verified concepts yet, `concepts index` writes an empty body under the generated-file notice and `concepts lint` passes cleanly.
- If `./concepts/` already contained concepts and `concepts lint` reports issues (missing `type`, broken links, `status: draft`, stale `index.md`, invalid `log.md` date headings, etc.), report them clearly and confirm with the user before altering existing concept prose.

### 5. Create or surgically update `AGENTS.md`

- **If `AGENTS.md` does not exist**: create it with a short `# <Project>` heading (and a 1–2 line description if known from the repo) followed by the `## Knowledge` section below.
- **If `AGENTS.md` already exists**: add a `## Knowledge` section—or update an existing `## Knowledge` / concept-base section idempotently—while preserving every other section and instruction untouched.
- **Scope discipline**: keep the added/updated section strictly about `./concepts`. Do not add unrelated workflow conventions (such as `TODO.md`, git branching, or language-specific commands).
- **`CLAUDE.md`**: if a `CLAUDE.md` exists and is not symlinked or pointing to `AGENTS.md`, leave it untouched and note its presence in your report so the user can decide what to do with it.

Use this `## Knowledge` template (replacing `human:<id>` with the confirmed reviewer actor if the user chose one):

```markdown
## Knowledge

`concepts/` is an [Open Knowledge Format](concepts/open-knowledge-format.md)
bundle (v0.3): a living record of the architecture, principles, observed
research, and built behavior of this project, **as accepted by a human
reviewer**, and why. Not plans, not speculation.

- **Read it through `concepts`** (`concepts list`, `concepts search <query>`,
  `concepts show <id>`, `concepts list -grep <re>`). It shows only concepts
  with a current human verification (`verified` by `human:<id>` at or after
  `generated.at`). Reading the rest takes `-unverified`, and what it shows is
  an unproven claim: never cite one as established design or for/against a
  change. Read the concepts a change touches before making it.
- **Write or amend it**: use the `build-concepts` skill. Concepts document
  accepted principles, observed research, and built architecture or
  features—never plans, stubs, `status: draft`, `## Open` sections, or
  `TODO`/`TBD`/`FIXME`. New or meaningfully changed concepts start
  unverified (`concepts pending` lists them); record acceptance with
  `concepts verify -by human:<id> <id>...` only on explicit confirmation
  in conversation.
- **Retire dead wood**: use the `prune-concepts` skill. Cut outdated,
  superseded, or defensive ("armor") text with a git-commit prune marker;
  a concept another replaces stays as a `status: deprecated` stub with
  `superseded_by`.
- **Keep it clean**: run `concepts index` and `concepts lint` after any
  change to `concepts/`.
```

### 6. Report and surface pending review

Summarize:
- Files created or updated (`AGENTS.md`, `concepts/index.md`, `concepts/log.md`, `concepts/open-knowledge-format.md`)
- Output of `concepts lint` and `concepts pending`
- Whether an unlinked `CLAUDE.md` was found

Ask whether the user wants to accept `open-knowledge-format` now (running `concepts verify -by human:<id> open-knowledge-format` only after they explicitly confirm).
