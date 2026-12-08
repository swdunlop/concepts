package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	accessLogMaxBytes = 512 * 1024
	accessLogKeepRows = 500
)

type accessEvent struct {
	TS         string   `json:"ts"`
	Cmd        string   `json:"cmd"`
	Dir        string   `json:"dir"`
	Cwd        string   `json:"cwd,omitempty"`
	IDs        []string `json:"ids,omitempty"`
	Query      string   `json:"query,omitempty"`
	Unverified bool     `json:"unverified,omitempty"`
	Terminal   string   `json:"terminal,omitempty"`
}

func accessLoggingDisabled(noLog bool) bool {
	if noLog {
		return true
	}
	v := strings.TrimSpace(strings.ToLower(os.Getenv(`CONCEPTS_NO_LOG`)))
	return v != `` && v != `0` && v != `false`
}

func accessLogPath() string {
	if p := strings.TrimSpace(os.Getenv(`CONCEPTS_ACCESS_LOG`)); p != `` {
		return p
	}
	state := strings.TrimSpace(os.Getenv(`XDG_STATE_HOME`))
	if state == `` {
		home, err := os.UserHomeDir()
		if err != nil || home == `` {
			return ``
		}
		state = filepath.Join(home, `.local`, `state`)
	}
	return filepath.Join(state, `concepts`, `access.jsonl`)
}

func canonicalPath(p string) string {
	if p == `` {
		return ``
	}
	abs, err := filepath.Abs(p)
	if err != nil {
		return p
	}
	if real, err := filepath.EvalSymlinks(abs); err == nil {
		return real
	}
	return abs
}

// logAccess appends a single JSONL record describing a concept read or search.
// All filesystem errors are silently ignored so logging never breaks CLI reads.
func logAccess(noLog bool, cmd, dir string, ids []string, query string, unverified bool) {
	if accessLoggingDisabled(noLog) {
		return
	}
	path := accessLogPath()
	if path == `` {
		return
	}
	cwd, _ := os.Getwd()
	ev := accessEvent{
		TS:         time.Now().UTC().Format(time.RFC3339Nano),
		Cmd:        cmd,
		Dir:        canonicalPath(dir),
		Cwd:        canonicalPath(cwd),
		IDs:        ids,
		Query:      query,
		Unverified: unverified,
		Terminal:   strings.TrimSpace(os.Getenv(`HC_TERMINAL_ID`)),
	}
	line, err := json.Marshal(ev)
	if err != nil {
		return
	}
	line = append(line, '\n')
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	_, writeErr := f.Write(line)
	info, statErr := f.Stat()
	_ = f.Close()
	if writeErr != nil || statErr != nil || info.Size() <= accessLogMaxBytes {
		return
	}
	trimAccessLog(path)
}

func trimAccessLog(path string) {
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	lines := bytes.Split(bytes.TrimRight(data, "\n"), []byte("\n"))
	if len(lines) <= accessLogKeepRows {
		return
	}
	kept := bytes.Join(lines[len(lines)-accessLogKeepRows:], []byte("\n"))
	kept = append(kept, '\n')
	tmp, err := os.CreateTemp(filepath.Dir(path), `.access-*.jsonl`)
	if err != nil {
		return
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(kept); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return
	}
	_ = os.Chmod(tmpPath, 0o644)
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
	}
}
