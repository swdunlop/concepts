package search

import (
	"reflect"
	"testing"
)

func TestTokenize(t *testing.T) {
	got := Tokenize("OKF v0.3: Human-Reviewed `concepts/index.md`!")
	want := []string{"okf", "v0", "3", "human", "reviewed", "concepts", "index", "md"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Tokenize() = %#v, want %#v", got, want)
	}
}

func TestSearchTitleBonusAndFrequentProperNoun(t *testing.T) {
	// "Zelda" appears in 3 of 4 documents (>50% of corpus), which would yield negative
	// classical Okapi IDF. The lexical + title blend must still rank title matches first
	// and omit documents without any query token.
	idx := New([]Entry[string]{
		{Item: "body.md", ID: "body.md", Title: "Core Engine", Body: "Zelda stores snapshots in bare git repos."},
		{Item: "title.md", ID: "title.md", Title: "Zelda Architecture", Body: "Zelda overview and invariants."},
		{Item: "bench.md", ID: "bench.md", Title: "Benchmarks", Body: "Zelda latency measurements."},
		{Item: "weeds.md", ID: "weeds.md", Title: "Unrelated", Body: "Completely different topic."},
	})

	got := idx.Search("Zelda", 10, nil)
	if len(got) != 3 {
		t.Fatalf("Search(Zelda) returned %d hits (%v), want 3", len(got), got)
	}
	if got[0] != "title.md" {
		t.Errorf("expected title match first, got %q (%v)", got[0], got)
	}
	for _, hit := range got {
		if hit == "weeds.md" {
			t.Errorf("document with zero query tokens must not rank")
		}
	}
}

func TestSearchWeightAndFilter(t *testing.T) {
	type doc struct {
		path    string
		journal bool
		hidden  bool
	}
	entries := []Entry[doc]{
		{
			Item:   doc{path: "daily/2026-12-06.md", journal: true},
			ID:     "daily/2026-12-06.md",
			Title:  "Datastar Notes",
			Body:   "Datastar SSE patch elements in detail.",
			Weight: 0.5,
		},
		{
			Item:   doc{path: "concepts/datastar.md"},
			ID:     "concepts/datastar.md",
			Title:  "Datastar Notes",
			Body:   "Datastar SSE patch elements in detail.",
			Weight: 1.0,
		},
		{
			Item:   doc{path: "concepts/legacy.md", hidden: true},
			ID:     "concepts/legacy.md",
			Title:  "Datastar Legacy",
			Body:   "Datastar deprecated notes.",
			Weight: 1.0,
		},
	}

	idx := New(entries)
	got := idx.Search("datastar", 10, func(d doc) bool { return !d.hidden })
	if len(got) != 2 {
		t.Fatalf("expected 2 non-hidden hits, got %d (%+v)", len(got), got)
	}
	if got[0].path != "concepts/datastar.md" {
		t.Errorf("expected full-weight concept before half-weight journal, got %q", got[0].path)
	}
	if got[1].path != "daily/2026-12-06.md" {
		t.Errorf("expected journal second, got %q", got[1].path)
	}
}

func TestSearchTieBreakAndLimit(t *testing.T) {
	idx := New([]Entry[string]{
		{Item: "b.md", ID: "b.md", Title: "Alpha", Body: "Same body."},
		{Item: "a.md", ID: "a.md", Title: "Alpha", Body: "Same body."},
		{Item: "c.md", ID: "c.md", Title: "Alpha", Body: "Same body."},
	})

	got := idx.Search("alpha", 2, nil)
	want := []string{"a.md", "b.md"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Search() = %v, want %v", got, want)
	}
}

func TestSearchEdgeCases(t *testing.T) {
	var nilIdx *Index[string]
	if got := nilIdx.Search("hello", 5, nil); got != nil {
		t.Fatalf("nil index Search = %v, want nil", got)
	}

	empty := New([]Entry[string]{
		{Item: "blank.md", ID: "blank.md", Title: "   ", Body: "---"},
	})
	if got := empty.Search("hello", 5, nil); got != nil {
		t.Fatalf("empty index Search = %v, want nil", got)
	}

	idx := New([]Entry[string]{
		{Item: "a.md", ID: "a.md", Title: "Hello", Body: "World"},
	})
	if got := idx.Search("   !!! ", 5, nil); got != nil {
		t.Fatalf("punctuation-only query = %v, want nil", got)
	}
	if got := idx.Search("hello", 0, nil); got != nil {
		t.Fatalf("limit=0 query = %v, want nil", got)
	}
}
