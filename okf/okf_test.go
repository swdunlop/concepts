package okf

import (
	"reflect"
	"testing"
)

func TestDocumentRoundTrip(t *testing.T) {
	cases := []struct {
		name  string
		input string
	}{
		{name: `unknown keys and order`, input: "---\ntype: Feature\ntitle: Journals\nweird_key: [1, 2, 3]\nnested:\n  alpha: 1\n  beta: two\ntags: [spec, knowledge]\n---\nThe body survives.\n"},
		{name: `no frontmatter`, input: "Just a body, no metadata at all.\n"},
		{name: `empty body`, input: "---\ntype: Note\n---\n"},
		{name: `empty file`, input: ``},
	}
	for _, cs := range cases {
		t.Run(cs.name, func(t *testing.T) {
			doc, err := ParseDocument([]byte(cs.input))
			if err != nil {
				t.Fatalf(`parse: %v`, err)
			}
			out, err := doc.Encode()
			if err != nil {
				t.Fatalf(`encode: %v`, err)
			}
			if string(out) != cs.input {
				t.Fatalf("round trip changed the document:\n--- input:\n%s\n--- output:\n%s", cs.input, out)
			}
		})
	}
}

func TestDocumentAccessors(t *testing.T) {
	input := "---\ntype: Feature\ncustom: kept\ntitle: Old Title\n---\nbody\n"
	doc, err := ParseDocument([]byte(input))
	if err != nil {
		t.Fatalf(`parse: %v`, err)
	}
	if doc.Type() != `Feature` || doc.Title() != `Old Title` || doc.Description() != `` {
		t.Fatalf(`unexpected accessor values: %q %q %q`, doc.Type(), doc.Title(), doc.Description())
	}
	doc.SetTitle(`New Title`)
	doc.SetDescription(`A one-line description.`)
	doc.SetGenerated(`harness/test-model`, `2026-08-15T12:00:00Z`)
	doc.AppendSource(Source{ID: `s1`, Resource: `research/note.md`})
	doc.AppendSource(Source{Resource: `https://example.com/paper`, Title: `A Paper`})
	want := []string{`type`, `custom`, `title`, `description`, `generated`, `sources`}
	if !reflect.DeepEqual(doc.Keys(), want) {
		t.Fatalf(`keys %v, want %v`, doc.Keys(), want)
	}
	out, err := doc.Encode()
	if err != nil {
		t.Fatalf(`encode: %v`, err)
	}
	expected := "---\n" +
		"type: Feature\n" +
		"custom: kept\n" +
		"title: New Title\n" +
		"description: A one-line description.\n" +
		"generated: {by: harness/test-model, at: \"2026-08-15T12:00:00Z\"}\n" +
		"sources:\n" +
		"  - {id: s1, resource: research/note.md}\n" +
		"  - {resource: 'https://example.com/paper', title: A Paper}\n" +
		"---\nbody\n"
	if string(out) != expected {
		t.Fatalf("unexpected encoding:\n--- got:\n%s\n--- want:\n%s", out, expected)
	}
}

func TestDocumentSetOnEmpty(t *testing.T) {
	doc, err := ParseDocument([]byte("just a body\n"))
	if err != nil {
		t.Fatalf(`parse: %v`, err)
	}
	doc.SetType(`Note`)
	out, err := doc.Encode()
	if err != nil {
		t.Fatalf(`encode: %v`, err)
	}
	expected := "---\ntype: Note\n---\njust a body\n"
	if string(out) != expected {
		t.Fatalf(`got %q, want %q`, out, expected)
	}
}

func TestDocumentDelete(t *testing.T) {
	doc, err := ParseDocument([]byte("---\ntype: Note\nreconciled: abc\ntitle: T\n---\nbody\n"))
	if err != nil {
		t.Fatalf(`parse: %v`, err)
	}
	if !doc.Delete(`reconciled`) {
		t.Fatalf(`expected reconciled to be deleted`)
	}
	if doc.Delete(`reconciled`) {
		t.Fatalf(`expected the second delete to report false`)
	}
	out, err := doc.Encode()
	if err != nil {
		t.Fatalf(`encode: %v`, err)
	}
	expected := "---\ntype: Note\ntitle: T\n---\nbody\n"
	if string(out) != expected {
		t.Fatalf(`got %q, want %q`, out, expected)
	}
}

func TestSources(t *testing.T) {
	doc, err := ParseDocument([]byte("---\ntype: Note\n---\nbody\n"))
	if err != nil {
		t.Fatal(err)
	}
	if doc.Sources() != nil {
		t.Error(`expected no sources before any are appended`)
	}
	doc.AppendSource(Source{Resource: `/research/a.md`, Title: `Note A`})
	doc.AppendSource(Source{ID: `web`, Resource: `https://example.com/`})
	encoded, err := doc.Encode()
	if err != nil {
		t.Fatal(err)
	}
	doc, err = ParseDocument(encoded)
	if err != nil {
		t.Fatal(err)
	}
	sources := doc.Sources()
	if len(sources) != 2 {
		t.Fatalf(`expected two sources after the round trip, got %+v`, sources)
	}
	if sources[0].Resource != `/research/a.md` || sources[0].Title != `Note A` {
		t.Errorf(`expected the first source first, got %+v`, sources[0])
	}
	if sources[1].ID != `web` || sources[1].Resource != `https://example.com/` {
		t.Errorf(`expected the web source second, got %+v`, sources[1])
	}
}
