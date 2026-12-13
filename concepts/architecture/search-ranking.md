---
type: Architecture
title: "BM25 + Lexical Search Ranking"
description: "Why swdunlop.dev/concepts/search blends non-negative Okapi BM25 with lexical coverage and title hits for small-to-medium concept corpora."
tags: [search, bm25, ranking, architecture]
generated: {by: "antigravity/gemini-4-neon", at: "2026-12-13T00:06:53Z"}
verified:
  - {by: "human:swdunlop", at: "2026-12-08T03:33:47Z"}
  - {by: "human:swdunlop", at: "2026-12-08T03:35:08Z"}
  - {by: "human:swdunlop", at: "2026-12-13T00:10:04Z"}
---

# BM25 + Lexical Search Ranking

`swdunlop.dev/concepts/search` is a zero-dependency pure-Go ranking package built for small-to-medium knowledge bundles (typically 5–500 documents) where standard IR assumptions break down.

## Why Raw Okapi BM25 Fails on Concept Bundles

In a project concept base, core domain nouns (such as the project name or primary protocol) routinely appear in more than half the documents. Classical Okapi BM25 IDF (`ln((N - df + 0.5) / (df + 0.5))`) becomes zero or negative once `df >= N/2`, causing exact title matches on core domain terms to score worse than incidental hits on rare words.

## Scoring Formula

`Index[T]` uses Lucene-style non-negative IDF (`ln(1 + (N - df + 0.5) / (df + 0.5))` with `k1 = 1.5`, `b = 0.75`) and blends normalized BM25 with query-token coverage and title hits:

```text
score = ((matched + titled) / len(queried) + max(bm25, 0) / bestBM25) * weight
```

- **Tokenization and plural folding**: `Tokenize` lowercases text and splits on non-alphanumeric Unicode runes with no stopword list. Inside `Index[T]`, `foldPlural` maps regular English plurals (`-s`, `-ies`, sibilant `-es`, consonant `-oes`) and common technical irregulars (such as `statuses`/`status`, `aliases`/`alias`, `indices`/`index`, `corpora`/`corpus`, `ids`/`id`) to a shared canonical key across BM25, lexical coverage, and title hits, while leaving short tokens (`len < 4`), `-ss`/`-us` roots, and uninflected technical acronyms (such as `https`, `tls`, `dns`, `k8s`, `ios`) intact.
- **Lexical coverage (`matched / len(queried)`)**: rewards documents containing more distinct folded query tokens even when those tokens are frequent across the bundle.
- **Title bonus (`titled / len(queried)`)**: elevates concepts whose `Title` names the queried term in either singular or plural form.
- **Normalized BM25 (`bm25 / bestBM25`)**: breaks ties by term frequency and document-length normalization without letting rare-word IDF overwhelm full-query or title matches.
- **Deterministic tie-breaking**: equal scores break first by exact literal title hits, then exact literal token hits, and finally lexicographically by `Entry.ID`.

## Index Lifecycle and Filtering

- `New(entries)` produces an immutable `Index[T]` safe for concurrent `Search` calls; entries with zero alphanumeric tokens are skipped.
- `Search(query, limit, allow)` applies an optional `allow(T) bool` predicate before computing `bestBM25` and final scores, allowing callers (such as [the CLI](../features/cli-json-and-access-log.md) enforcing [the trust boundary](trust-boundary-and-okf.md) or excluding deprecated concepts) to filter subsets without rebuilding the index or skewing normalization.

## Decisions

- **2026-12-06**: Kept `search` pure-Go with zero dependencies and deterministic lexical/BM25 scoring rather than embeddings so `concepts search` runs locally in milliseconds with predictable behavior.
- **2026-12-12**: Added conservative English plural folding inside `Index[T]` (rather than a full Porter stemmer) so singular and plural queries match each other even on high-frequency domain terms without mangling short acronyms or identifiers, using exact literal hits to break equal-score ties.
