package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func makeTestBundle(t *testing.T) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), `concepts`)
	if err := os.MkdirAll(filepath.Join(dir, `architecture`), 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(rel, content string) {
		if err := os.WriteFile(filepath.Join(dir, rel), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write(`index.md`, "---\nokf_version: \"0.3\"\ntitle: \"Test\"\ndescription: \"Test bundle.\"\n---\n")
	write(`architecture/core.md`, `---
type: Architecture
title: Core Architecture
description: How core works.
tags: [core, runtime]
generated: {by: "test/agent", at: "2026-12-01T10:00:00Z"}
verified:
  - {by: "human:swdunlop", at: "2026-12-01T11:00:00Z"}
---

# Core

Core details here.
`)
	write(`pending-idea.md`, `---
type: Feature
title: Pending Feature
description: A newly written concept.
generated: {by: "test/agent", at: "2026-12-02T10:00:00Z"}
---

# Pending

Awaiting review.
`)
	return dir
}

func TestJSONOutput(t *testing.T) {
	dir := makeTestBundle(t)

	// list -json (verified only)
	var out bytes.Buffer
	if err := list(&out, dir, false, false, ``, true); err != nil {
		t.Fatalf("list -json: %v", err)
	}
	var listed []conceptJSON
	if err := json.Unmarshal(out.Bytes(), &listed); err != nil {
		t.Fatalf("unmarshal list: %v\n%s", err, out.String())
	}
	if len(listed) != 1 || listed[0].ID != `architecture/core` || !listed[0].Accepted || len(listed[0].Tags) != 2 {
		t.Fatalf("unexpected list output: %+v", listed)
	}

	// list -unverified -json
	out.Reset()
	if err := list(&out, dir, true, false, ``, true); err != nil {
		t.Fatalf("list -unverified -json: %v", err)
	}
	listed = nil
	if err := json.Unmarshal(out.Bytes(), &listed); err != nil {
		t.Fatalf("unmarshal list -unverified: %v", err)
	}
	if len(listed) != 2 {
		t.Fatalf("expected 2 concepts, got %d", len(listed))
	}

	// pending -json
	out.Reset()
	if err := pending(&out, dir, true); err != nil {
		t.Fatalf("pending -json: %v", err)
	}
	var pend []conceptJSON
	if err := json.Unmarshal(out.Bytes(), &pend); err != nil {
		t.Fatalf("unmarshal pending: %v", err)
	}
	if len(pend) != 1 || pend[0].ID != `pending-idea` || pend[0].Reason != `never reviewed` {
		t.Fatalf("unexpected pending output: %+v", pend)
	}

	// show -json -no-log
	out.Reset()
	if err := show(&out, dir, true, []string{`architecture/core`}, true, true); err != nil {
		t.Fatalf("show -json: %v", err)
	}
	var shown []conceptJSON
	if err := json.Unmarshal(out.Bytes(), &shown); err != nil {
		t.Fatalf("unmarshal show: %v", err)
	}
	if len(shown) != 1 || !strings.Contains(shown[0].Body, `Core details here.`) || !strings.Contains(shown[0].Raw, `type: Architecture`) {
		t.Fatalf("unexpected show output: %+v", shown)
	}

	// verify -json
	out.Reset()
	if err := verify(&out, dir, `human:swdunlop`, []string{`pending-idea`}, true); err != nil {
		t.Fatalf("verify -json: %v", err)
	}
	var vr struct {
		Verified []string `json:"verified"`
		By       string   `json:"by"`
		At       string   `json:"at"`
	}
	if err := json.Unmarshal(out.Bytes(), &vr); err != nil {
		t.Fatalf("unmarshal verify: %v", err)
	}
	if len(vr.Verified) != 1 || vr.Verified[0] != `pending-idea` || vr.By != `human:swdunlop` {
		t.Fatalf("unexpected verify output: %+v", vr)
	}
}

func TestAccessLogging(t *testing.T) {
	dir := makeTestBundle(t)
	logFile := filepath.Join(t.TempDir(), `state`, `access.jsonl`)
	t.Setenv(`CONCEPTS_ACCESS_LOG`, logFile)
	t.Setenv(`CONCEPTS_NO_LOG`, ``)
	t.Setenv(`HC_TERMINAL_ID`, `t9z`)

	var out bytes.Buffer
	if err := show(&out, dir, false, []string{`architecture/core`}, false, false); err != nil {
		t.Fatalf("show: %v", err)
	}
	out.Reset()
	if err := searchConcepts(&out, dir, false, false, 5, `core`, false, false); err != nil {
		t.Fatalf("search: %v", err)
	}
	// Suppressed by -no-log
	out.Reset()
	if err := show(&out, dir, false, []string{`architecture/core`}, false, true); err != nil {
		t.Fatalf("show -no-log: %v", err)
	}
	// Suppressed by CONCEPTS_NO_LOG=1
	t.Setenv(`CONCEPTS_NO_LOG`, `1`)
	out.Reset()
	if err := searchConcepts(&out, dir, false, false, 5, `core`, false, false); err != nil {
		t.Fatalf("search CONCEPTS_NO_LOG: %v", err)
	}

	data, err := os.ReadFile(logFile)
	if err != nil {
		t.Fatalf("read access log: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	if len(lines) != 2 {
		t.Fatalf("expected 2 access log entries, got %d:\n%s", len(lines), string(data))
	}
	var e1, e2 accessEvent
	if err := json.Unmarshal([]byte(lines[0]), &e1); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(lines[1]), &e2); err != nil {
		t.Fatal(err)
	}
	if e1.Cmd != `show` || len(e1.IDs) != 1 || e1.IDs[0] != `architecture/core` || e1.Terminal != `t9z` {
		t.Fatalf("unexpected show event: %+v", e1)
	}
	if e2.Cmd != `search` || e2.Query != `core` || len(e2.IDs) != 1 || e2.IDs[0] != `architecture/core` {
		t.Fatalf("unexpected search event: %+v", e2)
	}
}
