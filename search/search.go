// Package search ranks small-to-medium document corpora (such as Open Knowledge Format
// concept bundles) by blending pure-Go Okapi BM25 with lexical token coverage and a title bonus.
//
// Standard Okapi BM25 IDF can go negative or collapse for terms appearing in more than half
// of a small corpus—common for core domain nouns in a project's concept base. Blending
// normalized Okapi BM25 with literal query-token coverage and title hits keeps exact mentions
// above incidental word overlap without requiring embeddings or external dependencies.
package search

import (
	"math"
	"sort"
	"strings"
	"unicode"
)

// Conventional Okapi BM25 parameters: term-frequency saturation (k1) and document-length
// normalization (b).
const (
	defaultK1 = 1.5
	defaultB  = 0.75
)

// Entry describes one searchable document in an Index.
type Entry[T any] struct {
	Item   T       // value returned by Search
	ID     string  // deterministic tie-breaker when scores match
	Title  string  // title (and optional tags) receiving the title bonus
	Body   string  // full searchable text (Title is indexed alongside Body)
	Weight float64 // optional score multiplier; <= 0 defaults to 1.0
}

type indexedDoc[T any] struct {
	item   T
	id     string
	weight float64
	length int
	tf     map[string]int
	titles map[string]bool
}

// Index holds in-memory BM25 term-frequency statistics over a fixed set of entries.
// An Index is immutable after construction and safe for concurrent Search calls.
type Index[T any] struct {
	docs  []indexedDoc[T]
	df    map[string]int
	avgdl float64
}

// Tokenize lowercases text and splits it on non-alphanumeric Unicode runes.
func Tokenize(text string) []string {
	return strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
}

// New builds an immutable BM25 + lexical search index over entries.
// Entries that produce no alphanumeric tokens cannot match any query and are skipped.
func New[T any](entries []Entry[T]) *Index[T] {
	idx := &Index[T]{
		df: make(map[string]int),
	}
	totalLen := 0
	for _, e := range entries {
		titleTokens := Tokenize(e.Title)
		bodyTokens := Tokenize(e.Body)
		if len(titleTokens) == 0 && len(bodyTokens) == 0 {
			continue
		}

		tf := make(map[string]int, len(titleTokens)+len(bodyTokens))
		for _, tok := range titleTokens {
			tf[tok]++
		}
		for _, tok := range bodyTokens {
			tf[tok]++
		}
		titles := make(map[string]bool, len(titleTokens))
		for _, tok := range titleTokens {
			titles[tok] = true
		}
		for tok := range tf {
			idx.df[tok]++
		}

		weight := e.Weight
		if weight <= 0 {
			weight = 1.0
		}
		docLen := len(titleTokens) + len(bodyTokens)
		totalLen += docLen
		idx.docs = append(idx.docs, indexedDoc[T]{
			item:   e.Item,
			id:     e.ID,
			weight: weight,
			length: docLen,
			tf:     tf,
			titles: titles,
		})
	}
	if len(idx.docs) > 0 {
		idx.avgdl = float64(totalLen) / float64(len(idx.docs))
	}
	return idx
}

// Search ranks indexed documents against query, returning up to limit matching items
// in descending score order. Documents containing zero query tokens are omitted.
// If allow is non-nil, only entries where allow(item) returns true are considered.
//
// The blended score for each matching document is:
//
//	score = ((matched + titled) / len(queried) + max(bm25, 0) / bestBM25) * weight
//
// Ties break lexicographically by Entry.ID.
func (idx *Index[T]) Search(query string, limit int, allow func(T) bool) []T {
	if idx == nil || len(idx.docs) == 0 || limit <= 0 {
		return nil
	}
	qTokens := Tokenize(query)
	if len(qTokens) == 0 {
		return nil
	}
	queried := make(map[string]bool, len(qTokens))
	for _, tok := range qTokens {
		queried[tok] = true
	}

	n := float64(len(idx.docs))
	// Precompute Lucene-style non-negative BM25 IDF for each distinct query token.
	idf := make(map[string]float64, len(queried))
	for tok := range queried {
		df := float64(idx.df[tok])
		if df == 0 {
			continue
		}
		idf[tok] = math.Log(1.0 + (n-df+0.5)/(df+0.5))
	}

	bm25Scores := make([]float64, len(idx.docs))
	bestBM25 := 0.0
	for i, doc := range idx.docs {
		if allow != nil && !allow(doc.item) {
			continue
		}
		norm := defaultK1 * (1.0 - defaultB + defaultB*(float64(doc.length)/idx.avgdl))
		score := 0.0
		for _, tok := range qTokens {
			tf := float64(doc.tf[tok])
			if tf == 0 {
				continue
			}
			score += idf[tok] * (tf * (defaultK1 + 1.0)) / (tf + norm)
		}
		bm25Scores[i] = score
		if score > bestBM25 {
			bestBM25 = score
		}
	}

	type scored struct {
		item  T
		id    string
		score float64
	}
	var found []scored
	qCount := float64(len(queried))
	for i, doc := range idx.docs {
		if allow != nil && !allow(doc.item) {
			continue
		}
		matched, titled := 0, 0
		for tok := range queried {
			if doc.tf[tok] > 0 {
				matched++
			}
			if doc.titles[tok] {
				titled++
			}
		}
		if matched == 0 {
			continue
		}
		score := (float64(matched) + float64(titled)) / qCount
		if bestBM25 > 0 && bm25Scores[i] > 0 {
			score += bm25Scores[i] / bestBM25
		}
		score *= doc.weight
		found = append(found, scored{item: doc.item, id: doc.id, score: score})
	}

	sort.SliceStable(found, func(i, j int) bool {
		if found[i].score != found[j].score {
			return found[i].score > found[j].score
		}
		return found[i].id < found[j].id
	})
	if len(found) > limit {
		found = found[:limit]
	}

	out := make([]T, len(found))
	for i, item := range found {
		out[i] = item.item
	}
	return out
}
