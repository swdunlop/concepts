package okf

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeFile(t *testing.T, root, rel, content string) {
	t.Helper()
	p := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func writeIndex(t *testing.T, dir string) {
	t.Helper()
	b, err := LoadBundle(dir)
	if err != nil {
		t.Fatal(err)
	}
	data, err := b.RenderIndex()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, `index.md`), data, 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestLintCleanBundle(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, `index.md`, "---\nokf_version: \"0.3\"\ntitle: \"Demo\"\ndescription: \"Demo bundle.\"\n---\n")
	writeFile(t, dir, `log.md`, "# Concepts Update Log\n\n## 2026-12-05\n* **Created** bundle.\n")
	writeFile(t, dir, `spec.md`, "---\ntype: Specification\ntitle: \"Spec\"\ndescription: \"External spec.\"\n---\n## Open\nTODO: ignored in specs and [missing](nope.md).\n")
	writeFile(t, dir, `architecture/core.md`, "---\ntype: Architecture\ntitle: \"Core\"\ndescription: \"Core design.\"\nverified:\n  - {by: \"human:alice\", at: \"2026-12-05T00:00:00Z\"}\n---\nMentions `TODO` and TODO.md safely and links [spec](../spec.md).\n")
	writeFile(t, dir, `architecture/old.md`, "---\ntype: Architecture\ntitle: \"Old\"\ndescription: \"Replaced.\"\nstatus: deprecated\nsuperseded_by: /architecture/core.md\n---\n> Pruned 2026-12-05 at abc1234: old design; core replaced it.\n")
	writeIndex(t, dir)

	b, err := LoadBundle(dir)
	if err != nil {
		t.Fatal(err)
	}
	if issues := b.Lint(); len(issues) != 0 {
		t.Fatalf("expected clean bundle, got issues:\n%s", strings.Join(issues, "\n"))
	}
}

func TestLintViolations(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, dir, `index.md`, "---\nokf_version: \"0.2\"\ntitle: \"Demo\"\n---\nstale body\n")
	writeFile(t, dir, `sub/index.md`, "# Nested index\n")
	writeFile(t, dir, `log.md`, "---\ntitle: bad\n---\n## Not-A-Date\n")
	writeFile(t, dir, `notype.md`, "---\ntitle: \"No Type\"\n---\nhello\n")
	writeFile(t, dir, `draft.md`, "---\ntype: Feature\nstatus: draft\n---\n## Open\nTBD later. See [missing](missing.md) and [old](old.md).\n")
	writeFile(t, dir, `old.md`, "---\ntype: Feature\nstatus: deprecated\nsuperseded_by: /old.md\n---\n> Pruned 2026-12-05 at abc1234: old; replaced.\n")

	b, err := LoadBundle(dir)
	if err != nil {
		t.Fatal(err)
	}
	issues := strings.Join(b.Lint(), "\n")
	wants := []string{
		`notype.md: missing type`,
		`status "draft"`,
		`contains an Open section`,
		`TBD marker`,
		`broken link "missing.md"`,
		`links to deprecated "old.md"`,
		`superseded_by "/old.md" is itself deprecated`,
		`log.md must not have frontmatter`,
		`date heading "Not-A-Date" must use ISO 8601 YYYY-MM-DD`,
		`the bundle-root index.md is the only index`,
		`okf_version is "0.2", want "0.3"`,
		`index.md is out of date`,
	}
	for _, want := range wants {
		if !strings.Contains(issues, want) {
			t.Errorf("expected lint issue containing %q; got:\n%s", want, issues)
		}
	}
}
