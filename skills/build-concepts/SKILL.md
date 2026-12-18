---
name: build-concepts
description: Write, amend, move, or verify concepts in a project's OKF v0.3 concept base (./concepts). Use when documenting accepted principles, observed research, or built architecture and features, when updating concepts as code lands, or when a human reviewer explicitly accepts pending concepts.
---

# Build concepts

Maintain `./concepts` as an Open Knowledge Format (OKF) v0.3 bundle (see `concepts/open-knowledge-format.md` when present in the repo, or `~/.agents/skills/init-concepts/references/open-knowledge-format.md`).

**Read the concepts a change touches before making it.** Read them through `concepts` (`concepts list`, `concepts search <query>`, `concepts show <id>`, `concepts list -grep <re>`), which shows only human-accepted concepts by default.

## Rules: proven and live

A concept documents **what is true and accepted**—accepted principles, observed research, and built architecture or features—and why. Nothing else.

- **Truth, not plans.** Document principles once decided, research once observed, and architecture or features once built. Never write a concept for unbuilt plans or speculative designs.
- **Human-accepted.** Tests passing is not proof; human acceptance is. A concept is proven while it carries a `verified` event by a `human:<id>` actor that is not older than its `generated.at` (OKF §5.3). An agent's new concept starts unverified, and any change in meaning bumps `generated.at` and makes it unverified again until a human re-accepts it.
- **Unproven is not authority.** `concepts/index.md`, `concepts list`, `concepts search`, and `concepts show` leave unverified concepts out. Reading one takes `-unverified`, and it is read as an unproven claim. Never cite an unverified concept as authority or as a reason against a change.
- **Live.** When code or architecture changes, update the affected concept in the same commit, or prune it. A concept describing code that no longer exists is dead wood regardless of its verification status.
- **Not speculative.** No `## Open` sections, no `status: draft`, no stubs for concepts not yet written, no `TODO`, `TBD`, or `FIXME` outside code, and no hedging ("later", "eventually", "we may"). `concepts lint` rejects the mechanical forms.
- **Rejected work is pruned.** When the human says a concept or behavior is wrong, fix whichever is wrong, or prune the concept. Never defend existing behavior with prose.

## Format and taxonomy (OKF v0.3)

- One UTF-8 Markdown file per concept with YAML frontmatter; `type` is the only required key. `title` and a one-sentence `description` are strongly encouraged—`description` is the snippet every survey and `index.md` line shows.
- **Starter `type` values** (non-exhaustive; OKF allows any domain type):
  - `Architecture` — system boundaries, data flow, invariants, component responsibilities
  - `Principle` — enduring design principles and guiding constraints
  - `Research` — empirical probes, benchmarks, protocol/tool observations, literature synthesis
  - `Feature` — built user-facing or system capabilities and their rationale
  - `Reference` — external behavior notes, formats, environment specifics
  - `Specification` — verbatim external standards (such as `open-knowledge-format.md`)
- **Directories**: organize organically as concepts accumulate (e.g., root-level when small; `architecture/`, `principles/`, `research/`, `features/` when enough concepts warrant grouping). Never create empty placeholder directories.
- **Reserved files**: `index.md` and `log.md` are never concepts.
  - Only the bundle-root `concepts/index.md` may exist. Its frontmatter (`okf_version: "0.3"`, `title`, `description`) is maintained by hand; its body is generated from accepted concepts by `concepts index`.
  - `concepts/log.md` has **no frontmatter** and records whole files created, deprecated, moved, or pruned under `## YYYY-MM-DD` headings (newest date first) with a bold verb: `**Created**`, `**Deprecated**`, `**Moved**`, `**Pruned**`.
- **Frontmatter formatting**:
  - Quote timestamps, actors, and values that look like numbers or booleans (e.g. `okf_version: "0.3"`).
  - Write `generated` and `verified` events as flow mappings: `{by: "...", at: "..."}`.
  - Name custom extension keys `x-<project>-<name>` (OKF §4.1).
  - When editing an existing concept, preserve unknown keys, unchanged values, and all prior `verified` history.

## Structure, links, and prose

