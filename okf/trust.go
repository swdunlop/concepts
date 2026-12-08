package okf

import (
	"strings"
	"time"

	"go.yaml.in/yaml/v3"
)

// An Event is an OKF §5.2 actor and time: the "generated" mapping or one "verified" entry.
type Event struct {
	By string `yaml:"by" json:"by"`
	At string `yaml:"at" json:"at"`
}

// Generated returns the "generated" family and whether it is present with its required "by".
func (d *Document) Generated() (Event, bool) {
	var event Event
	if ok, err := d.Decode(`generated`, &event); !ok || err != nil || event.By == `` {
		return Event{}, false
	}
	return event, true
}

// Verified returns the "verified" events in document order.  A bare mapping is a list of one (§5.2); an
// event without both "by" and "at" is ignored (§11.2).
func (d *Document) Verified() []Event {
	node := d.find(`verified`)
	if node == nil {
		return nil
	}
	var nodes []*yaml.Node
	switch node.Kind {
	case yaml.MappingNode:
		nodes = []*yaml.Node{node}
	case yaml.SequenceNode:
		nodes = node.Content
	}
	var events []Event
	for _, n := range nodes {
		var event Event
		if n.Decode(&event) == nil && event.By != `` && event.At != `` {
			events = append(events, event)
		}
	}
	return events
}

// AppendVerified records a verification event, turning a bare mapping into a list.  Earlier events are
// kept: they are the concept's verification history (§5.3).
func (d *Document) AppendVerified(by, at string) {
	event := &yaml.Node{
		Kind:  yaml.MappingNode,
		Style: yaml.FlowStyle,
		Content: []*yaml.Node{
			scalarNode(`by`), quotedNode(by), scalarNode(`at`), quotedNode(at),
		},
	}
	list := d.find(`verified`)
	switch {
	case list == nil || list.Kind == yaml.ScalarNode:
		list = &yaml.Node{Kind: yaml.SequenceNode}
		d.set(`verified`, list)
	case list.Kind == yaml.MappingNode:
		list = &yaml.Node{Kind: yaml.SequenceNode, Content: []*yaml.Node{list}}
		d.set(`verified`, list)
	}
	list.Content = append(list.Content, event)
}

// A Tier is an OKF §5.3 trust tier, lowest first.
type Tier int

const (
	Unverified Tier = iota
	MachineConfirmed
	HumanReviewed
)

func (t Tier) String() string {
	switch t {
	case MachineConfirmed:
		return `machine-confirmed`
	case HumanReviewed:
		return `human-reviewed`
	}
	return `unverified`
}

// Tier derives the trust tier from the current verification events only: those at or after generated.at,
// or all of them when there is no "generated" (§5.3).  An event whose time does not parse is not current.
func (d *Document) Tier() Tier {
	tier := Unverified
	for _, event := range d.CurrentVerifications() {
		if strings.HasPrefix(event.By, `human:`) {
			return HumanReviewed
		}
		tier = MachineConfirmed
	}
	return tier
}

// CurrentVerifications returns the verification events that are not older than the content (§5.3).
func (d *Document) CurrentVerifications() []Event {
	var since time.Time
	if generated, ok := d.Generated(); ok && generated.At != `` {
		t, err := ParseTime(generated.At)
		if err != nil {
			return nil // an unparseable generated.at leaves no event provably current
		}
		since = t
	}
	var current []Event
	for _, event := range d.Verified() {
		if t, err := ParseTime(event.At); err == nil && !t.Before(since) {
			current = append(current, event)
		}
	}
	return current
}

// ParseTime parses an OKF §5 timestamp: an RFC 3339 date-time with an offset, or a date, meaning the start
// of that day in UTC.
func ParseTime(value string) (time.Time, error) {
	if t, err := time.Parse(time.RFC3339, value); err == nil {
		return t, nil
	}
	return time.Parse(time.DateOnly, value)
}

// quotedNode returns a double-quoted string scalar node, the form OKF asks for timestamps and actors.
func quotedNode(value string) *yaml.Node {
	return &yaml.Node{Kind: yaml.ScalarNode, Tag: `!!str`, Style: yaml.DoubleQuotedStyle, Value: value}
}
