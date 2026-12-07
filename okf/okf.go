// Package okf parses Open Knowledge Format (OKF v0.3) concept documents: a YAML frontmatter mapping plus a
// markdown body.
package okf

import (
	"bytes"
	"fmt"

	"go.yaml.in/yaml/v3"
)

// A Document is a parsed OKF concept: a YAML frontmatter mapping plus a markdown body.
// Frontmatter keys this package does not understand round-trip unchanged, preserving their order, style
// and comments, per OKF §4.1 -- the mapping is held as a yaml.Node rather than a Go map.
type Document struct {
	// Body is everything after the frontmatter block, unmodified.
	Body []byte

	meta *yaml.Node // the frontmatter mapping node, nil until the first key is set
}

// ParseDocument splits a markdown file into frontmatter and body.  A file with no leading frontmatter
// block parses with empty frontmatter and the whole file as the body.
func ParseDocument(data []byte) (*Document, error) {
	frontmatter, body := splitFrontmatter(data)
	doc := &Document{Body: body}
	if frontmatter == nil {
		return doc, nil
	}
	var node yaml.Node
	err := yaml.Unmarshal(frontmatter, &node)
	if err != nil {
		return nil, fmt.Errorf(`%w while parsing frontmatter`, err)
	}
	if len(node.Content) == 0 {
		return doc, nil // an empty frontmatter block parses as no keys
	}
	mapping := node.Content[0]
	if mapping.Kind != yaml.MappingNode {
		return nil, fmt.Errorf(`frontmatter is not a YAML mapping`)
	}
	doc.meta = mapping
	return doc, nil
}

// HasFrontmatter reports whether the document has any frontmatter keys.
func (d *Document) HasFrontmatter() bool {
	return d.meta != nil && len(d.meta.Content) > 0
}

// splitFrontmatter splits the leading frontmatter block from the body.  The returned frontmatter is nil
// when the file does not start with a "---" delimiter line, and excludes the delimiters when it does.
func splitFrontmatter(data []byte) (frontmatter, body []byte) {
	if !bytes.HasPrefix(data, []byte("---\n")) {
		return nil, data
	}
	rest := data[4:]
	if bytes.HasPrefix(rest, []byte("---\n")) {
		return rest[:0], rest[4:] // an empty frontmatter block, e.g. after stripping a lone marker
	}
	if end := bytes.Index(rest, []byte("\n---\n")); end >= 0 {
		return rest[:end+1], rest[end+5:]
	}
	if bytes.HasSuffix(rest, []byte("\n---")) {
		return rest[:len(rest)-3], nil // the closing delimiter ends the file without a newline
	}
	return nil, data // an unclosed block is not frontmatter
}

// Encode serializes the document back to markdown.  A frontmatter block is emitted whenever any keys
// exist; a document with empty frontmatter is just its body.
func (d *Document) Encode() ([]byte, error) {
	if d.meta == nil || len(d.meta.Content) == 0 {
		return d.Body, nil
	}
	var buf bytes.Buffer
	buf.WriteString("---\n")
	enc := yaml.NewEncoder(&buf)
	enc.SetIndent(2)
	err := enc.Encode(d.meta)
	if err != nil {
		return nil, fmt.Errorf(`%w while encoding frontmatter`, err)
	}
	err = enc.Close()
	if err != nil {
		return nil, fmt.Errorf(`%w while encoding frontmatter`, err)
	}
	buf.WriteString("---\n")
	buf.Write(d.Body)
	return buf.Bytes(), nil
}

// Get returns the value of a top-level frontmatter key and whether the key exists.  A non-scalar value
// returns an empty string with true.
func (d *Document) Get(key string) (string, bool) {
	value := d.find(key)
	if value == nil {
		return ``, false
	}
	if value.Kind != yaml.ScalarNode {
		return ``, true
	}
	return value.Value, true
}

// Set sets a top-level frontmatter key to a scalar string value.  A key that already exists is replaced
// in place, preserving the order of the other keys; a new key is appended.
func (d *Document) Set(key, value string) { d.set(key, scalarNode(value)) }

// Delete removes a top-level frontmatter key, returning true when it was present.
func (d *Document) Delete(key string) bool {
	if d.meta == nil {
		return false
	}
	content := d.meta.Content
	for i := 0; i+1 < len(content); i += 2 {
		if content[i].Value == key {
			d.meta.Content = append(content[:i], content[i+2:]...)
			return true
		}
	}
	return false
}

// Keys returns the top-level frontmatter keys in document order.
func (d *Document) Keys() []string {
	if d.meta == nil {
		return nil
	}
	content := d.meta.Content
	keys := make([]string, 0, len(content)/2)
	for i := 0; i+1 < len(content); i += 2 {
		keys = append(keys, content[i].Value)
	}
	return keys
}

