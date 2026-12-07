---
name: prune-concepts
description: Prune dead wood from a project's OKF v0.3 concept base (./concepts)—cut outdated, superseded, speculative, or defensive passages and leave a one-line marker naming the git commit that last held them; convert wholly replaced concepts into OKF deprecated stubs with superseded_by, or delete uncited obsolete files. Use when asked to prune, garbage-collect, trim, retire, or deprecate concepts.
---

# Prune concepts

A concept base is read before every change, so every stale passage in it steers work toward a design or assumption that no longer holds. Pruning removes that text from the working tree and leaves a marker in its place. The marker says something was here and where git keeps it; it does **not** restate what the text claimed. Git is the archive; the working tree holds only what is true now, plus deprecated stubs that forward readers from a retired concept's path to its replacement.

Scope is the argument: a file, a directory, or by default the whole concept base, `concepts/`. External reference specifications such as `concepts/open-knowledge-format.md` (`type: Specification`) are never pruned.

## The marker

A passage or section cut from a file that stays:

```markdown
> Pruned 2026-12-05 at a522c54: the retry queue and its backoff probes; the scheduler replaced them.
```

A whole concept that another replaces becomes a **deprecated stub** (OKF §5.4): it keeps its path so external references still land and readers are forwarded to the replacement. The stub keeps `type`, `title`, any `generated` and `verified` history, updates `description`, and gains `status: deprecated` and `superseded_by`; its body is only the marker:

```markdown
---
type: Architecture
title: "Retry Queue"
description: "Retired; the scheduler replaced it."
generated: {by: "harness/model", at: "2026-11-02T10:00:00Z"}
status: deprecated
superseded_by: /architecture/scheduler.md
---
> Pruned 2026-12-05 at a522c54: the retry queue and its backoff rules; the scheduler replaced them.
```

Record whole-file retirements in `concepts/log.md` under today's `## YYYY-MM-DD` heading (newest date first):

```markdown
* **Deprecated** at a522c54: architecture/retry-queue.md, the retry queue and its backoff rules; superseded by architecture/scheduler.md.
* **Pruned** at a522c54: research/spike-notes.md, the storage spike's notes; nothing replaced them and nothing cites them.
```

Marker rules:
- **Date**: the day of the prune, ISO `YYYY-MM-DD`.
- **Hash**: `git rev-parse --short HEAD` taken before any edit—the last commit that still holds the removed text. Every marker in one prune uses the same hash.
- **After the colon**: the topic removed, then why it is dead, in one line of at most ~25 words.
- **Name the topic, never the content.** A marker that restates the removed rule, lesson, count, or decision is dead wood in shorter form. "The retry queue and its probes" is a marker; "the retry queue stalled under load" is not.

## What is dead

Cut a passage when one of these holds and you have verified it against the codebase or conversation:

1. **It describes something that is gone.** The files, identifiers, tests, flags, or APIs it names no longer exist. Grep for them; do not judge from prose alone.
2. **It is superseded.** A later dated decision or replacement concept replaces it. The later one stays without the story of what it replaced.
3. **It is a diary.** How a result was reached, experiments that lost, or counts measured on a setup no longer in use.
4. **It is armor.** Its job is to defend current behavior against change, and the next change is no less safe without it.
5. **It is speculation.** An unbuilt plan, an `## Open` section, a stub, or `TODO`/`TBD`/`FIXME` claims.
6. **It is rejected.** A human reviewer rejected what it describes and the code was not changed to match it.

Keep what the code cannot say and is still true: accepted principles, decisions in force and their reasons, observed external constraints, and active architecture.

When you cannot tell whether a human decision still stands, leave it in place and raise it as a question in the report. Do not cut on a guess, and do not keep an entire stale section just to be safe—cut the parts you verified.

## Steps

1. **Start clean.** Run `git status --short -- <scope>`. It must be empty, because uncommitted text is not in the commit the marker will name. If it is not empty, commit that work first or stop and say so. Record `git rev-parse --short HEAD`.
2. **Read each file whole (accepted or not)** and list the planned cuts, each backed by concrete evidence that it is dead.
3. **Cut.** Place one marker per contiguous cut where the removed text stood. A wholly removed section loses its heading too; adjacent cuts merge into one marker. Leave surviving prose intact (apart from minimal edits to keep sentences grammatical) and leave earlier markers untouched.
4. **Retire a file** when nothing but frontmatter and markers would remain:
   - **It has a replacement**: convert it to a deprecated stub with `status: deprecated` and `superseded_by: /path/to/replacement.md`, and log `**Deprecated**` in `concepts/log.md`. If the replacement is itself deprecated, point to the current concept at the end of the chain. Repoint every in-bundle link from current concepts to the replacement (`concepts lint` fails on links to deprecated concepts).
   - **It has no replacement** (and nothing outside the bundle is likely to cite it): delete it and log `**Pruned**` in `concepts/log.md`. Repair any links pointing to it (turn into plain text or cut the sentence if it existed only to point there).
   - A deprecated stub that nothing outside the bundle can still cite may later be deleted the same way.
5. **Square what remains.** Update the file's frontmatter `description` if its scope shrank, and fix any links targeting removed headings. A prune does not change the meaning of surviving text, so leave `generated` as it was.
6. **Regenerate the index and lint:**
   ```sh
   concepts index
   concepts lint
   ```
   Fix anything `concepts lint` reports.
7. **Commit the prune alone**—nothing else in the commit—so its diff is strictly what was removed (`git diff --stat <hash>` shows only the pruned scope plus `concepts/index.md` and `concepts/log.md`).
8. **Report**: words before and after per file, files deprecated or deleted, and any passages left standing with questions for the human reviewer.

## Reading markers later

```sh
git grep -n '^> Pruned ' -- concepts               # what was cut, and where
cat concepts/log.md                                # whole files retired or deleted
git grep -l '^status: deprecated' -- concepts      # deprecated stubs
git show <hash>:concepts/path/to/file.md           # the file as it last stood
```

To inspect the exact lines a marker replaced:

```sh
git log --follow --format=%h -S'> Pruned YYYY-MM-DD at <hash>' -- concepts/path/to/file.md | tail -1
git show <that-commit> -- concepts/path/to/file.md
```

Pruned text is not default reading. Open it only when a change revisits the idea a marker names; then state what was tried and what is different this time before building.
