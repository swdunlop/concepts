// Command concepts reads, indexes, verifies, and lints an OKF v0.3 concept base (default: ./concepts).
//
// A concept is proven when a human reviewer has accepted it: a human-reviewed verification that is not older
// than the concept's last change in meaning (OKF §5.3). Reading commands show only accepted concepts unless
// asked for the rest with -unverified, so nothing unproven is read as established knowledge by accident.
//
//	concepts [list] [-dir concepts] [-unverified] [-deprecated] [-grep re] [-json]          list concepts
//	concepts search [-dir concepts] [-unverified] [-deprecated] [-limit N] [-json] [-no-log] <query>...  rank concepts by BM25
//	concepts show [-dir concepts] [-unverified] [-json] [-no-log] <id>...                   print concepts
//	concepts pending [-dir concepts] [-json]                                                concepts awaiting human review
//	concepts verify [-dir concepts] -by human:<id> [-json] <id>...                          record human acceptance
//	concepts index [-dir concepts]                                                          regenerate index.md
//	concepts lint [-dir concepts] [-json]                                                   validate the bundle
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"swdunlop.dev/concepts/okf"
	"swdunlop.dev/concepts/search"
)

func main() {
	err := run(os.Args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, `concepts:`, err)
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprint(os.Stderr, `Usage:
  concepts [list] [-dir concepts] [-unverified] [-deprecated] [-grep re] [-json]
  concepts search [-dir concepts] [-unverified] [-deprecated] [-limit N] [-json] [-no-log] <query>...
  concepts show [-dir concepts] [-unverified] [-json] [-no-log] <id>...
  concepts pending [-dir concepts] [-json]
  concepts verify [-dir concepts] -by human:<id> [-json] <id>...
  concepts index [-dir concepts]
  concepts lint [-dir concepts] [-json]
`)
}

type conceptJSON struct {
	ID           string      `json:"id"`
	Path         string      `json:"path"`
	Type         string      `json:"type"`
	Title        string      `json:"title"`
	Description  string      `json:"description,omitempty"`
	Tags         []string    `json:"tags,omitempty"`
	Status       string      `json:"status,omitempty"`
	SupersededBy string      `json:"superseded_by,omitempty"`
	Tier         string      `json:"tier"`
	Accepted     bool        `json:"accepted"`
	Generated    *okf.Event  `json:"generated,omitempty"`
	Verified     []okf.Event `json:"verified,omitempty"`
	Reason       string      `json:"reason,omitempty"`
	Body         string      `json:"body,omitempty"`
	Raw          string      `json:"raw,omitempty"`
}

func toConceptJSON(name string, doc *okf.Document) conceptJSON {
	var tags []string
	_, _ = doc.Decode(`tags`, &tags)
	supersededBy, _ := doc.Get(`superseded_by`)
	item := conceptJSON{
		ID:           id(name),
		Path:         name,
		Type:         doc.Type(),
		Title:        doc.Title(),
		Description:  doc.Description(),
		Tags:         tags,
		Status:       doc.Status(),
		SupersededBy: supersededBy,
		Tier:         doc.Tier().String(),
		Accepted:     okf.Accepted(doc),
		Verified:     doc.Verified(),
	}
	if gen, ok := doc.Generated(); ok {
		item.Generated = &gen
	}
	return item
}

func writeJSON(w io.Writer, v any) error {
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	enc.SetIndent(``, `  `)
	return enc.Encode(v)
}

func run(args []string) error {
	if len(args) > 0 && (args[0] == `-h` || args[0] == `--help` || args[0] == `help`) {
		usage()
		return nil
	}
	command := `list`
	if len(args) > 0 && !strings.HasPrefix(args[0], `-`) {
		command, args = args[0], args[1:]
	}
	flags := flag.NewFlagSet(command, flag.ContinueOnError)
	dir := flags.String(`dir`, `concepts`, `the bundle root`)
	noLog := flags.Bool(`no-log`, false, `suppress access logging for this invocation`)
	switch command {
	case `list`:
		unverified := flags.Bool(`unverified`, false, `also list concepts without current human verification`)
		deprecated := flags.Bool(`deprecated`, false, `also list deprecated stubs`)
		grep := flags.String(`grep`, ``, `only concepts whose title, description or body match this regexp`)
		asJSON := flags.Bool(`json`, false, `emit structured JSON output`)
		if err := flags.Parse(args); err != nil {
			return err
		}
		return list(os.Stdout, *dir, *unverified, *deprecated, *grep, *asJSON)
	case `search`:
		unverified := flags.Bool(`unverified`, false, `also search concepts without current human verification`)
		deprecated := flags.Bool(`deprecated`, false, `also search deprecated stubs`)
		limit := flags.Int(`limit`, 10, `maximum number of ranked concepts to print`)
		asJSON := flags.Bool(`json`, false, `emit structured JSON output`)
		if err := flags.Parse(args); err != nil {
			return err
		}
		return searchConcepts(os.Stdout, *dir, *unverified, *deprecated, *limit, strings.Join(flags.Args(), ` `), *asJSON, *noLog)
	case `show`:
		unverified := flags.Bool(`unverified`, false, `show unverified concepts as unproven claims`)
		asJSON := flags.Bool(`json`, false, `emit structured JSON output`)
		if err := flags.Parse(args); err != nil {
			return err
		}
		return show(os.Stdout, *dir, *unverified, flags.Args(), *asJSON, *noLog)
	case `pending`:
		asJSON := flags.Bool(`json`, false, `emit structured JSON output`)
		if err := flags.Parse(args); err != nil {
			return err
		}
		return pending(os.Stdout, *dir, *asJSON)
	case `verify`:
		by := flags.String(`by`, ``, `the person accepting, as an OKF actor such as human:alice`)
		asJSON := flags.Bool(`json`, false, `emit structured JSON output`)
		if err := flags.Parse(args); err != nil {
			return err
		}
		return verify(os.Stdout, *dir, *by, flags.Args(), *asJSON)
	case `index`:
		if err := flags.Parse(args); err != nil {
			return err
		}
		return index(*dir)
	case `lint`:
		asJSON := flags.Bool(`json`, false, `emit structured JSON output`)
		if err := flags.Parse(args); err != nil {
			return err
		}
		return lint(os.Stdout, *dir, *asJSON)
	}
	return fmt.Errorf(`unknown command %q; want list, search, show, pending, verify, index or lint`, command)
}