// Type returns the OKF "type" of the concept, empty when absent.
func (d *Document) Type() string { value, _ := d.Get(`type`); return value }

// SetType sets the OKF "type" of the concept.
func (d *Document) SetType(value string) { d.Set(`type`, value) }

// Title returns the display title of the concept, empty when absent.
func (d *Document) Title() string { value, _ := d.Get(`title`); return value }

// SetTitle sets the display title of the concept.
func (d *Document) SetTitle(value string) { d.Set(`title`, value) }

// Description returns the one-line summary of the concept, empty when absent.
func (d *Document) Description() string { value, _ := d.Get(`description`); return value }

// SetDescription sets the one-line summary of the concept.
func (d *Document) SetDescription(value string) { d.Set(`description`, value) }

// Status returns the OKF §5.4 lifecycle value of the concept -- "draft", "stable" or "deprecated" -- empty
// when absent.
func (d *Document) Status() string { value, _ := d.Get(`status`); return value }

// SetStatus sets the OKF §5.4 lifecycle value of the concept.
func (d *Document) SetStatus(value string) { d.Set(`status`, value) }

// SetGenerated sets the OKF §5.2 "generated" family to a flow mapping of the actor that produced the
// content and when, replacing any prior value.
func (d *Document) SetGenerated(by, at string) {
	d.set(`generated`, &yaml.Node{
		Kind:    yaml.MappingNode,
		Style:   yaml.FlowStyle,
		Content: []*yaml.Node{scalarNode(`by`), scalarNode(by), scalarNode(`at`), scalarNode(at)},
	})
}

// A Source is one OKF §5.1 provenance entry, naming the material a concept
// derives from.  Empty fields are omitted from the frontmatter.
type Source struct {
	ID       string // stable key used to attribute individual claims
	Resource string // the artifact the concept derives from, e.g. a bundle-relative path or a URL
	Title    string // human-readable label for the source
}

// AppendSource appends an entry to the "sources" frontmatter list, creating the list when absent and
// replacing a non-list value.  Existing entries are never rewritten.
func (d *Document) AppendSource(src Source) {
	entry := &yaml.Node{Kind: yaml.MappingNode, Style: yaml.FlowStyle}
	add := func(key, value string) {
		if value != `` {
			entry.Content = append(entry.Content, scalarNode(key), scalarNode(value))
		}
	}
	add(`id`, src.ID)
	add(`resource`, src.Resource)
	add(`title`, src.Title)
	list := d.find(`sources`)
	if list == nil || list.Kind != yaml.SequenceNode {
		list = &yaml.Node{Kind: yaml.SequenceNode}
		d.set(`sources`, list)
	}
	list.Content = append(list.Content, entry)
}

// Sources returns the entries of the "sources" frontmatter list, in order.  Entries that are not mappings
// and fields this package does not understand are skipped; a missing or non-list "sources" returns nil.
func (d *Document) Sources() []Source {
	list := d.find(`sources`)
	if list == nil || list.Kind != yaml.SequenceNode {
		return nil
	}
	sources := make([]Source, 0, len(list.Content))
	for _, entry := range list.Content {
		if entry.Kind != yaml.MappingNode {
			continue
		}
		var src Source
		content := entry.Content
		for i := 0; i+1 < len(content); i += 2 {
			switch content[i].Value {
			case `id`:
				src.ID = content[i+1].Value
			case `resource`:
				src.Resource = content[i+1].Value
			case `title`:
				src.Title = content[i+1].Value
			}
		}
		sources = append(sources, src)
	}
	return sources
}

// Decode decodes the value of a top-level frontmatter key into v, as yaml.Unmarshal would, and reports whether
// the key exists.
func (d *Document) Decode(key string, v any) (bool, error) {
	value := d.find(key)
	if value == nil {
		return false, nil
	}
	return true, value.Decode(v)
}

// find returns the value node of a top-level frontmatter key, or nil.
func (d *Document) find(key string) *yaml.Node {
	if d.meta == nil {
		return nil
	}
	content := d.meta.Content
	for i := 0; i+1 < len(content); i += 2 {
		if content[i].Value == key {
			return content[i+1]
		}
	}
	return nil
}

// set replaces the value of a top-level key in place, or appends the key when absent, so unrelated keys
// keep their order.
func (d *Document) set(key string, value *yaml.Node) {
	if d.meta == nil {
		d.meta = &yaml.Node{Kind: yaml.MappingNode}
	}
	content := d.meta.Content
	for i := 0; i+1 < len(content); i += 2 {
		if content[i].Value == key {
			content[i+1] = value
			return
		}
	}
	d.meta.Content = append(content, scalarNode(key), value)
}

// scalarNode returns a string scalar node.
func scalarNode(value string) *yaml.Node {
	return &yaml.Node{Kind: yaml.ScalarNode, Tag: `!!str`, Value: value}
}
