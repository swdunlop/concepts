---
type: Architecture
title: "Read-Time Trust Boundary and OKF Package"
description: "How swdunlop.dev/concepts enforces human acceptance at read time, preserves OKF v0.3 frontmatter losslessly, and lints concept bundles."
tags: [okf, trust, architecture, lint]
generated: {by: "antigravity/gemini-4-neon", at: "2026-12-08T03:32:00Z"}
verified:
  - {by: "human:swdunlop", at: "2026-12-08T03:34:04Z"}
  - {by: "human:swdunlop", at: "2026-12-08T03:35:08Z"}
---

# Read-Time Trust Boundary and OKF Package

The core invariant of `concepts` is that **unproven agent-written documentation must never enter an agent's context as established fact**. Enforcement lives in the `okf` Go package (`swdunlop.dev/concepts/okf`) and is applied by default across every read path.

## Trust Model

Per [Open Knowledge Format v0.3](../open-knowledge-format.md) §5.3, `Document.Tier()` evaluates only *current* verification events—entries in `verified` whose timestamp is at or after `generated.at` (or all entries when `generated` is absent):

| Tier | Condition | Default read visibility |
|---|---|---|
| `human-reviewed` | At least one current verification with `by` prefixed `human:` | Shown in `list`, `search`, `show`, and generated `index.md` |
| `machine-confirmed` | Current verification(s) exist, none by `human:` | Hidden unless `-unverified` is passed |
| `unverified` | No current verification (or unparseable `generated.at`) | Hidden unless `-unverified` is passed |

- `okf.Accepted(doc)` requires `status != "deprecated"` and `Tier() == HumanReviewed`.
- When an agent edits a concept's meaning and advances `generated.at`, prior verifications remain in `verified` as audit history while `Tier()` drops back to `unverified` until a human re-accepts.
- `concepts/index.md` is generated solely from `Accepted` concepts so browsing the root index exposes only human-accepted knowledge.

## Lossless Frontmatter Round-Tripping

`okf.Document` holds frontmatter as a `yaml.Node` mapping rather than a Go `map[string]any`.

- Unknown keys (including `x-*` extension fields), key ordering, scalar styles, and YAML comments round-trip intact when `concepts verify` appends a verification event or `concepts index` rewrites `index.md`.
- `AppendVerified` converts a single-event `verified` mapping into a sequence and appends a flow mapping (`{by: "...", at: "..."}`) with double-quoted strings, preserving all earlier verification history.
- `okf` depends only on `go.yaml.in/yaml/v3` so other Go tools (such as `githead`) can embed it without transitive bloat.

## Strict Bundle Linting

`Bundle.Lint()` enforces stricter hygiene than base OKF so bundles stay factual and free of stale plans:

- Every `.md` file outside dot-paths, `index.md`, and `log.md` must parse and carry a non-empty `type`.
- `status` must be absent (`stable`) or `deprecated`—`draft` and unknown values are rejected.
- `superseded_by` requires `status: deprecated` and must point to an existing, non-deprecated concept inside the bundle.
- Current concepts cannot link to deprecated concepts; links must point at the `superseded_by` replacement.
- Prose outside fenced code blocks and inline code spans cannot contain `## Open` headings or `TODO`/`TBD`/`FIXME` markers.
- Internal links, `resource`, and `sources[].resource` paths that stay inside the bundle root must exist on disk; URLs, fragment-only links, scope descriptors, and paths escaping the bundle root are external (OKF §6) and are never read from disk.
- `Specification` concepts are exempt from prose and link checks because their bodies reproduce verbatim external standards.
- Only the bundle-root `index.md` may exist (declaring `okf_version: "0.3"` with a body matching `RenderIndex()`), and every `log.md` must omit frontmatter and use ISO 8601 `YYYY-MM-DD` level-2 headings.

## Pairing with Agent Skills

The repository ships three agent skills under `skills/` (`init-concepts`, `build-concepts`, `prune-concepts`) that mirror these invariants in agent workflow: scaffolding the bundle root, keeping concepts factual with human-only verification, and retiring dead wood via git-anchored prune markers or `deprecated` stubs.

See [Search Ranking](search-ranking.md) for how queries rank accepted concepts and [CLI JSON Output and Access Logging](../features/cli-json-and-access-log.md) for machine-readable output and access telemetry.

## Decisions

- **2026-12-06**: Kept `okf.Document` backed by `yaml.Node` and limited `okf` to a single external dependency (`go.yaml.in/yaml/v3`) so `concepts verify` never strips custom frontmatter or rewrites human prose.
- **2026-12-06**: Made `index.md` generation exclude unverified concepts and enforced exact `RenderIndex()` match in `Bundle.Lint()` so stale or unproven entries fail lint immediately.