func load(dir string) (*okf.Bundle, error) {
	b, err := okf.LoadBundle(dir)
	if err != nil {
		return nil, err
	}
	for _, problem := range b.Problems {
		fmt.Fprintln(os.Stderr, `concepts: skipping`, problem)
	}
	return b, nil
}

func id(name string) string { return strings.TrimSuffix(name, `.md`) }

// label describes why a concept is not accepted, empty when it is.
func label(doc *okf.Document) string {
	var parts []string
	if doc.Status() == `deprecated` {
		parts = append(parts, `deprecated`)
	}
	if doc.Tier() != okf.HumanReviewed {
		parts = append(parts, doc.Tier().String())
	}
	if len(parts) == 0 {
		return ``
	}
	return `[` + strings.Join(parts, `, `) + `] `
}

func list(w io.Writer, dir string, unverified, deprecated bool, grep string, asJSON bool) error {
	b, err := load(dir)
	if err != nil {
		return err
	}
	var re *regexp.Regexp
	if grep != `` {
		re, err = regexp.Compile(grep)
		if err != nil {
			return err
		}
	}
	items := make([]conceptJSON, 0)
	for _, name := range b.Names(nil) {
		doc := b.Concepts[name]
		if doc.Status() == `deprecated` && !deprecated {
			continue
		}
		if doc.Tier() != okf.HumanReviewed && !unverified {
			continue
		}
		if re != nil && !re.MatchString(doc.Title()) && !re.MatchString(doc.Description()) && !re.Match(doc.Body) {
			continue
		}
		if asJSON {
			items = append(items, toConceptJSON(name, doc))
		} else {
			fmt.Fprintf(w, "%s\t%s%s — %s\n", id(name), label(doc), doc.Title(), doc.Description())
		}
	}
	if asJSON {
		return writeJSON(w, items)
	}
	return nil
}

func searchConcepts(w io.Writer, dir string, unverified, deprecated bool, limit int, query string, asJSON, noLog bool) error {
	query = strings.TrimSpace(query)
	if query == `` {
		return errors.New(`search needs a query`)
	}
	b, err := load(dir)
	if err != nil {
		return err
	}
	type item struct {
		name string
		doc  *okf.Document
	}
	var entries []search.Entry[item]
	for _, name := range b.Names(nil) {
		doc := b.Concepts[name]
		entries = append(entries, search.Entry[item]{
			Item:  item{name: name, doc: doc},
			ID:    name,
			Title: doc.Title(),
			Body:  doc.Description() + "\n" + string(doc.Body),
		})
	}
	idx := search.New(entries)
	hits := idx.Search(query, limit, func(it item) bool {
		if it.doc.Status() == `deprecated` && !deprecated {
			return false
		}
		if it.doc.Tier() != okf.HumanReviewed && !unverified {
			return false
		}
		return true
	})
	hitIDs := make([]string, 0, len(hits))
	items := make([]conceptJSON, 0, len(hits))
	for _, hit := range hits {
		hitIDs = append(hitIDs, id(hit.name))
		if asJSON {
			items = append(items, toConceptJSON(hit.name, hit.doc))
		} else {
			fmt.Fprintf(w, "%s\t%s%s — %s\n", id(hit.name), label(hit.doc), hit.doc.Title(), hit.doc.Description())
		}
	}
	logAccess(noLog, `search`, dir, hitIDs, query, unverified)
	if asJSON {
		return writeJSON(w, items)
	}
	return nil
}