- Favor structural markdown (headings, lists, tables, fenced code) over long prose.
- **No hard wraps**: write each paragraph and each list item on one line; never break lines at a column. Leave the wrapping of text you are not otherwise changing alone, so a diff shows only what changed in meaning; rewrap an existing concept only as a formatting change of its own.
- One concept per idea. A document that narrates several designs links to one concept per part rather than absorbing them.
- **Links**:
  - Body links are relative to the linking document (e.g., `[core](../architecture/core.md)`).
  - Frontmatter path fields (`superseded_by`, `resource`, `sources[].resource`) start with `/` from the bundle root (e.g., `/architecture/core.md`).
  - Link deliberately and let surrounding prose explain the relationship.
  - Link only to concepts that exist, and never link from a current concept to a deprecated one (link its `superseded_by` target instead).
  - Paths that leave the bundle root are external; prefer canonical URLs when available.
- **Say what the code cannot**: the why, external constraints, tradeoffs, and how parts fit. Cut what the code already says for itself.
- **No armor**: prose whose job is to defend current behavior against change is armor; delete it. Deletion test: if a passage can go without making the next change unsafe, cut it.
- **Experiments**: record concise counts/measurements, setup, and the lesson learned; cut the diary of getting there.
- **Decisions**: for `Architecture` or `Feature` concepts, a dated `## Decisions` section is useful for choices in force that are worth anchoring in time.
- **Sourcing**: write only what a source supports—the human's words, the code, observed output, or a cited reference. Record derived materials (papers, specs, PRs, URLs, sibling repos) as `sources:` entries (with `id`, `resource`, `title`), using `[^id]` footnotes for per-claim attribution when helpful. Never drop a URL the user introduces.
- **Voice**: when the user's own words become a concept, edits are mechanical rather than interpretive—preserve their wording with as little paraphrase as structure allows.

## Provenance and lifecycle

- **Agent attribution**: agent-written or agent-amended concepts carry `generated` using OKF §7 `<harness>/<model>`:
  ```yaml
  generated: {by: "<harness>/<model>", at: "2026-12-05T12:00:00Z"}
  ```
  Move `generated.at` **only** on a change in meaning; keep it unchanged for formatting, wording polish, or link repairs. Whenever a change in meaning moves `generated.at` past prior verifications, explicitly tell the user that acceptance has dropped.
- **Status**: `status` is absent (current/stable) or `deprecated` (OKF §5.4). Do not write `status: stable` unnecessarily; `status: draft` is rejected by lint.
- **Retiring or moving**:
  - Wholly replaced concept → deprecated stub with `status: deprecated`, `superseded_by: /path/to/replacement.md`, and a prune-marker body (via `prune-concepts`).
  - Partly replaced concept → prune the replaced part and link the replacement in prose.
  - Moved/renamed concept → `git mv`, leave a deprecated stub at the old path with `superseded_by` pointing to the new path, repoint every in-bundle link, keep `generated` and `verified` if meaning did not change, and log `**Moved**` in `concepts/log.md`.

## Checklist: writing or amending a concept

1. **Find the home.** Run `concepts list -unverified` to see every current concept, accepted or not. Amend an existing concept when the topic belongs there; create a new file only for a distinct idea.
2. **Write or amend.** Follow the rules above: `type`, `title`, honest `description`, `generated`, `sources` (when derived from references), no speculation.
3. **Preserve history.** Keep unknown frontmatter keys, unchanged values, and every existing `verified` entry. Bump `generated.at` only if meaning changed.
4. **Link and log.** Link a new concept from related concepts where appropriate (only to existing non-deprecated targets). Add a `**Created**` line to `concepts/log.md` under today's `## YYYY-MM-DD` heading.
5. **Square neighbors.** If this concept wholly or partly replaces an existing concept, retire or trim the old one via the `prune-concepts` skill.
6. **Index and lint.** Run:
   ```sh
   concepts index
   concepts lint
   ```
   Fix everything `concepts lint` reports.
7. **Commit** concept updates alongside the code or research they document.
8. **Ask for review.** Run `concepts pending` and tell the user which concepts await acceptance (noting any previously accepted concepts whose meaning changed).

## Checklist: when a human accepts concepts

Only when a human explicitly states in the current conversation which concepts they accept—never on inference, and never pulling `<id>` silently from git config or OS login:

```sh
concepts verify -by human:<id> <id>...
concepts lint
```

`concepts verify` appends the verification event (keeping history), leaves the body untouched, and regenerates `concepts/index.md`. Commit the verification. If the human rejects a concept instead, fix the code or the concept—whichever is wrong—or prune it.
