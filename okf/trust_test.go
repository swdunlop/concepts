package okf

import (
	"strings"
	"testing"
)

func TestTier(t *testing.T) {
	cases := []struct {
		name, frontmatter string
		want              Tier
	}{
		{`no trust fields`, `type: X`, Unverified},
		{`human review after generation`,
			"generated: { by: \"a/b\", at: \"2026-11-01T00:00:00Z\" }\nverified: { by: \"human:alice\", at: \"2026-11-02T00:00:00Z\" }",
			HumanReviewed},
		{`human review before a later change`,
			"generated: { by: \"a/b\", at: \"2026-11-03T00:00:00Z\" }\nverified:\n  - { by: \"human:alice\", at: \"2026-11-02T00:00:00Z\" }",
			Unverified},
		{`review at the same instant is current`,
			"generated: { by: \"a/b\", at: \"2026-11-02\" }\nverified: [{ by: \"human:alice\", at: \"2026-11-02T00:00:00Z\" }]",
			HumanReviewed},
		{`process only`,
			"verified: [{ by: \"process:ci\", at: \"2026-11-02T00:00:00Z\" }]",
			MachineConfirmed},
		{`event missing at is ignored`,
			"verified: [{ by: \"human:alice\" }]",
			Unverified},
		{`unparseable generated.at`,
			"generated: { by: \"a/b\", at: \"soon\" }\nverified: [{ by: \"human:alice\", at: \"2026-11-02T00:00:00Z\" }]",
			Unverified},
	}
	for _, c := range cases {
		doc, err := ParseDocument([]byte("---\n" + c.frontmatter + "\n---\nbody\n"))
		if err != nil {
			t.Fatalf(`%s: %v`, c.name, err)
		}
		if got := doc.Tier(); got != c.want {
			t.Errorf(`%s: tier %v, want %v`, c.name, got, c.want)
		}
	}
}

func TestAppendVerified(t *testing.T) {
	doc, err := ParseDocument([]byte("---\ntype: X\ngenerated: { by: \"a/b\", at: \"2026-11-03T00:00:00Z\" }\nverified: { by: \"human:alice\", at: \"2026-11-02T00:00:00Z\" }\n---\nbody\n"))
	if err != nil {
		t.Fatal(err)
	}
	if doc.Tier() != Unverified {
		t.Fatalf(`tier %v before review`, doc.Tier())
	}
	doc.AppendVerified(`human:alice`, `2026-11-04T00:00:00Z`)
	if doc.Tier() != HumanReviewed {
		t.Errorf(`tier %v after review`, doc.Tier())
	}
	if n := len(doc.Verified()); n != 2 {
		t.Errorf(`%d events, want the old one kept and the new one added`, n)
	}
	data, err := doc.Encode()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `{by: "human:alice", at: "2026-11-04T00:00:00Z"}`) {
		t.Errorf("encoded:\n%s", data)
	}
}