func show(w io.Writer, dir string, unverified bool, ids []string, asJSON, noLog bool) error {
	if len(ids) == 0 {
		return errors.New(`show needs a concept id, such as architecture/overview`)
	}
	b, err := load(dir)
	if err != nil {
		return err
	}
	shownIDs := make([]string, 0, len(ids))
	items := make([]conceptJSON, 0, len(ids))
	for _, want := range ids {
		name, doc, ok := b.Lookup(want)
		if !ok {
			return fmt.Errorf(`%s: no such concept`, want)
		}
		for seen := map[string]bool{}; doc.Status() == `deprecated` && !seen[name]; {
			seen[name] = true
			successor, _ := doc.Get(`superseded_by`)
			if successor == `` {
				return fmt.Errorf(`%s is deprecated with no replacement`, id(name))
			}
			next, nextDoc, ok := b.Lookup(successor)
			if !ok {
				return fmt.Errorf(`%s is deprecated; its superseded_by %s is missing`, id(name), successor)
			}
			fmt.Fprintf(os.Stderr, "concepts: %s is deprecated; showing %s\n", id(name), id(next))
			name, doc = next, nextDoc
		}
		if doc.Tier() != okf.HumanReviewed {
			if !unverified {
				return fmt.Errorf(`%s is %s: no human reviewer has accepted it since its last change; pass -unverified to read it as an unproven claim`, id(name), doc.Tier())
			}
			fmt.Fprintf(os.Stderr, "concepts: %s is %s, an unproven claim, not accepted knowledge\n", id(name), doc.Tier())
		}
		data, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(name)))
		if err != nil {
			return err
		}
		shownIDs = append(shownIDs, id(name))
		if asJSON {
			item := toConceptJSON(name, doc)
			item.Body = string(doc.Body)
			item.Raw = string(data)
			items = append(items, item)
		} else {
			_, _ = w.Write(data)
		}
	}
	logAccess(noLog, `show`, dir, shownIDs, ``, unverified)
	if asJSON {
		return writeJSON(w, items)
	}
	return nil
}

func pending(w io.Writer, dir string, asJSON bool) error {
	b, err := load(dir)
	if err != nil {
		return err
	}
	items := make([]conceptJSON, 0)
	for _, name := range b.Names(nil) {
		doc := b.Concepts[name]
		if doc.Status() == `deprecated` || doc.Tier() == okf.HumanReviewed {
			continue
		}
		why := `never reviewed`
		if events := doc.Verified(); len(events) > 0 {
			generated, _ := doc.Generated()
			why = fmt.Sprintf(`reviewed %s, changed %s`, events[len(events)-1].At, generated.At)
		}
		if asJSON {
			item := toConceptJSON(name, doc)
			item.Reason = why
			items = append(items, item)
		} else {
			fmt.Fprintf(w, "%s\t[%s] %s — %s\n", id(name), why, doc.Title(), doc.Description())
		}
	}
	if asJSON {
		return writeJSON(w, items)
	}
	return nil
}

func verify(w io.Writer, dir, by string, ids []string, asJSON bool) error {
	if !strings.HasPrefix(by, `human:`) || len(by) == len(`human:`) {
		return errors.New(`verify records a person's acceptance: pass -by human:<id>, as that person stated it`)
	}
	if len(ids) == 0 {
		return errors.New(`verify needs a concept id, such as architecture/overview`)
	}
	b, err := load(dir)
	if err != nil {
		return err
	}
	at := time.Now().UTC().Format(time.RFC3339)
	verified := make([]string, 0, len(ids))
	for _, want := range ids {
		name, doc, ok := b.Lookup(want)
		if !ok {
			return fmt.Errorf(`%s: no such concept`, want)
		}
		doc.AppendVerified(by, at)
		data, err := doc.Encode()
		if err != nil {
			return fmt.Errorf(`%s: %w`, name, err)
		}
		err = os.WriteFile(filepath.Join(dir, filepath.FromSlash(name)), data, 0o644)
		if err != nil {
			return err
		}
		verified = append(verified, id(name))
		if !asJSON {
			fmt.Fprintf(w, "%s\tverified by %s at %s\n", id(name), by, at)
		}
	}
	if err := index(dir); err != nil {
		return err
	}
	if asJSON {
		return writeJSON(w, struct {
			Verified []string `json:"verified"`
			By       string   `json:"by"`
			At       string   `json:"at"`
		}{Verified: verified, By: by, At: at})
	}
	return nil
}

func index(dir string) error {
	b, err := load(dir)
	if err != nil {
		return err
	}
	data, err := b.RenderIndex()
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, `index.md`), data, 0o644)
}

func lint(w io.Writer, dir string, asJSON bool) error {
	b, err := okf.LoadBundle(dir)
	if err != nil {
		return err
	}
	issues := b.Lint()
	if asJSON {
		list := issues
		if list == nil {
			list = []string{}
		}
		if err := writeJSON(w, struct {
			OK     bool     `json:"ok"`
			Issues []string `json:"issues"`
		}{OK: len(issues) == 0, Issues: list}); err != nil {
			return err
		}
		if len(issues) > 0 {
			return fmt.Errorf(`%d lint issue(s) found`, len(issues))
		}
		return nil
	}
	if len(issues) == 0 {
		return nil
	}
	for _, issue := range issues {
		fmt.Fprintln(os.Stderr, issue)
	}
	return fmt.Errorf(`%d lint issue(s) found`, len(issues))
}
