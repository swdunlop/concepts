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

func TestFoldPluralEquivalence(t *testing.T) {
	pairs := [][2]string{
		{"concept", "concepts"},
		{"bundle", "bundles"},
		{"query", "queries"},
		{"entry", "entries"},
		{"policy", "policies"},
		{"cookie", "cookies"},
		{"class", "classes"},
		{"access", "accesses"},
		{"process", "processes"},
		{"hash", "hashes"},
		{"match", "matches"},
		{"patch", "patches"},
		{"branch", "branches"},
		{"cache", "caches"},
		{"index", "indexes"},
		{"index", "indices"},
		{"box", "boxes"},
		{"fuzz", "fuzzes"},
		{"status", "statuses"},
		{"alias", "aliases"},
		{"corpus", "corpora"},
		{"corpus", "corpuses"},
		{"bus", "buses"},
		{"lens", "lenses"},
		{"echo", "echoes"},
		{"zero", "zeroes"},
		{"zero", "zeros"},
		{"shoe", "shoes"},
		{"case", "cases"},
		{"database", "databases"},
		{"response", "responses"},
		{"id", "ids"},
		{"api", "apis"},
		{"cli", "clis"},
		{"die", "dies"},
		{"café", "cafés"},
	}
	for _, p := range pairs {
		a, b := foldPlural(p[0]), foldPlural(p[1])
		if a != b {
			t.Errorf("foldPlural(%q) = %q, foldPlural(%q) = %q; want equal", p[0], a, p[1], b)
		}
	}

	distinct := [][2]string{
		{"http", "https"},
		{"io", "ios"},
		{"go", "goes"},
		{"do", "does"},
		{"cas", "case"},
		{"pos", "pose"},
		{"dos", "dose"},
		{"new", "news"},
		{"tl", "tls"},
		{"dn", "dns"},
		{"k8", "k8s"},
		{"cs", "css"},
	}
	for _, p := range distinct {
		a, b := foldPlural(p[0]), foldPlural(p[1])
		if a == b {
			t.Errorf("foldPlural(%q) and foldPlural(%q) both = %q; want distinct", p[0], p[1], a)
		}
	}
}

func TestSearchSingularPluralAndFrequentTerm(t *testing.T) {
	// Every document mentions "concept" or "concepts" (driving BM25 IDF very low),
	// and individual documents use only one grammatical number.
	idx := New([]Entry[string]{
		{Item: "herdr.md", ID: "herdr.md", Title: "Herdr Concepts Panel", Body: "Auto-detects bundles and verifies concepts."},
		{Item: "spec.md", ID: "spec.md", Title: "Open Knowledge Format", Body: "A concept is a unit of knowledge. Every concept has frontmatter."},
		{Item: "store.md", ID: "store.md", Title: "Memory Store", Body: "Persists a single concept in memory."},
		{Item: "cli.md", ID: "cli.md", Title: "CLI Output", Body: "Streams concepts as JSON."},
		{Item: "other.md", ID: "other.md", Title: "Unrelated", Body: "Nothing relevant here."},
	})

	// Singular query must find plural-only docs and grant the title bonus to "Herdr Concepts Panel".
	gotSingular := idx.Search("Concept", 10, nil)
	if len(gotSingular) != 4 {
		t.Fatalf("Search(Concept) returned %d hits (%v), want 4", len(gotSingular), gotSingular)
	}
	if gotSingular[0] != "herdr.md" {
		t.Errorf("Search(Concept) first hit = %q, want herdr.md (%v)", gotSingular[0], gotSingular)
	}

	// Plural query must also find singular-only docs and rank the title match first.
	gotPlural := idx.Search("Concepts", 10, nil)
	if len(gotPlural) != 4 {
		t.Fatalf("Search(Concepts) returned %d hits (%v), want 4", len(gotPlural), gotPlural)
	}
	if gotPlural[0] != "herdr.md" {
		t.Errorf("Search(Concepts) first hit = %q, want herdr.md (%v)", gotPlural[0], gotPlural)
	}

	// Multi-term query with a singular term whose title hit is plural.
	gotMulti := idx.Search("concept panel", 10, nil)
	if len(gotMulti) == 0 || gotMulti[0] != "herdr.md" {
		t.Fatalf("Search(concept panel) = %v, want herdr.md first", gotMulti)
	}
}

func TestSearchExactMatchTieBreak(t *testing.T) {
	idx := New([]Entry[string]{
		{Item: "a-plural.md", ID: "a-plural.md", Title: "Concepts Guide", Body: "Managing concepts cleanly."},
		{Item: "b-singular.md", ID: "b-singular.md", Title: "Concept Guide", Body: "Managing concept cleanly."},
	})

	// Lexicographically "a-plural.md" < "b-singular.md", so exact match must beat ID tie-breaking.
	got := idx.Search("concept", 10, nil)
	want := []string{"b-singular.md", "a-plural.md"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Search(concept) = %v, want %v", got, want)
	}

	got = idx.Search("concepts", 10, nil)
	want = []string{"a-plural.md", "b-singular.md"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Search(concepts) = %v, want %v", got, want)
	}
}

func TestSearchAcronymsNotOverFolded(t *testing.T) {
	idx := New([]Entry[string]{
		{Item: "http.md", ID: "http.md", Title: "HTTP Transport", Body: "Plain HTTP requests."},
		{Item: "https.md", ID: "https.md", Title: "HTTPS Certificates", Body: "TLS and HTTPS setup."},
		{Item: "go.md", ID: "go.md", Title: "Go Modules", Body: "Building Go packages."},
		{Item: "prose.md", ID: "prose.md", Title: "Lifecycle", Body: "Every request goes through middleware."},
	})

	if got := idx.Search("https", 10, nil); !reflect.DeepEqual(got, []string{"https.md"}) {
		t.Fatalf("Search(https) = %v, want [https.md]", got)
	}
	if got := idx.Search("go", 10, nil); !reflect.DeepEqual(got, []string{"go.md"}) {
		t.Fatalf("Search(go) = %v, want [go.md]", got)
	}
}
