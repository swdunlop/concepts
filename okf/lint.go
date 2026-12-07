package okf

import (
	"bytes"
	"fmt"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// allowedStatuses are the OKF §5.4 lifecycle values permitted by strict bundle lint; empty means stable.
var allowedStatuses = map[string]bool{``: true, `stable`: true, `deprecated`: true}

var (
	openHeading = regexp.MustCompile(`(?m)^#+\s+Open\s*$`)
	todoMarker  = regexp.MustCompile(`\b(TODO|TBD|FIXME)(\.md)?\b`)
	linkPattern = regexp.MustCompile(`\]\(([^)\s]+)\)`)
	// codePattern matches fenced code blocks and inline code spans, whose text is quoted, not claimed or linked.
	codePattern = regexp.MustCompile("(?ms)^(```|~~~).*?^(```|~~~)[^\\n]*$|`[^`\\n]*`")
	logHeading  = regexp.MustCompile(`(?m)^##\s+(.+?)\s*$`)
)

// Lint validates a bundle against strict OKF v0.3 concept-base rules:
//
//   - every .md file other than index.md and log.md is a concept: it parses and carries a type;
//   - links, sources and resource that stay in the bundle resolve; a target outside the bundle root is
//     external (§6) and is not read;
//   - status is stable (absent) or deprecated, never draft or unknown;
//   - superseded_by appears only with status: deprecated and names a current concept in the bundle;
//   - no current concept links to a deprecated one: links go to the replacement;
//   - no concept speculates: no "Open" heading and no TODO, TBD or FIXME outside code;
//   - the only index.md is the bundle root's, declaring okf_version "0.3", and its body matches RenderIndex;
//   - any log.md has no frontmatter and uses ISO 8601 YYYY-MM-DD level-2 date headings (§9).
//
// Specification concepts are exempt from link and speculation checks: their text is an external standard.
func (b *Bundle) Lint() []string {
	var issues []string
	addf := func(format string, args ...any) {
		issues = append(issues, fmt.Sprintf(format, args...))
	}

	for _, problem := range b.Problems {
		addf(`%s/%v`, b.Dir, problem)
	}

	deprecated := func(name string) bool {
		doc, ok := b.Concepts[name]
		return ok && doc.Status() == `deprecated`
	}

	for _, name := range b.Names(nil) {
		doc := b.Concepts[name]
		status := doc.Status()
		if !allowedStatuses[status] {
			addf(`%s/%s: status %q; a concept is stable (absent) or deprecated, never draft or planned`, b.Dir, name, status)
		}
		if successor, ok := doc.Get(`superseded_by`); ok && successor != `` {
			target, inside := resolve(name, successor)
			switch {
			case status != `deprecated`:
				addf(`%s/%s: superseded_by without status: deprecated`, b.Dir, name)
			case !inside || b.Concepts[target] == nil:
				addf(`%s/%s: superseded_by %q is not a concept in the bundle`, b.Dir, name, successor)
			case deprecated(target):
				addf(`%s/%s: superseded_by %q is itself deprecated; point at its replacement`, b.Dir, name, successor)
			}
		}
		if doc.Type() == `Specification` {
			continue
		}
		prose := codePattern.ReplaceAll(doc.Body, nil)
		if openHeading.Match(prose) {
			addf(`%s/%s: contains an Open section; open questions do not belong in concepts`, b.Dir, name)
		}
		for _, m := range todoMarker.FindAllSubmatch(prose, -1) {
			if len(m[2]) == 0 {
				addf(`%s/%s: %s marker; planned work does not belong in concepts`, b.Dir, name, m[1])
			}
		}
		var targets []string
		for _, src := range doc.Sources() {
			targets = append(targets, src.Resource)
		}
		if resource, ok := doc.Get(`resource`); ok {
			targets = append(targets, resource)
		}
		links := linkTargets(doc.Body)
		for _, target := range append(targets, links...) {
			if p, inside := resolve(name, target); inside {
				if _, err := os.Stat(filepath.Join(b.Dir, filepath.FromSlash(p))); err != nil {
					addf(`%s/%s: broken link %q`, b.Dir, name, target)
				}
			}
		}
		if status == `deprecated` {
			continue
		}
		for _, link := range links {
			if target, inside := resolve(name, link); inside && deprecated(target) {
				addf(`%s/%s: links to deprecated %q; link its superseded_by instead`, b.Dir, name, link)
			}
		}
	}

	for _, name := range b.Logs {
		data, err := os.ReadFile(filepath.Join(b.Dir, filepath.FromSlash(name)))
		if err != nil {
			addf(`%s/%s: %v`, b.Dir, name, err)
			continue
		}
		if frontmatter, _ := splitFrontmatter(data); frontmatter != nil {
			addf(`%s/%s: log.md must not have frontmatter (OKF §9)`, b.Dir, name)
		}
		prose := codePattern.ReplaceAll(data, nil)
		for _, m := range logHeading.FindAllSubmatch(prose, -1) {
			heading := string(m[1])
			if _, err := time.Parse(time.DateOnly, heading); err != nil {
				addf(`%s/%s: date heading %q must use ISO 8601 YYYY-MM-DD (OKF §9)`, b.Dir, name, heading)
			}
		}
	}

	for _, name := range b.Indexes {
		if name != `index.md` {
			addf(`%s/%s: the bundle-root index.md is the only index; remove this one`, b.Dir, name)
		}
	}
	if b.Index == nil {
		addf(`%s: no bundle-root index.md declaring okf_version "0.3"`, b.Dir)
		return issues
	}
	if version, _ := b.Index.Get(`okf_version`); version != `0.3` {
		addf(`%s/index.md: okf_version is %q, want "0.3"`, b.Dir, version)
	}
	want, err := b.RenderIndex()
	if err != nil {
		addf(`%s/index.md: %v`, b.Dir, err)
		return issues
	}
	got, err := os.ReadFile(filepath.Join(b.Dir, `index.md`))
	if err != nil {
		addf(`%s/index.md: %v`, b.Dir, err)
		return issues
	}
	if !bytes.Equal(got, want) {
		addf(`%s/index.md is out of date; run 'concepts index'`, b.Dir)
	}
	return issues
}

// linkTargets returns the targets of inline markdown links in a body, outside code.
func linkTargets(body []byte) []string {
	var targets []string
	body = codePattern.ReplaceAll(body, nil)
	for _, m := range linkPattern.FindAllSubmatch(body, -1) {
		targets = append(targets, string(m[1]))
	}
	return targets
}

// resolve resolves a link target or path field from the file at name (OKF §6) to a bundle-relative path,
// reporting whether it lies inside the bundle.  URLs, fragment-only links, scope descriptors and paths that
// leave the bundle root are external: OKF consumers do not read them from the file system.
func resolve(name, target string) (string, bool) {
	if strings.Contains(target, `:`) || strings.Contains(target, ` `) {
		return ``, false // a URL (https:, mailto:) or a sources scope descriptor
	}
	target, _, _ = strings.Cut(target, `#`)
	if target == `` {
		return ``, false
	}
	if unescaped, err := url.PathUnescape(target); err == nil {
		target = unescaped
	}
	var p string
	if rooted, ok := strings.CutPrefix(target, `/`); ok {
		p = path.Clean(rooted)
	} else {
		p = path.Join(path.Dir(name), target)
	}
	if p == `..` || strings.HasPrefix(p, `../`) {
		return ``, false
	}
	return p, true
}
